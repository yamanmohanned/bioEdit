"""Generates fastq_pair_oracle.json: random read pairs (two naming styles) and what cutadapt 5.2 in paired-end mode (end trimming,
minimum length, maximum N, a pair is discarded when either read is) makes of them. The TypeScript test compares its own pair trimming
with these outputs, read by read, in order.
Run:  python3 fastq_pair_oracle.py   (needs cutadapt on PATH)"""
import json, random, subprocess, tempfile, os

rnd = random.Random(20261222)

def make(n_pairs, style):
    r1, r2 = [], []
    for i in range(n_pairs):
        for side, out in ((1, r1), (2, r2)):
            n = rnd.randint(1, 80)
            seq = ''.join(rnd.choice('ACGT') if rnd.random() > 0.04 else 'N' for _ in range(n))
            q = [rnd.randint(28, 40) for _ in range(n)]
            for k in range(rnd.randint(0, min(n, 8))):
                q[k] = rnd.randint(2, 15)
            # the second read of a pair is usually worse at its end
            if rnd.random() < (0.9 if side == 2 else 0.6):
                for k in range(n - rnd.randint(0, min(n, 30 if side == 2 else 15)), n):
                    q[k] = rnd.randint(2, 18)
            for _ in range(rnd.randint(0, 3)):
                q[rnd.randrange(n)] = rnd.randint(0, 12)
            if style == 'slash':
                head = f'pair{i}/{side}'
            else:
                head = f'pair{i} {side}:N:0:ACGT'
            out.append((head, seq, q))
    return r1, r2

def fq(path, rs):
    with open(path, 'w') as f:
        for h, s, q in rs:
            f.write(f'@{h}\n{s}\n+\n{"".join(chr(v + 33) for v in q)}\n')

def read_fq(path):
    with open(path) as f:
        L = f.read().split('\n')
    return [[L[i][1:], L[i + 1], L[i + 3]] for i in range(0, len(L) - 3, 4)]

out_cases = []
data = {}
with tempfile.TemporaryDirectory() as d:
    for style in ('slash', 'casava'):
        r1, r2 = make(300, style)
        data[style] = {'first': [[h, s, ''.join(chr(v + 33) for v in q)] for h, s, q in r1], 'second': [[h, s, ''.join(chr(v + 33) for v in q)] for h, s, q in r2]}
        a, b = os.path.join(d, 'a.fastq'), os.path.join(d, 'b.fastq')
        fq(a, r1); fq(b, r2)
        for cut5, cut3, minlen, maxn in [(0, 20, 1, None), (10, 20, 1, None), (15, 15, 30, None), (20, 20, 20, 1), (30, 30, 1, 0), (5, 25, 40, 2)]:
            o1, o2 = os.path.join(d, 'o1.fastq'), os.path.join(d, 'o2.fastq')
            cmd = ['cutadapt', '-q', f'{cut5},{cut3}', '-Q', f'{cut5},{cut3}', '--quality-base', '33', '-m', f'{minlen}:{minlen}', '--pair-filter=any', '-o', o1, '-p', o2, a, b]
            if maxn is not None:
                cmd[1:1] = ['--max-n', str(maxn)]
            subprocess.run(cmd, check=True, capture_output=True)
            out_cases.append({'tool': 'cutadapt 5.2 (paired)', 'style': style, 'cut5': cut5, 'cut3': cut3, 'minLength': minlen, 'maxN': maxn,
                              'first': read_fq(o1), 'second': read_fq(o2)})
json.dump({'data': data, 'cases': out_cases}, open('fastq_pair_oracle.json', 'w'))
print([(c['style'], c['cut5'], c['cut3'], c['minLength'], c['maxN'], len(c['first'])) for c in out_cases])
