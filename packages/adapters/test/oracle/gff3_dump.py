"""Independent reader for the GFF3 writer. Usage: python3 -I gff3_dump.py <file.gff3>   (BCBio.GFF and Bio must be importable)
Two readings of one GFF3 file, as JSON:
  'bcbio':   BCBio-GFF 0.7.1 on Biopython 1.89: per sequence its id, length and sequence, and every part of every feature (nested
             ones included) as 'type|strand|start-end' (one-based, inclusive; strand -1 or 1), sorted;
  'features': a small reader written here from the GFF3 specification, sharing no code with the program: lines joined by (sequence, ID),
             attributes split at ';' and ',' and decoded with urllib's unquote, the bases of every feature taken from the ##FASTA
             section in the direction of the feature (parts descending and reverse-complemented on '-'), and for a CDS the protein
             that Biopython translates from those bases after the first part's phase is removed (transl_table attribute, default 1).
Nothing here is part of the product."""
import json, sys, warnings
from urllib.parse import unquote
warnings.simplefilter('ignore')
from Bio.Seq import Seq
from BCBio import GFF

path = sys.argv[1]
raw = open(path, encoding='utf-8').read()
out = {'bcbio': None, 'bcbio_error': None, 'regions': {}, 'seqs': {}, 'features': []}

# ---- BCBio
def flat(f, acc, parent=None):
  own = f.qualifiers.get('Parent') or []
  if parent is not None and own and own[0] != parent: return
  try: parts = [[int(p.start) + 1, int(p.end), p.strand] for p in f.location.parts]
  except Exception: parts = []
  for st, en, strand in parts: acc.append('%s|%d|%d-%d' % (f.type, -1 if strand == -1 else 1, st, en))
  for s in getattr(f, 'sub_features', []): flat(s, acc, (f.qualifiers.get('ID') or [None])[0])
try:
  recs = []
  with open(path, encoding='utf-8') as h:
    for r in GFF.parse(h):
      acc = []
      for f in r.features: flat(f, acc)
      try: seq = str(r.seq)
      except Exception: seq = None
      recs.append({'id': r.id, 'length': len(seq) if seq is not None else None, 'seq': seq, 'parts': sorted(acc)})
  out['bcbio'] = recs
except Exception as e:
  out['bcbio_error'] = type(e).__name__ + ': ' + str(e)[:200]

# ---- a plain reader
lines = raw.split('\n')
fasta = None
feats, byid = [], {}
for ln in lines:
  if ln.startswith('##FASTA'): fasta = []; continue
  if fasta is not None: fasta.append(ln); continue
  if ln.startswith('##sequence-region'):
    _, sid, a, b = ln.split()
    out['regions'][unquote(sid)] = [int(a), int(b)]
    continue
  if ln.startswith('#') or ln.strip() == '': continue
  c = ln.split('\t')
  assert len(c) == 9, ln
  seqid, source, typ, s, e, score, strand, phase, attrs = c
  seqid = unquote(seqid)
  at = {}
  order = []
  if attrs != '.':
    for tok in attrs.split(';'):
      tok = tok.strip()
      if tok == '' or tok.find('=') <= 0: continue  # a word with no tag=value form is not an attribute
      tag, _, val = tok.partition('=')
      tag = unquote(tag)
      vals = [unquote(v) for v in val.split(',')]
      at.setdefault(tag, []).extend(vals)
  fid = at.get('ID', [None])[0]
  part = [int(s), int(e), phase]
  key = (seqid, fid, typ, strand) if fid is not None else None
  if key is not None and key in byid:
    byid[key]['parts'].append(part)
    continue
  f = {'seqid': seqid, 'type': typ, 'source': source, 'score': score, 'strand': strand, 'parts': [part], 'attrs': at}
  feats.append(f)
  if key is not None: byid[key] = f
seqs = {}
if fasta is not None:
  cur = None
  for ln in fasta:
    if ln.startswith('>'): cur = ln[1:].split()[0]; seqs[cur] = []
    elif ln.strip() and cur is not None: seqs[cur].append(ln.strip())
out['seqs'] = {k: ''.join(v) for k, v in seqs.items()}
comp = str.maketrans('ACGTUacgtu', 'TGCAAtgcaa')
for f in feats:
  seq = out['seqs'].get(f['seqid'])
  ex = None
  if seq is not None:
    ps = sorted(f['parts'], key=lambda p: (p[0], p[1]))
    if f['strand'] == '-':
      ex = ''.join(seq[p[0] - 1:p[1]].translate(comp)[::-1] for p in reversed(ps))
    else:
      ex = ''.join(seq[p[0] - 1:p[1]] for p in ps)
    ex = ex.upper()
  f['extracted'] = ex
  f['protein'] = None
  if f['type'] == 'CDS' and ex is not None and f['strand'] in '+-':
    ps = sorted(f['parts'], key=lambda p: (p[0], p[1]), reverse=(f['strand'] == '-'))
    ph = ps[0][2]
    if ph in ('0', '1', '2'):
      body = ex[int(ph):]
      body = body[:len(body) // 3 * 3]
      try: f['protein'] = str(Seq(body).translate(table=int((f['attrs'].get('transl_table') or ['1'])[0])))
      except Exception as e: f['protein'] = 'ERROR ' + type(e).__name__
out['features'] = feats
print(json.dumps(out))
