"""Independent oracle for motif search: Biopython 1.89 Bio.SeqUtils.nt_search (IUPAC motif over a sequence, overlaps included).
Usage: python3 -I motif_oracle.py <out.json>
Cases are random and seeded (Python's own generator, not the product's), sequences hold only A, C, G, T because nt_search
compares sequence letters literally. The reverse strand is searched with the reverse complement of the motif, which Biopython
computes itself. Nothing here is part of the product."""
import json, random, sys
from Bio.Seq import Seq
from Bio.SeqUtils import nt_search
rnd = random.Random(20261218)
CODES = 'ACGTRYSWKMBDHVN'
cases = []
for i in range(400):
  n = rnd.randint(1, 90)
  seq = ''.join(rnd.choice('ACGT') for _ in range(n))
  m = rnd.randint(1, 6)
  # mostly the exact letters, so matches exist; some degenerate codes
  pat = ''.join(rnd.choice('ACGT') if rnd.random() < 0.55 else rnd.choice(CODES) for _ in range(m))
  fwd = nt_search(seq, pat)[1:]
  rc = str(Seq(pat).reverse_complement())
  rev = nt_search(seq, rc)[1:]
  cases.append({'seq': seq, 'pattern': pat, 'reverse_pattern': rc, 'forward': fwd, 'reverse': rev})
json.dump({'biopython': '1.89', 'cases': cases}, open(sys.argv[1], 'w'), indent=0)
