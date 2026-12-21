"""
Expected BLAST+ results for packages/adapters/test/blast.test.ts, made WITHOUT the program's own code:
  * deterministic generated sequences (fixed seed),
  * BLAST+ run directly (makeblastdb, then blastn/blastp/blastx/tblastn) with tabular output (outfmt 6),
  * the same searches with XML output, read by Biopython's NCBIXML (an independent parser),
  * the two are checked against each other here (the script stops if they disagree),
  * the aligned text of every HSP is checked against the generated sequences (the query part and the subject part of an
    alignment must be the real query and subject residues at the reported coordinates).
Run:  python blast_oracle.py   (needs BLAST+ on PATH, Biopython)   ->  blast_oracle.json
"""
import json, os, random, subprocess, sys, tempfile
from Bio.Blast import NCBIXML
from Bio.Seq import Seq
import Bio

SEED = 20241221
rnd = random.Random(SEED)
DNA = 'ACGT'
AA = 'ACDEFGHIKLMNPQRSTVWY'
CODONS = {}
from Bio.Data import CodonTable
tbl = CodonTable.unambiguous_dna_by_id[1]
for cod, aa in tbl.forward_table.items():
    CODONS.setdefault(aa, []).append(cod)


def rdna(n):
    return ''.join(rnd.choice(DNA) for _ in range(n))


def rprot(n):
    return 'M' + ''.join(rnd.choice(AA) for _ in range(n - 1))


def mutate(seq, alphabet, sub, indel):
    out = []
    for c in seq:
        r = rnd.random()
        if r < sub:
            out.append(rnd.choice([a for a in alphabet if a != c]))
        elif r < sub + indel / 2:
            continue
        elif r < sub + indel:
            out.append(c)
            out.append(rnd.choice(alphabet))
        else:
            out.append(c)
    return ''.join(out)


def backtranslate(p):
    return ''.join(rnd.choice(CODONS[a]) for a in p)


def revcomp(s):
    return str(Seq(s).reverse_complement())


def blast(tool, cwd, args):
    r = subprocess.run([tool] + args, cwd=cwd, capture_output=True, text=True, check=True)
    return r.stdout


def search(program, queries, subjects, molecule, extra):
    global_program = program
    with tempfile.TemporaryDirectory() as d:
        open(os.path.join(d, 'subject.fa'), 'w').write(''.join(f'>s{i+1} {s["name"]}\n{s["seq"]}\n' for i, s in enumerate(subjects)))
        open(os.path.join(d, 'query.fa'), 'w').write(''.join(f'>q{i+1}\n{q["seq"]}\n' for i, q in enumerate(queries)))
        blast('makeblastdb', d, ['-in', 'subject.fa', '-dbtype', 'nucl' if molecule == 'nucleotide' else 'prot', '-out', 'db', '-parse_seqids'])
        common = ['-query', 'query.fa', '-db', 'db', '-evalue', '0.001', '-max_target_seqs', '20', '-num_threads', '1'] + extra
        tab = blast(program, d, common + ['-outfmt', '6 qseqid sseqid pident length mismatch gapopen qstart qend sstart send evalue bitscore'])
        xml = blast(program, d, common + ['-outfmt', '5'])
        open(os.path.join(d, 'x.xml'), 'w').write(xml)
        rows = []
        for line in tab.strip().splitlines():
            f = line.split('\t')
            rows.append(dict(q=int(f[0][1:]) - 1, s=int(f[1][1:]) - 1, pident=float(f[2]), length=int(f[3]), mismatch=int(f[4]), gapopen=int(f[5]), qstart=int(f[6]), qend=int(f[7]), sstart=int(f[8]), send=int(f[9]), evalue=float(f[10]), bits=float(f[11])))
        out = []
        recs = list(NCBIXML.parse(open(os.path.join(d, 'x.xml'))))
        assert len(recs) == len(queries)
        flat = []
        for qi, rec in enumerate(recs):
            hits = []
            for al in rec.alignments:
                si = int(al.hit_id.split('|')[-1][1:]) - 1
                hsps = []
                for h in al.hsps:
                    hsps.append(dict(score=h.score, bits=h.bits, evalue=h.expect, qstart=h.query_start, qend=h.query_end, sstart=h.sbjct_start, send=h.sbjct_end, identities=h.identities, positives=h.positives, gaps=h.gaps, length=h.align_length, qseq=h.query, sseq=h.sbjct, match=h.match, frame=list(h.frame)))
                    flat.append((qi, si, h))
                hits.append(dict(subject=si, hit_def=al.hit_def, length=al.length, hsps=hsps))
            out.append(dict(query=qi, hits=hits))
        # cross-check the two outputs of the same BLAST+: same number of HSPs, same coordinates, same identity
        assert len(flat) == len(rows), (len(flat), len(rows))
        for (qi, si, h), row in zip(flat, rows):
            assert row['q'] == qi and row['s'] == si, (row, qi, si)
            # the tabular output writes a hit on the minus strand / minus frame with its start after its end; the XML always has from <= to
            # for the query (frame), and for the subject from the first residue of the alignment as it is written
            qa, qb = (h.query_end, h.query_start) if h.frame[0] < 0 else (h.query_start, h.query_end)
            assert row['length'] == h.align_length and row['qstart'] == qa and row['qend'] == qb, (row, h.query_start, h.query_end, h.frame)
            sa, sb = h.sbjct_start, h.sbjct_end
            if program == 'tblastn' and h.frame[1] < 0 and sa < sb:
                sa, sb = sb, sa
            assert row['sstart'] == sa and row['send'] == sb, (row, h.sbjct_start, h.sbjct_end, h.frame)
            assert abs(row['pident'] - 100.0 * h.identities / h.align_length) < 0.01, (row, h.identities, h.align_length)
            gaps_pos = h.query.count('-') + h.sbjct.count('-')
            assert row['mismatch'] == h.align_length - h.identities - gaps_pos, (row, h.align_length, h.identities, gaps_pos)
            opens = sum(1 for s in (h.query, h.sbjct) for i, c in enumerate(s) if c == '-' and (i == 0 or s[i-1] != '-'))
            assert row['gapopen'] == opens
        return out, rows


def check_text(program, queries, subjects, out):
    """The aligned text must be made of the real residues at the reported coordinates."""
    for qr in out:
        q = queries[qr['query']]['seq']
        for hit in qr['hits']:
            s = subjects[hit['subject']]['seq']
            for h in hit['hsps']:
                qa = h['qseq'].replace('-', '')
                sa = h['sseq'].replace('-', '')
                if program in ('blastn', 'blastp'):
                    assert qa == q[h['qstart'] - 1:h['qend']], (program, 'query text')
                    if h['sstart'] <= h['send']:
                        assert sa == s[h['sstart'] - 1:h['send']], (program, 'subject text')
                    else:
                        assert sa == revcomp(s[h['send'] - 1:h['sstart']]), (program, 'subject text, minus strand')
                elif program == 'blastx':
                    nt = q[h['qstart'] - 1:h['qend']]
                    if h['frame'][0] < 0:
                        nt = revcomp(nt)
                    assert qa == str(Seq(nt).translate()), (program, 'translated query')
                    assert sa == s[h['sstart'] - 1:h['send']]
                else:  # tblastn
                    assert qa == q[h['qstart'] - 1:h['qend']]
                    nt = s[min(h['sstart'], h['send']) - 1:max(h['sstart'], h['send'])]
                    if h['frame'][1] < 0:
                        nt = revcomp(nt)
                    assert sa == str(Seq(nt).translate()), (program, 'translated subject')


cases = []

# ---- blastn: 7 subjects, 30 queries (substrings with substitutions and indels, reverse complements, unrelated sequences)
subs = [dict(name=f'nuc subject {i+1}', seq=rdna(rnd.randint(300, 700))) for i in range(7)]
qs = []
for i in range(30):
    kind = i % 6
    s = subs[rnd.randrange(len(subs))]['seq']
    a = rnd.randint(0, len(s) - 120)
    piece = s[a:a + rnd.randint(60, min(250, len(s) - a))]
    if kind == 0: q = piece
    elif kind == 1: q = mutate(piece, DNA, 0.04, 0.0)
    elif kind == 2: q = mutate(piece, DNA, 0.02, 0.03)
    elif kind == 3: q = revcomp(mutate(piece, DNA, 0.03, 0.02))
    elif kind == 4: q = rdna(len(piece))
    else: q = piece[:40] + rdna(30) + piece[40:]
    qs.append(dict(name=f'query {i+1}', seq=q))
extra = ['-task', 'blastn', '-strand', 'both', '-dust', 'no']
out, rows = search('blastn', qs, subs, 'nucleotide', extra)
check_text('blastn', qs, subs, out)
cases.append(dict(program='blastn', molecule='nucleotide', params=dict(program='blastn', task='blastn', evalue=0.001, maxTargets=20, filter=False, strand='both'), queries=qs, subjects=subs, expected=out, tabular=rows))
# megablast (the default task) on the same data
out2, rows2 = search('blastn', qs, subs, 'nucleotide', ['-task', 'megablast', '-strand', 'both', '-dust', 'no'])
check_text('blastn', qs, subs, out2)
cases.append(dict(program='blastn', molecule='nucleotide', params=dict(program='blastn', task='megablast', evalue=0.001, maxTargets=20, filter=False, strand='both'), queries=qs, subjects=subs, expected=out2, tabular=rows2))

# ---- blastp
psubs = [dict(name=f'protein subject {i+1}', seq=rprot(rnd.randint(150, 400))) for i in range(6)]
pq = []
for i in range(12):
    s = psubs[rnd.randrange(len(psubs))]['seq']
    a = rnd.randint(0, len(s) - 60)
    piece = s[a:a + rnd.randint(40, min(150, len(s) - a))]
    pq.append(dict(name=f'pquery {i+1}', seq=[piece, mutate(piece, AA, 0.15, 0.0), mutate(piece, AA, 0.1, 0.04), rprot(len(piece))][i % 4]))
out, rows = search('blastp', pq, psubs, 'protein', ['-seg', 'no'])
check_text('blastp', pq, psubs, out)
cases.append(dict(program='blastp', molecule='protein', params=dict(program='blastp', evalue=0.001, maxTargets=20, filter=False), queries=pq, subjects=psubs, expected=out, tabular=rows))

# ---- blastx: nucleotide queries made from the protein subjects (both strands), against the protein database
xq = []
for i in range(8):
    s = psubs[rnd.randrange(len(psubs))]['seq']
    a = rnd.randint(0, len(s) - 50)
    piece = mutate(s[a:a + 45], AA, 0.08, 0.0)
    nt = rdna(rnd.randint(0, 5)) + backtranslate(piece) + rdna(rnd.randint(0, 5))
    xq.append(dict(name=f'xquery {i+1}', seq=revcomp(nt) if i % 2 else nt))
out, rows = search('blastx', xq, psubs, 'protein', ['-seg', 'no', '-query_gencode', '1'])
check_text('blastx', xq, psubs, out)
cases.append(dict(program='blastx', molecule='protein', params=dict(program='blastx', evalue=0.001, maxTargets=20, filter=False, geneticCode=1), queries=xq, subjects=psubs, expected=out, tabular=rows))

# ---- tblastn: protein queries against nucleotide subjects made by back-translation (both strands)
gsubs = []
for i, p in enumerate(psubs):
    nt = rdna(rnd.randint(0, 9)) + backtranslate(p['seq']) + rdna(rnd.randint(0, 9))
    gsubs.append(dict(name=f'gene {i+1}', seq=revcomp(nt) if i % 2 else nt))
tq = []
for i in range(8):
    s = psubs[rnd.randrange(len(psubs))]['seq']
    a = rnd.randint(0, len(s) - 50)
    tq.append(dict(name=f'tquery {i+1}', seq=mutate(s[a:a + 45], AA, 0.08, 0.0)))
out, rows = search('tblastn', tq, gsubs, 'nucleotide', ['-seg', 'no', '-db_gencode', '1'])
check_text('tblastn', tq, gsubs, out)
cases.append(dict(program='tblastn', molecule='nucleotide', params=dict(program='tblastn', evalue=0.001, maxTargets=20, filter=False, geneticCode=1), queries=tq, subjects=gsubs, expected=out, tabular=rows))

ver = subprocess.run(['blastn', '-version'], capture_output=True, text=True).stdout.splitlines()[0]
doc = dict(seed=SEED, blast=ver, biopython=Bio.__version__, cases=cases)
json.dump(doc, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'blast_oracle.json'), 'w'))
n = sum(sum(len(h['hsps']) for h in q['hits']) for c in cases for q in c['expected'])
print(ver, 'Biopython', Bio.__version__, 'cases', len(cases), 'queries', sum(len(c['queries']) for c in cases), 'HSPs', n)
