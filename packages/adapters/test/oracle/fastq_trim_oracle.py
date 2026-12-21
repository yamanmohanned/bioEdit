"""Generates fastq_trim_oracle.json: random reads and what cutadapt 5.2 (end trimming, minimum length, max N) and fastp 0.23.4
(sliding window from the front, cut right) make of them. The TypeScript test compares its own trimming with these outputs.
Run:  python3 fastq_trim_oracle.py   (needs cutadapt and fastp on PATH)"""
import json, random, subprocess, tempfile, os

rnd = random.Random(20261221)
reads = []
for i in range(300):
    n = rnd.randint(1, 90)
    seq = ''.join(rnd.choice('ACGT') if rnd.random() > 0.04 else 'N' for _ in range(n))
    # a good body, an optional bad start and bad end, and a few isolated drops
    q = [rnd.randint(28, 40) for _ in range(n)]
    for k in range(rnd.randint(0, min(n, 10))):
        q[k] = rnd.randint(2, 15)
    if rnd.random() < 0.8:
        for k in range(n - rnd.randint(0, min(n, 25)), n):
            q[k] = rnd.randint(2, 18)
    for _ in range(rnd.randint(0, 3)):
        q[rnd.randrange(n)] = rnd.randint(0, 12)
    reads.append((f'r{i}', seq, q))

def fq(path, rs):
    with open(path, 'w') as f:
        for rid, s, q in rs:
            f.write(f'@{rid}\n{s}\n+\n{"".join(chr(v + 33) for v in q)}\n')

def read_fq(path):
    out = []
    with open(path) as f:
        L = f.read().split('\n')
    for i in range(0, len(L) - 3, 4):
        out.append((L[i][1:], L[i + 1], [ord(c) - 33 for c in L[i + 3]]))
    return out

cases = []
with tempfile.TemporaryDirectory() as d:
    src = os.path.join(d, 'in.fastq')
    fq(src, reads)
    for cut5, cut3, minlen, maxn in [(0, 20, 1, None), (10, 20, 1, None), (15, 15, 30, None), (20, 20, 20, 1), (30, 30, 1, 0), (5, 25, 40, 2)]:
        out = os.path.join(d, 'out.fastq')
        cmd = ['cutadapt', '-q', f'{cut5},{cut3}', '--quality-base', '33', '-m', str(minlen), '-o', out, src]
        if maxn is not None:
            cmd[1:1] = ['--max-n', str(maxn)]
        subprocess.run(cmd, check=True, capture_output=True)
        cases.append({'tool': 'cutadapt 5.2', 'cut5': cut5, 'cut3': cut3, 'minLength': minlen, 'maxN': maxn, 'window': None,
                      'kept': [[r, s, ''.join(chr(v + 33) for v in q)] for r, s, q in read_fq(out)]})
    # fastp 0.23.4 never tests the last window of a read (a 2-base read with qualities 36 and 14 is not cut by window 1 / mean 20), so
    # the reads given to it end in size + 1 good bases ("A", quality 40); the TypeScript test pads its reads in the same way.
    for size, mean in [(4, 20), (5, 25), (10, 30), (1, 20)]:
        out = os.path.join(d, 'out.fastq')
        padded = [(r, s + 'A' * (size + 1), q + [40] * (size + 1)) for r, s, q in reads]
        psrc = os.path.join(d, 'padded.fastq')
        fq(psrc, padded)
        subprocess.run(['fastp', '-i', psrc, '-o', out, '--cut_right', '-W', str(size), '-M', str(mean), '-A', '-Q', '-L', '-G', '-j', '/dev/null', '-h', '/dev/null'], check=True, capture_output=True)
        cases.append({'tool': 'fastp 0.23.4', 'cut5': 0, 'cut3': 0, 'minLength': 1, 'maxN': None, 'window': {'size': size, 'minMean': mean}, 'pad': size + 1,
                      'kept': [[r, s, ''.join(chr(v + 33) for v in q)] for r, s, q in read_fq(out)]})
json.dump({'reads': [[r, s, ''.join(chr(v + 33) for v in q)] for r, s, q in reads], 'cases': cases}, open('fastq_trim_oracle.json', 'w'))
print(len(reads), 'reads;', [(c['tool'], len(c['kept'])) for c in cases])
