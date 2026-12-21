"""Writes fastq_edit_oracle.json: random reads and random lists of edits, applied with Biopython's SeqRecord slicing and
addition (which keep per-base quality aligned), with -1 standing for an unknown quality; and, where no unknown quality is left,
the FASTQ text Biopython writes. Usage: python3 -I fastq_edit_oracle.py <out.json>   (needs biopython)"""
import io, json, random, sys
from Bio import SeqIO
from Bio.Seq import Seq
from Bio.SeqRecord import SeqRecord

rnd = random.Random(20261223)
BASES = "ACGTN"


def rec(seq, q):
    return SeqRecord(Seq(seq), id="r", description="", letter_annotations={"phred_quality": list(q)})


cases = []
for k in range(400):
    n = rnd.randint(3, 60)
    seq = "".join(rnd.choice(BASES) for _ in range(n))
    qual = [rnd.randint(0, 41) for _ in range(n)]
    r = rec(seq, qual)
    srcs = list(range(n))            # original position of each cell, None for an inserted base
    measured = {}                    # source -> (base, quality) of a substituted cell
    ops = []
    for _ in range(rnd.randint(1, 9)):
        L = len(r)
        kind = rnd.choice(["substitute", "substitute", "insert", "delete", "trim5", "trim3"])
        if kind == "substitute":
            at = rnd.randrange(L)
            cur = str(r.seq[at])
            s = srcs[at]
            # sometimes put the measured base back
            if s is not None and s in measured and rnd.random() < 0.5:
                base = measured[s][0]
            else:
                base = rnd.choice([b for b in BASES if b != cur.upper()])
            if base.upper() == cur.upper():
                continue
            op = {"kind": "substitute", "at": at, "base": base}
            if s is not None and s in measured and base.upper() == measured[s][0].upper():
                b, q = measured.pop(s)
                new = rec(b, [q])
            else:
                if s is not None and s not in measured:
                    measured[s] = (cur, r.letter_annotations["phred_quality"][at])
                new = rec(base, [-1])
            r = r[:at] + new + r[at + 1:]
        elif kind == "insert":
            at = rnd.randint(0, L)
            bases = "".join(rnd.choice(BASES) for _ in range(rnd.randint(1, 4)))
            op = {"kind": "insert", "at": at, "bases": bases}
            r = r[:at] + rec(bases, [-1] * len(bases)) + r[at:]
            srcs[at:at] = [None] * len(bases)
        elif kind == "delete":
            if L < 2:
                continue
            count = rnd.randint(1, min(4, L - 1)); at = rnd.randint(0, L - count)
            op = {"kind": "delete", "at": at, "count": count}
            r = r[:at] + r[at + count:]
            del srcs[at:at + count]
        elif kind == "trim5":
            if L < 2:
                continue
            count = rnd.randint(1, min(5, L - 1))
            op = {"kind": "trim5", "count": count}
            r = r[count:]
            del srcs[:count]
        else:
            if L < 2:
                continue
            count = rnd.randint(1, min(5, L - 1))
            op = {"kind": "trim3", "count": count}
            r = r[:L - count]
            del srcs[L - count:]
        ops.append(op)
    final_q = r.letter_annotations["phred_quality"]
    entry = {"sequence": seq, "quality": qual, "ops": ops, "final": str(r.seq), "finalQuality": final_q, "sources": srcs}
    if all(v >= 0 for v in final_q):
        buf = io.StringIO()
        SeqIO.write([r], buf, "fastq")
        entry["fastq"] = buf.getvalue()
    cases.append(entry)
json.dump({"biopython": __import__("Bio").__version__, "cases": cases}, open(sys.argv[1], "w"))
