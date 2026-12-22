"""Independent oracle for alignment-format readers: Biopython AlignIO output for each test file.
Usage: python3 -I alignment_oracle.py <Biopython Tests dir> <out.json>
Biopython 1.89, files from its source distribution (Biopython License). Nothing here is part of the product."""
import hashlib, json, os, sys, warnings
from Bio import AlignIO
warnings.simplefilter('ignore')
root, out = sys.argv[1], sys.argv[2]
cands = {
  'Clustalw': ['clustal'],
  'Phylip': ['phylip', 'phylip-relaxed', 'phylip-sequential'],
  'Stockholm': ['stockholm'],
  'Nexus': ['nexus'],
  'msf': ['msf'],
}
sha = lambda s: hashlib.sha256(s.encode('utf-8')).hexdigest()
res = {}
for d, fmts in cands.items():
  for name in sorted(os.listdir(os.path.join(root, d))):
    p = os.path.join(root, d, name)
    if not os.path.isfile(p): continue
    if name.endswith(('.fa', '.a2m', '.tree', '.ali')): continue
    raw = open(p, 'rb').read()
    entry = {'sha256': hashlib.sha256(raw).hexdigest(), 'results': {}}
    for f in fmts:
      try:
        alns = list(AlignIO.parse(p, f))
        if len(alns) != 1:
          entry['results'][f] = {'ok': False, 'why': f'{len(alns)} alignments'}
          continue
        a = alns[0]
        ids = [r.id for r in a]
        seqs = [str(r.seq) for r in a]
        entry['results'][f] = {'ok': True, 'records': len(a), 'columns': a.get_alignment_length(), 'ids': sha('\n'.join(ids)), 'seqs': sha('\n'.join(seqs)), 'idsList': ids}
      except Exception as e:
        entry['results'][f] = {'ok': False, 'why': type(e).__name__}
    res[f'{d}/{name}'] = entry
json.dump({'tool': 'Biopython 1.89 AlignIO', 'files': res}, open(out, 'w'), indent=1, sort_keys=True)
print(len(res), 'files')
