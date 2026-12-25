"""Independent oracle for the GFF3 reader: BCBio-GFF 0.7.1 on Biopython 1.89 output for each self-contained GFF3 file.
Usage: python3 -I gff3_oracle.py <dir of GFF3 files with ##FASTA> <out.json>   (BCBio.GFF must be importable)
Every feature, nested ones included, is listed flat, one entry per part: 'type|strand|start-end' (one-based, inclusive; strand is -1 or 1, unstranded counts as 1), sorted;
a digest of the sorted list is kept, and the list itself when it is short. Nothing here is part of the product."""
import hashlib, json, os, sys, warnings
warnings.simplefilter('ignore')
from BCBio import GFF
root, out = sys.argv[1], sys.argv[2]
def flat(f, acc, parent=None):
  # BCBio lists a feature once under each of its Parent values; it is kept only under the first, so one input line counts once.
  own = f.qualifiers.get('Parent') or []
  if parent is not None and own and own[0] != parent: return
  try:
    parts = sorted([[int(p.start) + 1, int(p.end), p.strand] for p in f.location.parts], key=lambda x: (x[0], x[1]))
  except Exception:
    parts = None
  acc.append({'type': f.type, 'strand': f.location.strand if f.location is not None else None, 'parts': parts, 'id': (f.qualifiers.get('ID') or [None])[0]})
  for s in getattr(f, 'sub_features', []): flat(s, acc, (f.qualifiers.get('ID') or [None])[0])
def lines(feats):
  out = []
  for f in feats:
    for st, en, strand in (f['parts'] or []): out.append('%s|%d|%d-%d' % (f['type'], -1 if strand == -1 else 1, st, en))
  return sorted(out)
res = {}
for name in sorted(os.listdir(root)):
  if not name.endswith('.gff3'): continue
  p = os.path.join(root, name)
  raw = open(p, 'rb').read()
  entry = {'sha256': hashlib.sha256(raw).hexdigest()}
  try:
    recs = []
    with open(p) as h:
      for r in GFF.parse(h):
        feats = []
        for f in r.features: flat(f, feats)
        try: length, seq = len(r.seq), hashlib.sha256(str(r.seq).encode()).hexdigest()
        except Exception: length, seq = None, None  # features on a name with no sequence in the file
        ls = lines(feats)
        recs.append({'id': r.id, 'length': length, 'seq': seq, 'featureCount': len(ls), 'featureDigest': hashlib.sha256('\n'.join(ls).encode()).hexdigest(), 'features': ls if len(ls) <= 300 else None})
    entry.update({'ok': True, 'records': recs})
  except Exception as e:
    entry.update({'ok': False, 'why': type(e).__name__ + ': ' + str(e)[:120]})
  res[name] = entry
json.dump({'tool': 'BCBio-GFF 0.7.1 on Biopython 1.89', 'files': res}, open(out, 'w'), indent=1, sort_keys=True)
print(len(res), 'files', sum(1 for v in res.values() if v['ok']), 'parsed')
