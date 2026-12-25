"""Independent oracle for codon translation: Biopython 1.89 (Bio.Seq.translate and Bio.Data.CodonTable), NCBI tables 1, 2, 4, 11.
Usage: python3 -I codon_oracle.py <out.json>. Not part of the product."""
import itertools, json, sys, warnings
from Bio.Seq import Seq
from Bio.Data import CodonTable
warnings.simplefilter('ignore')
A = 'ACGTRYSWKMBDHVN'
triples = [''.join(t) for t in itertools.product(A, repeat=3)]
out = {'tool': 'Biopython 1.89', 'alphabet': A, 'tables': {}}
for tid in (1, 2, 4, 11):
  t = CodonTable.unambiguous_dna_by_id[tid]
  out['tables'][str(tid)] = {
    'translation': ''.join(str(Seq(c).translate(table=tid)) for c in triples),
    'starts': sorted(t.start_codons),
    'stops': sorted(t.stop_codons),
  }
json.dump(out, open(sys.argv[1], 'w'), sort_keys=True)
print(len(triples), 'triples x 4 tables')
