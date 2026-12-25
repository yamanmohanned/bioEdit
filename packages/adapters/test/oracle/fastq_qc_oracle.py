"""Generates fastq_qc_oracle.json: quality-control statistics that plain Python computes from Biopython 1.89's reading of its own FASTQ
test files (Sanger / Phred+33 files that Biopython accepts). Run:  python3 fastq_qc_oracle.py <Biopython Tests folder>"""
import glob, hashlib, json, os, sys
from Bio import SeqIO

tests = sys.argv[1]
out = {'biopython': __import__('Bio').__version__, 'files': {}}
for path in sorted(glob.glob(os.path.join(tests, 'Quality', '*.fastq'))):
    name = os.path.basename(path)
    raw = open(path, 'rb').read()
    try:
        recs = list(SeqIO.parse(path, 'fastq'))
        if not recs:
            continue
        quals = [r.letter_annotations['phred_quality'] for r in recs]
        seqs = [str(r.seq) for r in recs]
    except Exception:
        continue
    n = sum(len(s) for s in seqs)
    maxlen = max(len(s) for s in seqs)
    pos_sum = [0] * min(maxlen, 2000); pos_n = [0] * min(maxlen, 2000)
    for q in quals:
        for i, v in enumerate(q[:2000]):
            pos_sum[i] += v; pos_n[i] += 1
    acgtu = sum(1 for s in seqs for c in s.upper() if c in 'ACGTU')
    gc = sum(1 for s in seqs for c in s.upper() if c in 'GC')
    out['files'][name] = {
        'sha256': hashlib.sha256(raw).hexdigest(), 'reads': len(recs), 'bases': n, 'minLength': min(len(s) for s in seqs), 'maxLength': maxlen,
        'positionMeanQuality': [a / b for a, b in zip(pos_sum, pos_n)], 'positionReads': pos_n,
        'gcBases': acgtu, 'gcPercent': (100.0 * gc / acgtu) if acgtu else 0.0,
        'nCount': sum(s.upper().count('N') for s in seqs), 'readsWithN': sum(1 for s in seqs if 'N' in s.upper()),
        'distinctSequences': len({s.upper() for s in seqs}),
        'q20': sum(1 for q in quals for v in q if v >= 20) / n if n else 0.0, 'q30': sum(1 for q in quals for v in q if v >= 30) / n if n else 0.0,
        'readMeanQualityHistogram': [sum(1 for q in quals if q and int(sum(q) // len(q)) == k) for k in range(94)],
    }
json.dump(out, open('fastq_qc_oracle.json', 'w'))
print(len(out['files']), 'files')
