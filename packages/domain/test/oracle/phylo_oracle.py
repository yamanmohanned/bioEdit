"""Writes phylo_oracle.json: evolutionary distances computed by this independent script (not by the program's formulas), the
neighbour-joining tree Biopython builds from them, scipy's average-linkage (UPGMA) merge heights, bootstrap support computed
from the same random numbers (mulberry32, re-implemented here), and Biopython's reading of a set of Newick strings.
Usage: python3 -I phylo_oracle.py <out.json>   (needs biopython and scipy)"""
import io, json, math, random, sys
from Bio import Phylo
from Bio.Phylo.TreeConstruction import DistanceMatrix, DistanceTreeConstructor
from scipy.cluster.hierarchy import linkage
from scipy.spatial.distance import squareform
import numpy as np

M = 0xFFFFFFFF
rnd = random.Random(20261222)
NUC, AMINO = "ACGT", "ACDEFGHIKLMNPQRSTVWY"


def mulberry32(seed):
    st = [seed & M]
    def nxt():
        st[0] = (st[0] + 0x6D2B79F5) & M
        t = st[0]
        t = ((t ^ (t >> 15)) * (t | 1)) & M
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & M)) & M
        return ((t ^ (t >> 14)) & M) / 4294967296
    return nxt


def code(c, mol):
    c = c.upper()
    if mol == "nuc" and c == "U":
        c = "T"
    a = NUC if mol == "nuc" else AMINO
    return a.index(c) + 1 if c in a else 0


def dist(x, y, cols, mol, model):
    comp = diff = ts = 0
    for i in cols:
        a, b = x[i], y[i]
        if a == 0 or b == 0:
            continue
        comp += 1
        if a != b:
            diff += 1
            if mol == "nuc" and abs(a - b) == 2:
                ts += 1
    if comp == 0:
        return None
    p = diff / comp
    if model == "p":
        return p
    if model == "jc":
        w = 1 - 4 * p / 3
        return -0.75 * math.log(w) if w > 0 else None
    if model == "poisson":
        return -math.log(1 - p) if p < 1 else None
    P, Q = ts / comp, (diff - ts) / comp
    w1, w2 = 1 - 2 * P - Q, 1 - 2 * Q
    return -0.5 * math.log(w1) - 0.25 * math.log(w2) if w1 > 0 and w2 > 0 else None


def matrix(codes, cols, mol, model):
    n = len(codes)
    d = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i):
            v = dist(codes[i], codes[j], cols, mol, model)
            if v is None:
                return None
            d[i][j] = d[j][i] = v
    return d


def nested(c):
    return {"name": c.name if c.is_terminal() else None, "length": c.branch_length, "children": [nested(x) for x in c.clades]}


def nj(names, d):
    lower = [[d[i][j] for j in range(i + 1)] for i in range(len(names))]
    return DistanceTreeConstructor().nj(DistanceMatrix(names, lower))


def splits(tree, names):
    idx = {n: i for i, n in enumerate(names)}
    out = set()
    total = len(names)
    def walk(c):
        if c.is_terminal():
            return [idx[c.name]]
        s = sorted(x for k in c.clades for x in walk(k))
        if c is not tree.root and len(s) >= 2 and total - len(s) >= 2:
            side = s if 0 not in s else [i for i in range(total) if i not in s]
            out.add(",".join(map(str, sorted(side))))
        return s
    walk(tree.root)
    return out


def make_alignment(mol, n, width, div):
    alpha = NUC if mol == "nuc" else AMINO
    base = [rnd.choice(alpha) for _ in range(width)]
    rows = []
    for _ in range(n):
        r = list(base)
        for i in range(width):
            if rnd.random() < div:
                r[i] = rnd.choice(alpha)
        # gaps, ambiguity and lower case
        for _ in range(rnd.randint(0, 3)):
            a = rnd.randrange(width); b = min(width, a + rnd.randint(1, 6))
            for i in range(a, b):
                r[i] = "-"
        for _ in range(rnd.randint(0, 3)):
            r[rnd.randrange(width)] = rnd.choice("NRYKM" if mol == "nuc" else "XBZ")
        s = "".join(r)
        if rnd.random() < 0.3:
            s = s.lower()
        if mol == "nuc" and rnd.random() < 0.15:
            s = s.replace("T", "U").replace("t", "u")
        rows.append(s)
    return rows


def evolve(mol, n, width, rate):
    """Sequences that share a history: a random tree, with substitutions (and some gaps and ambiguity) on every branch."""
    alpha = NUC if mol == "nuc" else AMINO
    def branch(seq, scale):
        r = list(seq)
        for i in range(width):
            if rnd.random() < rate * scale:
                r[i] = rnd.choice(alpha)
        return r
    def grow(seq, k):
        if k == 1:
            return [branch(seq, rnd.uniform(0.3, 1.5))]
        a = rnd.randint(1, k - 1)
        return grow(branch(seq, rnd.uniform(0.2, 1.0)), a) + grow(branch(seq, rnd.uniform(0.2, 1.0)), k - a)
    rows = grow([rnd.choice(alpha) for _ in range(width)], n)
    rnd.shuffle(rows)
    out = []
    for r in rows:
        if rnd.random() < 0.5:
            a = rnd.randrange(width); b = min(width, a + rnd.randint(1, 8))
            for i in range(a, b):
                r[i] = "-"
        if rnd.random() < 0.5:
            r[rnd.randrange(width)] = rnd.choice("NRYKM" if mol == "nuc" else "XBZ")
        out.append("".join(r))
    return out


cases = []
for k in range(40):
    mol = "nuc" if k % 4 != 3 else "prot"
    n = rnd.randint(3, 9)
    width = rnd.randint(40, 140)
    div = rnd.choice([0.05, 0.1, 0.2, 0.35, 0.6])
    rows = make_alignment(mol, n, width, div)
    names = [f"s{i}" for i in range(n)]
    codes = [[code(c, mol) for c in r] for r in rows]
    entry = {"mol": mol, "names": names, "rows": rows, "models": {}}
    for model in (["p", "jc", "k2p"] if mol == "nuc" else ["p", "poisson"]):
        for deletion in ("pairwise", "complete"):
            if deletion == "pairwise":
                cols = list(range(width))
            else:
                cols = [i for i in range(width) if all(c[i] != 0 for c in codes)]
            d = matrix(codes, cols, mol, model)
            e = {"d": d, "columns": len(cols)}
            if d is not None and len(cols) > 0:
                e["nj"] = nested(nj(names, d).root)
                Z = linkage(squareform(np.array(d), checks=False), method="average")
                members = {i: [i] for i in range(n)}
                merges = []
                for idx, (a, b, dd, _c) in enumerate(Z):
                    m = sorted(members[int(a)] + members[int(b)])
                    members[n + idx] = m
                    merges.append({"leaves": m, "height": float(dd) / 2})
                e["upgma"] = merges
            entry["models"][f"{model}/{deletion}"] = e
    cases.append(entry)

# bootstrap: neighbour joining only (the tie rules of Biopython's NJ are the ones the program follows)
boots = []
for k in range(8):
    mol = "nuc" if k % 4 != 3 else "prot"
    n = rnd.randint(5, 9)
    width = rnd.randint(60, 160)
    width = rnd.randint(300, 600)
    rows = evolve(mol, n, width, rnd.choice([0.03, 0.06, 0.1]))
    names = [f"s{i}" for i in range(n)]
    codes = [[code(c, mol) for c in r] for r in rows]
    model = ["p", "jc", "k2p", "poisson"][k % 4] if mol == "nuc" or k % 4 == 3 else "p"
    if mol == "prot":
        model = "poisson"
    if mol == "nuc" and model == "poisson":
        model = "p"
    deletion = "pairwise" if k % 2 == 0 else "complete"
    cols = list(range(width)) if deletion == "pairwise" else [i for i in range(width) if all(c[i] != 0 for c in codes)]
    d0 = matrix(codes, cols, mol, model)
    if d0 is None or not cols:
        continue
    ref = nj(names, d0)
    ref_splits = splits(ref, names)
    seed = rnd.randint(1, 2 ** 31)
    reps = 60
    g = mulberry32(seed)
    per = []
    for _ in range(reps):
        sample = [cols[int(g() * len(cols))] for _ in range(len(cols))]
        d = matrix(codes, sample, mol, model)
        if d is None:
            per.append(None)
            continue
        s1 = splits(nj(names, d), names)
        # a replicate is "unstable" when two distances are equal (to twelve digits) or a one-in-10^12 change of the distances changes the tree: ties that the last digit of a
        # logarithm decides. The program's logarithm may differ from this one in the last digit, so such replicates are not compared.
        n_ = len(d)
        d2 = [[d[i][j] * (1 + 1e-12 * ((3 * i + 5 * j + i * j) % 7)) if i != j else 0.0 for j in range(n_)] for i in range(n_)]
        d2 = [[d2[min(i, j)][max(i, j)] if i != j else 0.0 for j in range(n_)] for i in range(n_)]
        s2 = splits(nj(names, d2), names)
        flat = sorted(round(d[i][j], 12) for i in range(n_) for j in range(i))
        tied = any(flat[x] == flat[x + 1] for x in range(len(flat) - 1))
        per.append({"splits": sorted(s1), "unstable": s1 != s2 or tied})
    valid = sum(1 for x in per if x is not None)
    failed = reps - valid
    counts = {s: sum(1 for x in per if x is not None and s in x["splits"]) for s in ref_splits}
    boots.append({"mol": mol, "names": names, "rows": rows, "model": model, "deletion": deletion, "seed": seed, "replicates": reps,
                  "valid": valid, "failed": failed, "support": counts, "replicates_detail": per})

# Newick strings as Biopython reads them
NEWICKS = [
    "(A:0.1,B:0.2,(C:0.3,D:0.4)95:0.5);",
    "((A,B),(C,D));",
    "((A:1e-3,B:2.5E2):0.1,C:-0.2,D);",
    "('a b':1,'it''s':2,(x:1,y:2)n1:3);",
    "(A:0.1,B:0.2)Root;",
    "( A : 0.1 , B : 0.2 , ( C , D ) 80 : 0.5 ) ;",
    "((((A,B),C),D),E);",
    "(A,B,C,D,E,F);",
]
newick = []
for s in NEWICKS:
    try:
        t = Phylo.read(io.StringIO(s), "newick")
    except Exception as e:  # recorded, so the test can say which strings the independent reader refuses
        newick.append({"text": s, "error": str(e)[:80]})
        continue
    def nn(c):
        return {"name": c.name if c.is_terminal() else None, "inner": (c.name if not c.is_terminal() else None), "length": c.branch_length,
                "support": c.confidence, "children": [nn(x) for x in c.clades]}
    newick.append({"text": s, "tree": nn(t.root)})

json.dump({"scipy": __import__("scipy").__version__, "biopython": __import__("Bio").__version__, "cases": cases, "bootstrap": boots, "newick": newick}, open(sys.argv[1], "w"))
