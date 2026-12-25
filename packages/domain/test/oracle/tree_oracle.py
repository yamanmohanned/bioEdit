"""Writes tree_oracle.json: random distance matrices, the neighbour-joining tree Biopython builds from each, and scipy's
average-linkage (UPGMA) merge heights. Usage: python3 -I tree_oracle.py <out.json>   (needs biopython and scipy)"""
import json, random, sys
from Bio.Phylo.TreeConstruction import DistanceMatrix, DistanceTreeConstructor
from scipy.cluster.hierarchy import linkage
from scipy.spatial.distance import squareform
import numpy as np

rnd = random.Random(20261221)
cases = []
for k in range(60):
    n = rnd.randint(2, 14)
    names = [f"t{i}" for i in range(n)]
    d = [[0.0] * n for _ in range(n)]
    for i in range(n):
        for j in range(i):
            d[i][j] = d[j][i] = round(rnd.uniform(0.01, 2.0), 6)
    lower = [[d[i][j] for j in range(i + 1)] for i in range(n)]
    dm = DistanceMatrix(names, lower)
    tree = DistanceTreeConstructor().nj(dm)

    def nested(c):
        return {"name": c.name if c.is_terminal() else None, "length": c.branch_length, "children": [nested(x) for x in c.clades]}

    case = {"names": names, "d": d, "nj": nested(tree.root)}
    if n >= 2:
        Z = linkage(squareform(np.array(d), checks=False), method="average")
        # members of every merged cluster and its height (= distance / 2)
        members = {i: [i] for i in range(n)}
        merges = []
        for idx, (a, b, dist, _cnt) in enumerate(Z):
            m = sorted(members[int(a)] + members[int(b)])
            members[n + idx] = m
            merges.append({"leaves": m, "height": float(dist) / 2})
        case["upgma"] = merges
    cases.append(case)
json.dump({"scipy": __import__("scipy").__version__, "biopython": __import__("Bio").__version__, "cases": cases}, open(sys.argv[1], "w"))
