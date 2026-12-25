"""Writes treeops_oracle.json: random trees, and what Biopython Phylo and dendropy do with them.
  - outgroup rooting: Biopython's root_with_outgroup and dendropy's reroot_at_edge, with the two halves of the cut branch set
    explicitly to half of its length (the convention of the program is its own; the tools are the oracle for everything else);
  - midpoint rooting: Biopython's root_at_midpoint and dendropy's reroot_at_midpoint, and the longest leaf-to-leaf distance;
  - Robinson-Foulds: dendropy's symmetric_difference on unrooted trees and the splits counted again with Biopython Phylo.
Usage: python3 -I treeops_oracle.py <out.json>   (needs biopython and dendropy; their versions are written into the file)"""
import io, json, random, sys, warnings
import Bio
import dendropy
from dendropy.calculate import treecompare
from Bio import Phylo

warnings.filterwarnings("ignore", message="Calculating MRCA on an unrooted tree")  # the seed node is the root of the written tree, which is what is meant
rnd = random.Random(20261223)

def fmt(x):
    return repr(round(x, 6))

def random_tree(names, equal_lengths=False, polytomy=0.0, supports=False, binary_root=False):
    """Random rooted binary tree by joining, then inner edges collapsed with probability `polytomy`; the root gets three children
    unless `binary_root`. Nodes are dicts."""
    nodes = [{"name": n, "children": []} for n in names]
    while len(nodes) > 1:
        i, j = rnd.sample(range(len(nodes)), 2)
        a, b = nodes[i], nodes[j]
        nodes = [x for k, x in enumerate(nodes) if k not in (i, j)]
        nodes.append({"name": None, "children": [a, b]})
    root = nodes[0]
    def collapse(n):
        kids = []
        for c in n["children"]:
            collapse(c)
            if c["children"] and rnd.random() < polytomy:
                kids.extend(c["children"])
            else:
                kids.append(c)
        n["children"] = kids
    collapse(root)
    if not binary_root and len(root["children"]) == 2:
        # make the root a trifurcation: merge the first inner child into the root when there is one
        inner = [c for c in root["children"] if c["children"]]
        if inner:
            c = inner[0]
            root["children"] = [x for x in root["children"] if x is not c] + c["children"]
    def label(n, top):
        n["length"] = None if top else (float(rnd.choice([1, 2])) if equal_lengths else round(rnd.uniform(0.01, 3.0), 4))
        n["support"] = None
        if supports and n["children"] and not top:
            n["support"] = float(rnd.randint(0, 100))
        for c in n["children"]:
            label(c, False)
    label(root, True)
    return root

def newick(n, top=True):
    body = "(" + ",".join(newick(c, False) for c in n["children"]) + ")" if n["children"] else ""
    lab = n["name"] if not n["children"] else (fmt(n["support"]) if n["support"] is not None else "")
    ln = "" if n["length"] is None else ":" + fmt(n["length"])
    return body + (lab or "") + ln + (";" if top else "")

def leaves_of(n):
    return [n["name"]] if not n["children"] else [l for c in n["children"] for l in leaves_of(c)]

def bio_tree(text):
    return Phylo.read(io.StringIO(text), "newick")

def bio_clades(tree):
    """clade key -> length for every clade but the root, and the number of children of the root"""
    out = {}
    for c in tree.find_clades(order="preorder"):
        if c is tree.root:
            continue
        out["|".join(sorted(t.name for t in c.get_terminals()))] = c.branch_length
    return {"clades": out, "rootChildren": len(tree.root.clades)}

def dendro_clades(tree):
    out = {}
    for nd in tree.preorder_node_iter():
        if nd is tree.seed_node:
            continue
        out["|".join(sorted(l.taxon.label for l in nd.leaf_iter()))] = nd.edge.length
    return {"clades": out, "rootChildren": len(tree.seed_node.child_nodes())}

def below_sets(n, top=True, acc=None):
    acc = [] if acc is None else acc
    if not top:
        acc.append(sorted(leaves_of(n)))
    for c in n["children"]:
        below_sets(c, False, acc)
    return acc

def edge_length_of(root, key):
    found = []
    def walk(n, top):
        if not top and "|".join(sorted(leaves_of(n))) == key:
            found.append(n["length"])
        for c in n["children"]:
            walk(c, False)
    walk(root, True)
    return found[0]

def splits_from_bio(text):
    tree = bio_tree(text)
    names = sorted(t.name for t in tree.get_terminals())
    full = frozenset(names)
    out = set()
    for c in tree.get_nonterminals():
        if c is tree.root:
            continue
        s = frozenset(t.name for t in c.get_terminals())
        if 2 <= len(s) <= len(names) - 2:
            out.add(s if names[0] not in s else full - s)  # the side that does not hold the first leaf
    return out

cases = {"outgroup": [], "midpoint": [], "rf": []}

# ---- outgroup rooting: trifurcating roots, outgroups that are clades of the tree as written
for k in range(80):
    n = rnd.randint(4, 14)
    names = [f"t{i}" for i in range(n)]
    root = random_tree(names, polytomy=0.25 if k % 4 == 3 else 0.0, supports=(k % 2 == 0))
    if len(root["children"]) < 3:
        continue
    text = newick(root)
    sets = [s for s in below_sets(root) if len(s) <= n - 2]
    picks = rnd.sample(sets, min(3, len(sets)))
    for s in picks:
        key = "|".join(s)
        L = edge_length_of(root, key)
        half = round(L / 2, 10)
        bt = bio_tree(text)
        bt.root_with_outgroup(s, outgroup_branch_length=half)
        # Biopython keeps the original length on the other side of the root: set it to the other half (the convention)
        other = [c for c in bt.root.clades if "|".join(sorted(t.name for t in c.get_terminals())) != key]
        assert len(other) == 1, (text, s)
        other[0].branch_length = half
        dt = dendropy.Tree.get(data=text, schema="newick", rooting="force-unrooted")
        mrca = dt.mrca(taxon_labels=s)
        dt.reroot_at_edge(mrca.edge, length1=half, length2=half, update_bipartitions=True)
        # supports as the input says, by split (Biopython and dendropy do not move a label with its branch)
        splitsup = {}
        def walk(nd, top=True):
            if not top and nd["children"] and nd["support"] is not None:
                ss = set(leaves_of(nd))
                splitsup["|".join(sorted(ss if names[0] not in ss else set(names) - ss))] = nd["support"]
            for c in nd["children"]:
                walk(c, False)
        walk(root)
        cases["outgroup"].append({"newick": text, "outgroup": s, "length": L, "bio": bio_clades(bt), "dendropy": dendro_clades(dt), "splitSupport": splitsup})

# ---- midpoint rooting
for k in range(80):
    n = rnd.randint(3, 14)
    names = [f"t{i}" for i in range(n)]
    root = random_tree(names, equal_lengths=(k % 5 == 0), polytomy=0.2 if k % 3 == 2 else 0.0, binary_root=(k % 2 == 1))
    text = newick(root)
    # the longest leaf-to-leaf distance of the tree as written (Biopython's root_at_midpoint changes branch lengths, so it is
    # measured first)
    bt = bio_tree(text)
    nm = [t.name for t in bt.get_terminals()]
    diam = max(bt.distance(a, b) for a in nm for b in nm if a != b)
    bt.root_at_midpoint()
    dt = dendropy.Tree.get(data=text, schema="newick", rooting="force-unrooted")
    dt.reroot_at_midpoint(update_bipartitions=True)
    cases["midpoint"].append({"newick": text, "diameter": diam, "bio": bio_clades(bt), "dendropy": dendro_clades(dt)})

# ---- Robinson-Foulds
def rooted_variant(root):
    return root
for k in range(80):
    n = rnd.randint(4, 16)
    names = [f"t{i}" for i in range(n)]
    a = random_tree(names, polytomy=0.15 if k % 3 == 1 else 0.0, binary_root=(k % 2 == 0))
    rnd.shuffle(names)
    b = random_tree(names, polytomy=0.15 if k % 4 == 2 else 0.0, binary_root=(k % 3 == 0))
    if k % 5 == 0:
        b = json.loads(json.dumps(a))  # the same tree
    ta, tb = newick(a), newick(b)
    ns = dendropy.TaxonNamespace()
    da = dendropy.Tree.get(data=ta, schema="newick", rooting="force-unrooted", taxon_namespace=ns)
    db = dendropy.Tree.get(data=tb, schema="newick", rooting="force-unrooted", taxon_namespace=ns)
    da.encode_bipartitions(); db.encode_bipartitions()
    sa, sb = splits_from_bio(ta), splits_from_bio(tb)
    cases["rf"].append({
        "a": ta, "b": tb, "dendropyRf": treecompare.symmetric_difference(da, db),
        "bioSplitsA": len(sa), "bioSplitsB": len(sb), "bioShared": len(sa & sb), "bioRf": len(sa ^ sb),
        "sharedSplits": sorted(sorted(s) for s in sa & sb), "onlyA": sorted(sorted(s) for s in sa - sb), "onlyB": sorted(sorted(s) for s in sb - sa),
    })

json.dump({"biopython": Bio.__version__, "dendropy": dendropy.__version__, "cases": cases}, open(sys.argv[1], "w"), indent=0)
print({k: len(v) for k, v in cases.items()})
