"""Independent reader for the flat-file writers: Biopython SeqIO's view of one GenBank or EMBL file, as JSON.
Usage: python3 -I flat_dump.py <file> <genbank|embl>
Prints, per record: id, name, description, sequence (as written), topology, molecule type, accessions, version, and per feature:
type, location parts [start, end, strand] (zero-based half-open, as Biopython reports them), the location operator and the qualifiers.
Biopython 1.89. Nothing here is part of the product."""
import json, sys, warnings
from Bio import SeqIO
warnings.simplefilter('ignore')
path, fmt = sys.argv[1], sys.argv[2]
out = []
for r in SeqIO.parse(path, fmt):
  feats = []
  for f in r.features:
    try:
      parts = [[int(x.start), int(x.end), x.strand, type(x.start).__name__, type(x.end).__name__, getattr(x, 'ref', None)] for x in f.location.parts]
      op = getattr(f.location, 'operator', None)
    except Exception:
      parts, op = None, None
    feats.append({'type': f.type, 'parts': parts, 'op': op, 'qualifiers': {k: list(v) for k, v in f.qualifiers.items()}})
  try:
    seq = str(r.seq)
  except Exception:
    seq = None
  a = r.annotations
  out.append({'id': r.id, 'name': r.name, 'description': r.description, 'seq': seq, 'topology': a.get('topology'), 'molecule_type': a.get('molecule_type'),
              'accessions': a.get('accessions'), 'version': a.get('sequence_version'), 'comment': a.get('comment'), 'features': feats})
print(json.dumps(out))
