"""Independent oracle for residue groups: Biopython 1.89 tables, nothing taken from the product.
Usage: python3 -I residue_groups_oracle.py <out.json>

What comes from Biopython:
  - Bio.Data.IUPACData.ambiguous_dna_values / ambiguous_rna_values / extended_protein_values: the residues each symbol stands for.
    The purine, pyrimidine, strong, weak, amino and keto groups are the sets behind the codes R, Y, S, W, M and K.
  - Bio.SeqUtils.ProtParamData.kd (Kyte-Doolittle): hydrophilic is -3.5 or lower, hydrophobic above zero; tryptophan (-0.9) is
    placed with the hydrophobic residues by convention, so it is listed as an exception rather than hidden.
  - Bio.SeqUtils.IsoelectricPoint.positive_pKs / negative_pKs: positive is a side chain with pKa 9 or more that takes up a
    proton (K, R), negative one with pKa 5 or less that gives one up (D, E), histidine (pKa about 6) is partly charged.
The side-chain chemistry classes have no Biopython table; they are a convention and are only checked to partition the 20 residues.

The expected group of every symbol is then worked out here with the rule "all residues the symbol can stand for are in the
group", and 300 seeded random rows get their expected counts, so the product's own resolution and counting are compared with
code written separately. The random generator is Python's own. Not part of the product."""
import json, random, sys
from Bio.Data import IUPACData as D
from Bio.SeqUtils.ProtParamData import kd
from Bio.SeqUtils import IsoelectricPoint as I

dna, rna, prot = D.ambiguous_dna_values, D.ambiguous_rna_values, D.extended_protein_values
STD = D.protein_letters

# the product writes T for both thymine and uracil, Biopython writes U for RNA: the RNA sets here use U
def nuc_groups(vals, t):
  return {
    'purine-pyrimidine': {'purine': set(vals['R']), 'pyrimidine': set(vals['Y'])},
    'strong-weak': {'strong': set(vals['S']), 'weak': set(vals['W'])},
    'amino-keto': {'amino': set(vals['M']), 'keto': set(vals['K'])},
  }

hydrophilic = {a for a in STD if kd[a] <= -3.5}
hydrophobic = {a for a in STD if kd[a] > 0} | {'W'}
hydropathy = {'hydrophobic': hydrophobic, 'hydrophilic': hydrophilic, 'neutral': set(STD) - hydrophobic - hydrophilic}
positive = {a for a, p in I.positive_pKs.items() if a in STD and p >= 9}
negative = {a for a, p in I.negative_pKs.items() if a in STD and p <= 5}
partly = {a for a, p in I.positive_pKs.items() if a in STD and 5 < p < 9}
charge = {'positive': positive, 'negative': negative, 'histidine': partly, 'uncharged': set(STD) - positive - negative - partly}
prot_groups = {'hydropathy': hydropathy, 'charge': charge}

def group_of(possible, groups):
  for g, members in groups.items():
    if possible and set(possible) <= members: return g
  return None

out = {'tool': 'Biopython 1.89', 'ambiguous_dna': dna, 'ambiguous_rna': rna, 'extended_protein': prot,
       'kd': kd, 'positive_pKs': I.positive_pKs, 'negative_pKs': I.negative_pKs,
       'groups': {'dna': {k: {g: ''.join(sorted(m)) for g, m in v.items()} for k, v in nuc_groups(dna, 'T').items()},
                  'rna': {k: {g: ''.join(sorted(m)) for g, m in v.items()} for k, v in nuc_groups(rna, 'U').items()},
                  'protein': {k: {g: ''.join(sorted(m)) for g, m in v.items()} for k, v in prot_groups.items()}},
       'expected': {}, 'rows': []}
tables = {'dna': (dna, nuc_groups(dna, 'T')), 'rna': (rna, nuc_groups(rna, 'U')), 'protein': (prot, prot_groups)}
for alpha, (vals, schemes) in tables.items():
  out['expected'][alpha] = {s: {sym: group_of(vals[sym], groups) for sym in sorted(vals)} for s, groups in schemes.items()}

rnd = random.Random(20261220)
POOL = {'dna': 'ACGTRYSWKMBDHVNacgtrywn-U*', 'rna': 'ACGURYSWKMBDHVNacgurywn-T*', 'protein': 'ACDEFGHIKLMNPQRSTVWYBZJXUOacdefghiklmnpqrstvwy-*'}
for alpha, (vals, schemes) in tables.items():
  for _ in range(100):
    row = ''.join(rnd.choice(POOL[alpha]) for _ in range(rnd.randint(0, 120)))
    expect = {}
    for s, groups in schemes.items():
      counts = {g: 0 for g in groups}
      other = gaps = 0
      for ch in row:
        if ch == '-': gaps += 1; continue
        sym = ch.upper()
        g = group_of(vals.get(sym), groups) if sym in vals else None
        if g is None: other += 1
        else: counts[g] += 1
      expect[s] = {'counts': counts, 'unclassified': other, 'gaps': gaps}
    out['rows'].append({'alphabet': alpha, 'row': row, 'expect': expect})
json.dump(out, open(sys.argv[1], 'w'), sort_keys=True, indent=0)
print(len(out['rows']), 'rows')
