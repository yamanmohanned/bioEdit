"""Independent oracle for the GenBank reader: Biopython SeqIO output for each GenBank test file.
Usage: python3 -I genbank_oracle.py <Biopython Tests dir> <out.json>
Biopython 1.89, files from its source distribution (Biopython License). Nothing here is part of the product."""
import hashlib, json, os, sys, warnings
from Bio import SeqIO
warnings.simplefilter('ignore')
root, out = sys.argv[1], sys.argv[2]
sha = lambda s: hashlib.sha256(s.encode('utf-8')).hexdigest()
def seq_digest(r):
  try: return sha(str(r.seq).upper())
  except Exception: return None  # sequence content undefined (no ORIGIN data)
res = {}
d = os.path.join(root, 'GenBank')
for name in sorted(os.listdir(d)):
  if not name.endswith(('.gb', '.gbk', '.gp', '.gbwithparts')) or name.endswith('_output.gbk'): continue
  p = os.path.join(d, name)
  raw = open(p, 'rb').read()
  entry = {'sha256': hashlib.sha256(raw).hexdigest()}
  try:
    recs = list(SeqIO.parse(p, 'genbank'))
    out_recs = []
    for r in recs:
      feats = []
      for f in r.features:
        try:
          parts = [[int(x.start), int(x.end), x.strand] for x in f.location.parts]
          op = getattr(f.location, 'operator', None)
        except Exception as e:
          parts, op = None, None
        feats.append({'type': f.type, 'parts': parts, 'op': op, 'strand': f.location.strand if f.location is not None else None})
      out_recs.append({
        'id': r.id, 'name': r.name, 'description': r.description, 'length': len(r.seq), 'seqUpper': seq_digest(r),
        'molecule': r.annotations.get('molecule_type'), 'topology': r.annotations.get('topology'),
        'features': feats,
      })
    entry.update({'ok': True, 'records': out_recs})
  except Exception as e:
    entry.update({'ok': False, 'why': type(e).__name__ + ': ' + str(e)[:120]})
  res[name] = entry
json.dump({'tool': 'Biopython 1.89 SeqIO genbank', 'files': res}, open(out, 'w'), indent=1, sort_keys=True)
print(len(res), 'files', sum(1 for v in res.values() if v['ok']), 'parsed')
