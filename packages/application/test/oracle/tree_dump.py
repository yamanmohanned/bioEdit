"""Reads a Newick file with Biopython and prints every clade as JSON: its leaves (sorted), its branch length and its confidence.
Used by the tests as an independent reader of the tree files that IQ-TREE writes. Run with `python3 -I`."""
import json
import sys

from Bio import Phylo

tree = Phylo.read(sys.argv[1], "newick")
out = []
for clade in tree.find_clades(order="preorder"):
    leaves = sorted(t.name for t in clade.get_terminals())
    out.append({"leaves": leaves, "length": clade.branch_length, "support": clade.confidence})
print(json.dumps(out))
