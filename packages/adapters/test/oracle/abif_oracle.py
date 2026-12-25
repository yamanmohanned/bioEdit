"""Independent oracle for the ABIF reader: Biopython (SeqIO 'abi') reads each file and writes digests of what it found.
Usage: python3 abif_oracle.py <dir with .ab1 files> > abif_oracle.json   (needs `pip install biopython`; version recorded in the output)
Only digests, lengths and short facts are written; no trace data."""
import hashlib, json, os, struct, sys
import Bio
from Bio import SeqIO

def h(b): return hashlib.sha256(b).hexdigest()
out = {"biopython": Bio.__version__, "files": {}}
for name in sorted(os.listdir(sys.argv[1])):
    if not name.endswith(".ab1"): continue
    path = os.path.join(sys.argv[1], name)
    entry = {"sha256": h(open(path, "rb").read())}
    try:
        r = SeqIO.read(path, "abi")
        raw = r.annotations["abif_raw"]
        i16 = lambda seq: h(b"".join(struct.pack(">h", v) for v in seq))
        entry.update({
            "ok": True, "bases": h(str(r.seq).encode()), "baseCount": len(r.seq),
            "quality": h(bytes(r.letter_annotations["phred_quality"])),
            "ploc2": i16(raw["PLOC2"]), "data": {k: i16(raw[k]) for k in ("DATA9", "DATA10", "DATA11", "DATA12")},
            "samples": len(raw["DATA9"]), "fwo": raw["FWO_1"].decode() if isinstance(raw["FWO_1"], bytes) else raw["FWO_1"],
        })
    except Exception as e:
        entry.update({"ok": False, "error": str(e)[:120]})
    out["files"][name] = entry
print(json.dumps(out, indent=1, sort_keys=True))
