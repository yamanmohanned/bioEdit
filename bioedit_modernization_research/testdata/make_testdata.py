"""Generate synthetic test data for the BioEdit audit.

All sequences are artificial (seeded RNG or hand-built). No real biological or
private data is used. Run:  python make_testdata.py
Outputs are written next to this script.
"""
import json
import random
import struct
from pathlib import Path

OUT = Path(__file__).parent
rng = random.Random(20261205)
truth = {}


def w(name, text, newline="\r\n"):
    (OUT / name).write_bytes(text.replace("\n", newline).encode("ascii"))


def fasta(records, width=60):
    out = []
    for title, seq in records:
        out.append(">" + title)
        out += [seq[i:i + width] for i in range(0, len(seq), width)]
    return "\n".join(out) + "\n"


def rand_dna(n, r=rng):
    return "".join(r.choice("ACGT") for _ in range(n))


# 1. Transformation inputs ---------------------------------------------------
transforms = [
    ("dna_iupac", "ACGTRYSWKMBDHVNacgtryswkmbdhvn"),
    ("dna_gapped", "ATG-CC~GA.TTAA"),
    ("rna_plain", "AUGGCCAUUGUAAUGGGCCGCUGA"),
]
w("transforms.fasta", fasta(transforms))
truth["transforms"] = dict(transforms)

# 2. Translation inputs --------------------------------------------------------
bases = "TCAG"
codons = [a + b + c for a in bases for b in bases for c in bases]
translation = [
    ("all64codons", "".join(codons)),
    ("ambiguous", "ATGGCNCTNCGNAARTAYMGRYTRSARNNNTAA"),
    ("partial_end", "ATGGCCATTGTAATGGGCCG"),
]
w("translation.fasta", fasta(translation))
truth["translation"] = dict(translation)

# 3. Restriction mapping -------------------------------------------------------
# Background built so that it contains none of the tested sites by accident.
SITES = {
    "EcoRI": "GAATTC", "BamHI": "GGATCC", "HindIII": "AAGCTT",
    "NotI": "GCGGCCGC", "SmaI": "CCCGGG", "BsaI": "GGTCTC", "AccI": "GTMKAC",
}


def clean_filler(n):
    # A/T-poor patterns are avoided by using a fixed low-complexity motif
    return ("ACTGACTCAT" * (n // 10 + 1))[:n]


lin = (clean_filler(100) + "GAATTC" + clean_filler(94) + "GGATCC" +
       clean_filler(94) + "AAGCTT" + clean_filler(94) + "GCGGCCGC" +
       clean_filler(92) + "GGTCTC" + clean_filler(94) + "GAGACC" +
       clean_filler(94) + "GTCGAC" + clean_filler(94))
# circular: EcoRI split across the origin (TTC ... GAA)
circ = "TTC" + clean_filler(294) + "GAA"
w("restriction_linear.fasta", fasta([("restr_linear", lin)]))
w("restriction_circular.fasta", fasta([("restr_circ", circ)]))
truth["restriction"] = {"linear": lin, "circular": circ}

# 4. Pairwise alignment ---------------------------------------------------------
pairs = [
    ("help_a", "TETSEFLY"), ("help_b", "TESTSEQ"),
    ("prot_a", "MKVLAAGIVGLLWSTPHERNQDKYCFMAGTSILVWK"),
    ("prot_b", "MKVLAGIVGLLWSTPHKRNQDKYCFMAGGGTSILVWK"),
    ("nuc_a", "ACGTTGCAATGCCGTAGGCTTAACGGATCCGTA"),
    ("nuc_b", "ACGTTGCATGCCGTAGGCTTAAACGGATCGTA"),
    ("slide_a", "TTTTTTTTACGTACGGATCC"), ("slide_b", "ACGTACGGATCCGGGGGGGG"),
]
w("pairwise.fasta", fasta(pairs))
truth["pairwise"] = dict(pairs)

# 5. MSA with known true alignment (simulated evolution) ------------------------
AA = "ACDEFGHIKLMNPQRSTVWY"


def simulate(alpha, length, n, sub, indel, seed):
    r = random.Random(seed)
    anc = [(i, r.choice(alpha)) for i in range(length)]
    next_id = [float(length)]
    seqs = []
    for _ in range(n):
        s = []
        i = 0
        while i < len(anc):
            col, ch = anc[i]
            x = r.random()
            if x < indel / 2:                      # deletion
                i += r.randint(1, 4)
                continue
            if r.random() < sub:
                ch = r.choice(alpha)
            s.append((col, ch))
            if x > 1 - indel / 2:                  # insertion
                for k in range(r.randint(1, 4)):
                    next_id[0] += 1
                    s.append((col + 0.0001 * (k + 1) + next_id[0] * 1e-9,
                              r.choice(alpha)))
            i += 1
        seqs.append(s)
    cols = sorted({c for s in seqs for c, _ in s})
    aligned = ["".join(dict(s).get(c, "-") for c in cols) for s in seqs]
    raw = ["".join(ch for _, ch in s) for s in seqs]
    return raw, aligned


sets = {
    "msa_prot_close": (AA, 200, 8, 0.10, 0.02, 1),
    "msa_prot_mid": (AA, 200, 8, 0.35, 0.05, 2),
    "msa_prot_far": (AA, 200, 8, 0.55, 0.08, 3),
    "msa_dna_close": ("ACGT", 400, 8, 0.08, 0.02, 4),
    "msa_dna_far": ("ACGT", 400, 8, 0.30, 0.06, 5),
}
for name, args in sets.items():
    raw, aligned = simulate(*args)
    w(name + ".fasta", fasta([("seq%02d" % i, s) for i, s in enumerate(raw)]))
    w(name + ".truth.fasta",
      fasta([("seq%02d" % i, s) for i, s in enumerate(aligned)]))

# 6. BLAST database and queries -------------------------------------------------
db = [("subj%02d" % i, rand_dna(1000)) for i in range(20)]
q_exact = db[3][1][200:400]
q_mut = list(db[7][1][100:300])
for p in (20, 70, 120, 170):
    q_mut[p] = {"A": "C", "C": "G", "G": "T", "T": "A"}[q_mut[p]]
comp = str.maketrans("ACGT", "TGCA")
q_rc = db[11][1][500:650].translate(comp)[::-1]
w("blast_db.fasta", fasta(db))
w("blast_query.fasta",
  fasta([("q_exact_subj03_201_400", q_exact),
         ("q_4mm_subj07_101_300", "".join(q_mut)),
         ("q_rc_subj11_501_650", q_rc)]))
prot_db = [("p%02d" % i, "".join(rng.choice(AA) for _ in range(300)))
           for i in range(10)]
w("blast_prot_db.fasta", fasta(prot_db))
w("blast_prot_query.fasta", fasta([("pq_p05_51_150", prot_db[5][1][50:150])]))

# 7. Contig assembly -------------------------------------------------------------
genome = rand_dna(1200)
reads = []
for k, start in enumerate(range(0, 1200 - 299, 180)):
    reads.append(("read%d" % k, genome[start:start + 300]))
reads.append(("read_last", genome[900:1200]))
w("cap_reads.fasta", fasta(reads))
truth["cap_genome"] = genome

# 8. PHYLIP distance input --------------------------------------------------------
a = rand_dna(1000)
b = list(a)
for p in range(0, 1000, 10):          # 10 % differences: transitions only
    b[p] = {"A": "G", "G": "A", "C": "T", "T": "C"}[b[p]]
c = list(a)
for p in range(0, 1000, 5):           # 20 % differences: transversions
    c[p] = {"A": "C", "C": "A", "G": "T", "T": "G"}[c[p]]
w("dist.phy", "   3 1000\n" + "".join(
    "%-10s%s\n" % (n, "".join(s)) for n, s in (("ref", a), ("ts10", b), ("tv20", c))))

# 9. File-format round-trip inputs -------------------------------------------------
long_title = ("gi|123456|ref|NM_TEST01.1| Synthetic organism alpha gene xyz, "
              "complete cds [strain=T1]; extra metadata=value " + "X" * 60)
w("formats_longtitle.fasta", fasta([(long_title, rand_dna(90)),
                                     ("dup", rand_dna(30)), ("dup", rand_dna(30))]))
w("formats_symbols.fasta",
  ">odd_symbols\nACGT*?!123 acgt\nNNNN-~.XJOZ\n>empty_record\n>after_empty\nACGT\n")
w("formats_unix_nl.fasta", ">u1 unix newline\nACGTACGT\n>u2\nTTTT\n", newline="\n")
gbseq = ("ATGGCCATTGTAATGGGCCGCTGAAAGGGTGCCCGATAG" * 6)[:200]
origin = ""
for i in range(0, len(gbseq), 60):
    origin += "%9d %s\n" % (i + 1, " ".join(
        gbseq[i:i + 60][j:j + 10].lower() for j in range(0, len(gbseq[i:i + 60]), 10)))
genbank = f"""LOCUS       TESTPLASMID              200 bp    DNA     circular SYN 05-DEC-2026
DEFINITION  Synthetic circular test construct with split features.
ACCESSION   TEST00001
VERSION     TEST00001.2  GI:999999
DBLINK      BioProject: PRJTEST000
KEYWORDS    synthetic; audit.
SOURCE      synthetic DNA construct
  ORGANISM  synthetic DNA construct
            other sequences; artificial sequences.
REFERENCE   1  (bases 1 to 200)
  AUTHORS   Test,A.
  TITLE     Synthetic record
  JOURNAL   Unpublished
COMMENT     Line one of comment.
            Line two of comment.
FEATURES             Location/Qualifiers
     source          1..200
                     /organism="synthetic DNA construct"
                     /mol_type="other DNA"
     gene            10..120
                     /gene="tstA"
     CDS             join(10..39,61..120)
                     /gene="tstA"
                     /codon_start=1
                     /transl_table=11
                     /product="test protein A"
                     /translation="MXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
     misc_feature    complement(130..160)
                     /note="reverse strand element"
     misc_feature    join(190..200,1..8)
                     /note="spans the origin"
     misc_feature    <165..>180
                     /note="partial ends"
ORIGIN
{origin}//
"""
w("formats_features.gb", genbank)
embl = f"""ID   TEST00002; SV 1; linear; genomic DNA; STD; SYN; 60 BP.
AC   TEST00002;
DE   Synthetic EMBL record.
FT   source          1..60
FT   gene            5..40
FT                   /gene="e1"
SQ   Sequence 60 BP;
     {gbseq[:30].lower()} {gbseq[30:60].lower()}        60
//
"""
w("formats_embl.embl", embl)
w("formats_clustal.aln",
  "CLUSTAL W (1.81) multiple sequence alignment\n\n\n"
  "alpha_sequence_with_long_name      ACGTACGT--ACGTACGTAC\n"
  "beta                               ACGTACGTTTACGTACG-AC\n"
  "                                   ********  *******  *\n")
w("formats_nbrf.pir", ">P1;PROT1\nfirst protein description\nMKVLAAGIVG LLWSTPHERN*\n"
                      ">DL;NUC1\nfirst dna description\nACGTACGTAC GTACGT*\n")
w("formats_phylip4.phy",
  " 2 20\nalpha_long ACGTACGTAC GTACGTACGT\nbeta       ACGTACGTAC GTACGAACGT\n")
w("formats_msf.msf",
  "PileUp\n\n   MSF: 20  Type: N  Check: 0   ..\n\n Name: s1  Len: 20  Check: 0  Weight: 1.00\n"
  " Name: s2  Len: 20  Check: 0  Weight: 1.00\n\n//\n\ns1  ACGTACGTAC GTACGTACGT\n"
  "s2  ACGTAC..AC GTACGTACGT\n")

# 10. Synthetic chromatograms (ABIF and SCF 3.0) ----------------------------------
trace_seq = "ACGTGGCCAATTACGTACGATCGATGCATGCAAGCTTGGATCCGAATTCNACGTACGT"
SPACING = 12
npts = SPACING * (len(trace_seq) + 2)
channels = {b: [0] * npts for b in "GATC"}
peaks = []
for i, base in enumerate(trace_seq):
    centre = SPACING * (i + 1)
    peaks.append(centre)
    for off in range(-5, 6):
        height = int(1000 * (1 - (off / 6.0) ** 2))
        if base == "N":                       # mixed peak A + G
            channels["A"][centre + off] += height // 2
            channels["G"][centre + off] += height // 2
        else:
            channels[base][centre + off] += height
quals = [40] * len(trace_seq)
quals[trace_seq.index("N")] = 5


def abif(path):
    entries = []

    def add(name, num, etype, esize, count, data):
        entries.append((name, num, etype, esize, count, data))

    for idx, base in zip((9, 10, 11, 12), "GATC"):
        add(b"DATA", idx, 4, 2, npts, struct.pack(">%dh" % npts, *channels[base]))
    for idx, base in zip((1, 2, 3, 4), "GATC"):
        add(b"DATA", idx, 4, 2, npts, struct.pack(">%dh" % npts, *channels[base]))
    add(b"FWO_", 1, 2, 1, 4, b"GATC")
    for num in (1, 2):
        add(b"PBAS", num, 2, 1, len(trace_seq), trace_seq.encode())
        add(b"PLOC", num, 4, 2, len(peaks), struct.pack(">%dh" % len(peaks), *peaks))
        add(b"PCON", num, 2, 1, len(quals), bytes(quals))
    add(b"SMPL", 1, 18, 1, 10, b"\x09SynthSamp")
    add(b"LANE", 1, 4, 2, 1, struct.pack(">h", 1))
    add(b"S/N%", 1, 4, 2, 4, struct.pack(">4h", 100, 100, 100, 100))
    add(b"MCHN", 1, 18, 1, 6, b"\x05synth")
    add(b"PDMF", 1, 18, 1, 6, b"\x05synth")
    add(b"MODL", 1, 2, 1, 4, b"3100")
    entries.sort(key=lambda e: (e[0], e[1]))
    header_len = 128
    blob = b""
    recs = []
    for name, num, etype, esize, count, data in entries:
        size = len(data)
        if size <= 4:
            field = data.ljust(4, b"\0")
        else:
            field = struct.pack(">i", header_len + len(blob))
            blob += data
        recs.append(struct.pack(">4sihhii4si", name, num, etype, esize, count, size, field, 0))
    dirdata = b"".join(recs)
    diroff = header_len + len(blob)
    root = struct.pack(">4sihhii4si", b"tdir", 1, 1023, 28, len(recs), len(dirdata),
                       struct.pack(">i", diroff), 0)
    header = (b"ABIF" + struct.pack(">h", 101) + root).ljust(header_len, b"\0")
    path.write_bytes(header + blob + dirdata)


def scf3(path):
    n = npts
    def delta2(v):
        out = list(v)
        for _ in range(2):
            prev = 0
            for i in range(len(out)):
                cur = out[i]
                out[i] = (cur - prev) & 0xFFFF
                prev = cur
        return out
    samples = b"".join(struct.pack(">%dH" % n, *delta2(channels[b])) for b in "ACGT")
    nb = len(trace_seq)
    base_block = struct.pack(">%dI" % nb, *peaks)
    for ch in "ACGT":
        base_block += bytes(quals[i] if trace_seq[i] == ch else 0 for i in range(nb))
    base_block += trace_seq.encode() + b"\0" * (3 * nb)
    comments = b"NAME=SynthSamp\n\0"
    so = 128
    bo = so + len(samples)
    co = bo + len(base_block)
    hdr = struct.pack(">4s8I4s4I", b".scf", n, so, nb, 0, 0, bo, len(comments), co,
                      b"3.00", 2, 4, 0, co + len(comments)).ljust(128, b"\0")
    path.write_bytes(hdr + samples + base_block + comments)


abif(OUT / "trace_synth.ab1")
scf3(OUT / "trace_synth.scf")
truth["trace_sequence"] = trace_seq

# 11. Performance inputs ------------------------------------------------------------
for n, length in ((100, 1500), (2000, 1500), (10000, 1500)):
    base = rand_dna(length)
    recs = []
    for i in range(n):
        s = list(base)
        for _ in range(length // 20):
            s[rng.randrange(length)] = rng.choice("ACGT-")
        recs.append(("perf_%05d" % i, "".join(s)))
    w("perf_%dx%d.fasta" % (n, length), fasta(recs))
w("perf_single_4600kb.fasta", fasta([("big", rand_dna(4_600_000))]))

(OUT / "truth.json").write_text(json.dumps(truth, indent=1))
print("written", len(list(OUT.iterdir())), "files to", OUT)
