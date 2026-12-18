"""Makes self-contained GFF3 files from annotation-only GFF3 files, for testing the reader on real annotation lines.
Usage: python3 -I gff3_prepare.py <source dir with *.gff/*.gff3> <out dir>
Each output file keeps every annotation line byte for byte, gets '##gff-version 3' on top when the source lacks it, and a
##FASTA section whose sequences are deterministic pseudo-random ACGT (seeded by the sequence name), as long as the largest end
coordinate used on that name. The sequences are made up: only the annotation is real. Nothing here is part of the product."""
import hashlib, os, random, sys
src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
MAX = 25_000_000
made = []
for name in sorted(os.listdir(src)):
  if not name.endswith(('.gff', '.gff3')): continue
  text = open(os.path.join(src, name), 'rb').read().decode('utf-8')
  lines = text.splitlines()
  head = next((l for l in lines if l.strip()), '')
  if head.startswith('##') and 'gff-version' in head and not head.split()[1:] == ['3']: continue  # not GFF version 3
  if '##FASTA' in lines: body = lines
  else:
    ends = {}
    for l in lines:
      if l.startswith('#') or not l.strip(): continue
      c = l.split('\t')
      if len(c) != 9 or not c[3].isdigit() or not c[4].isdigit(): continue
      ends[c[0]] = max(ends.get(c[0], 0), int(c[4]))
    if not ends or max(ends.values()) > MAX: continue
    body = lines + ['##FASTA']
    for sid, n in ends.items():
      rnd = random.Random(int(hashlib.sha256(sid.encode()).hexdigest()[:12], 16))
      s = ''.join(rnd.choice('ACGT') for _ in range(n))
      body.append('>' + sid)
      body += [s[i:i + 60] for i in range(0, n, 60)]
  if not (body[0].startswith('##gff-version') ): body = ['##gff-version 3'] + body
  open(os.path.join(out, name if name.endswith('.gff3') else name + '3'), 'w', newline='\n').write('\n'.join(body) + '\n')
  made.append(name)
print(len(made), 'files:', ' '.join(made))
