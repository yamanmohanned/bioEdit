"""Independent oracle for the FASTQ reader: Biopython parses each .fastq of a folder (Sanger / Phred+33) and writes digests.
Files Biopython refuses are recorded as errors. Usage: python3 fastq_oracle.py <dir> > fastq_oracle.json"""
import hashlib, json, os, sys
import Bio
from Bio import SeqIO
def h(b): return hashlib.sha256(b).hexdigest()
out = {"biopython": Bio.__version__, "files": {}}
for name in sorted(os.listdir(sys.argv[1])):
    if not name.endswith(".fastq"): continue
    path = os.path.join(sys.argv[1], name)
    e = {"sha256": h(open(path, "rb").read())}
    try:
        recs = list(SeqIO.parse(path, "fastq"))
        e.update({"ok": True, "reads": len(recs), "ids": h("\n".join(r.id for r in recs).encode()), "seq": h("\n".join(str(r.seq) for r in recs).encode()),
                  "qual": h(b"".join(bytes(r.letter_annotations["phred_quality"]) + b"\n" for r in recs))})
    except Exception as ex:
        e.update({"ok": False, "error": type(ex).__name__})
    out["files"][name] = e
print(json.dumps(out, indent=1, sort_keys=True))
