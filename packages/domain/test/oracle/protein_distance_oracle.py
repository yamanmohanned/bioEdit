"""
Reference values for the JTT and WAG maximum-likelihood distances (D4).

    python3 -I protein_distance_oracle.py <pyvolve empirical_matrices.py> <output .json>

For a set of generated protein alignments (sequences evolved under the model itself, some with gaps and X, some very far apart),
two independent sets of distances are written:
  * `scipy`:  the zero of the slope of the pair log-likelihood found with scipy.linalg.expm and scipy.optimize.brentq, from the
              published matrices (the same digits as the program stores). Shares no code and no method with the program (which
              uses an eigen-decomposition and Newton's method).
  * `iqtree`: the `.mldist` file of IQ-TREE 2.0.7 (`-m JTT` / `-m WAG`), a program with its own copy of the models and its own
              optimiser. Written to 7 decimals. Present only when `iqtree2` is on PATH.
The matrices themselves are compared with the rate matrix IQ-TREE prints (`-vv`) entry by entry; the largest difference is
recorded as `qDifference`. Re-running with the same tools gives the same file.
"""
import ast
import json
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np
import scipy
from scipy.linalg import expm
from scipy.optimize import brentq

AA = 'ACDEFGHIKLMNPQRSTVWY'
IQ_ORDER = 'ARNDCQEGHILKMFPSTWYV'
MAX_T = 10.0

src = open(sys.argv[1], encoding='utf-8').read()
WANTED = {'jtt_matrix', 'jtt_freqs', 'wag_matrix', 'wag_freqs'}
raw = {}
for node in ast.parse(src).body:
    if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id in WANTED:
        raw[node.targets[0].id] = ast.literal_eval(node.value)


def model(name):
    s = np.array(raw[name + '_matrix'], float)
    pi = np.array(raw[name + '_freqs'], float)
    q = s * pi[None, :]
    np.fill_diagonal(q, 0)
    np.fill_diagonal(q, -q.sum(axis=1))
    q /= -(pi * np.diag(q)).sum()
    return q, pi


MODELS = {n: model(n) for n in ('jtt', 'wag')}


def evolve(rng, root, name, t):
    q, pi = MODELS[name]
    p = expm(q * t)
    cum = np.cumsum(p, axis=1)
    idx = np.array([AA.index(c) for c in root])
    u = rng.random(len(idx))
    new = np.array([int(np.searchsorted(cum[a], x)) for a, x in zip(idx, u)])
    new = np.minimum(new, 19)
    return ''.join(AA[i] for i in new)


def make_alignment(seed, name, length, times, gaps):
    rng = np.random.default_rng(seed)
    pi = MODELS[name][1]
    root = ''.join(AA[i] for i in rng.choice(20, size=length, p=pi / pi.sum()))
    seqs = [evolve(rng, root, name, t) if t > 0 else root for t in times]
    if gaps:
        out = []
        for s in seqs:
            s = list(s)
            for _ in range(gaps):
                a = int(rng.integers(0, length - 12)); n = int(rng.integers(1, 12))
                for k in range(a, a + n):
                    s[k] = '-'
            for _ in range(gaps):
                s[int(rng.integers(0, length))] = 'X'
            out.append(''.join(s))
        seqs = out
    return seqs


def counts(a, b):
    c = np.zeros((20, 20))
    for x, y in zip(a, b):
        if x in AA and y in AA:
            c[AA.index(x), AA.index(y)] += 1
    return c


def ml_distance(name, c):
    q, pi = MODELS[name]
    if c.sum() == 0:
        return None
    if c.sum() == np.trace(c):
        return 0.0
    logpi = np.log(pi)[:, None]

    def slope(t):
        # derivative of the log-likelihood: sum n_ab * (Q P(t))_ab / P_ab(t)
        p = expm(q * t)
        return float((c * ((q @ p) / p)).sum())

    # the likelihood is unimodal for pairs in practice: a coarse scan finds where the slope turns from positive to negative,
    # then Brent's root finder locates the zero of the slope
    grid = np.concatenate([[1e-9], np.geomspace(1e-4, MAX_T, 80)])
    s = [slope(t) for t in grid]
    if s[-1] >= 0:
        return None
    k = next(i for i in range(len(grid)) if s[i] < 0)
    return float(brentq(slope, grid[k - 1], grid[k], xtol=1e-15, rtol=1e-14))


CASES = [
    ('wag', 11, 220, [0, 0.05, 0.2, 0.5, 1.0], 0),
    ('wag', 12, 400, [0, 0.01, 0.3, 0.8, 1.5, 2.5], 0),
    ('wag', 13, 300, [0, 0.1, 0.4, 0.7], 3),
    ('wag', 14, 150, [0, 0.0, 0.02, 4.0], 0),
    ('jtt', 21, 220, [0, 0.05, 0.2, 0.5, 1.0], 0),
    ('jtt', 22, 400, [0, 0.01, 0.3, 0.8, 1.5, 2.5], 0),
    ('jtt', 23, 300, [0, 0.1, 0.4, 0.7], 3),
    ('jtt', 24, 150, [0, 0.0, 0.02, 4.0], 0),
]

have_iqtree = shutil.which('iqtree2') is not None
out = {'versions': {'numpy': np.__version__, 'scipy': scipy.__version__}, 'cases': []}
if have_iqtree:
    out['versions']['iqtree'] = subprocess.run(['iqtree2', '--version'], capture_output=True, text=True).stdout.split('\n')[0].strip()


def iq_matrix(work, name):
    subprocess.run(['iqtree2', '-s', 'a.fa', '-st', 'AA', '-m', name.upper(), '--prefix', 'q' + name, '-n', '0', '-T', '1', '--seed', '1', '-quiet', '-vv'], cwd=work, capture_output=True, check=True)
    lines = open(os.path.join(work, 'q' + name + '.iqtree')).read().split('\n')
    i = lines.index('Rate matrix Q:') + 2
    rows = {}
    for l in lines[i:i + 20]:
        f = l.split()
        rows[f[0]] = [float(x) for x in f[1:]]
    return np.array([[rows[a][IQ_ORDER.index(b)] for b in AA] for a in AA])


with tempfile.TemporaryDirectory() as work:
    for name, seed, length, times, gaps in CASES:
        seqs = make_alignment(seed, name, length, times, gaps)
        n = len(seqs)
        entry = {'model': name, 'seed': seed, 'rows': seqs, 'scipy': [[None] * n for _ in range(n)]}
        for i in range(n):
            for j in range(i):
                d = ml_distance(name, counts(seqs[i], seqs[j]))
                entry['scipy'][i][j] = entry['scipy'][j][i] = d
            entry['scipy'][i][i] = 0.0
        if have_iqtree:
            with open(os.path.join(work, 'a.fa'), 'w') as f:
                for i, s in enumerate(seqs):
                    f.write(f'>s{i}\n{s}\n')
            for stale in os.listdir(work):
                if stale != 'a.fa':
                    os.remove(os.path.join(work, stale))
            r = subprocess.run(['iqtree2', '-s', 'a.fa', '-st', 'AA', '-m', name.upper(), '--prefix', 'm', '-T', '1', '--seed', '1', '-fast', '-quiet'], cwd=work, capture_output=True)
            lines = open(os.path.join(work, 'm.mldist')).read().strip().split('\n')[1:]
            entry['iqtree'] = [[float(x) for x in l.split()[1:]] for l in lines]
        out['cases'].append(entry)
    if have_iqtree:
        out['qDifference'] = {}
        for name in ('jtt', 'wag'):
            with open(os.path.join(work, 'a.fa'), 'w') as f:
                f.write('>a\nACDEFGHIKLMNPQRSTVWY\n>b\nACDEFGHIKLMNPQRSTVWA\n>c\nACDEFGHIKLMNPQRSTVAA\n>d\nACDEFGHIKLMNPQRSTAAA\n')
            for stale in os.listdir(work):
                if stale != 'a.fa':
                    os.remove(os.path.join(work, stale))
            out['qDifference'][name] = float(np.abs(MODELS[name][0] - iq_matrix(work, name)).max())

with open(sys.argv[2], 'w') as f:
    json.dump(out, f, indent=0, separators=(',', ':'))
