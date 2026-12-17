"""Independent restriction-site calculation to validate a BioEdit restriction report.

Usage: python check_restriction.py <bioedit_report.txt> <input.fasta> [--circular]
Reads the GCG-format enzyme table shipped with BioEdit (sandbox copy) so that both
sides use the same enzyme definitions; the matching and cut arithmetic are our own.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TABLE = ROOT / "sandbox" / "BioEdit" / "tables" / "enzyme.tab"
IUPAC = dict(A="A", C="C", G="G", T="T", R="AG", Y="CT", S="CG", W="AT", K="GT",
             M="AC", B="CGT", D="AGT", H="ACT", V="ACG", N="ACGT")
COMP = str.maketrans("ACGTRYSWKMBDHVN", "TGCAYRSWMKVHDBN")


def load_enzymes():
    out = []
    started = False
    for line in TABLE.read_text(encoding="latin-1").splitlines():
        if line.startswith(".."):
            started = True
            continue
        if not started:
            continue
        m = re.match(r"^(;?)(\S+)\s+(-?\d+)\s+([A-Za-z'_]+)\s+(-?\d+|\?)\s*!", line)
        if not m:
            continue
        hidden, name, offset, pattern, overhang = m.groups()
        seq = re.sub(r"['_]", "", pattern).upper()
        if overhang == "?" or "'" not in pattern:
            continue
        out.append(dict(name=name, pattern=pattern, seq=seq, offset=int(offset),
                        overhang=int(overhang), isoschizomer=bool(hidden),
                        specified=len(seq.replace("N", ""))))
    return out


def sites(seq, e, circular):
    pat = e["seq"]
    length, total = len(pat), len(seq)
    text = seq + (seq[:length - 1] if circular else "")
    found = set()
    for strand, p in (("+", pat), ("-", pat.translate(COMP)[::-1])):
        # strip flanking N so that partial flanks do not hide linear-end sites
        rx = re.compile("(?=" + "".join("[%s]" % IUPAC[c] for c in p) + ")")
        for m in rx.finditer(text):
            s = m.start()
            if s >= total:
                continue
            cut = e["offset"] if strand == "+" else length - (e["offset"] + e["overhang"])
            pos = s + cut + 1
            if circular:
                pos = (pos - 1) % total + 1
            elif not 1 <= pos <= total:
                continue
            found.add(pos)
    return sorted(found)


def parse_report(path):
    lines = Path(path).read_text(encoding="latin-1").splitlines()
    i = next(k for k, l in enumerate(lines) if l.startswith("Restriction table"))
    result, current = {}, None
    k = i + 1
    while k < len(lines) and not lines[k].startswith("___"):
        k += 1
    for line in lines[k + 1:]:
        if line.startswith("Enzymes that") or line.startswith("Position  "):
            break
        m = re.match(r"^(\S+)\s+([A-Za-z'_]+)\s+(\d+)\s+(.*)$", line)
        if m:
            current = (m.group(1), m.group(2))
            result[current] = {"freq": int(m.group(3)),
                               "pos": [int(x) for x in re.findall(r"\d+", m.group(4))]}
        elif current and line.startswith(" ") and re.match(r"^[\s\d,]+$", line):
            result[current]["pos"] += [int(x) for x in re.findall(r"\d+", line)]
    return result


def main():
    report, fasta = sys.argv[1], sys.argv[2]
    circular = "--circular" in sys.argv
    seq = "".join(l.strip() for l in Path(fasta).read_text().splitlines()
                  if not l.startswith(">")).upper()
    enzymes = load_enzymes()
    by_key = {(e["name"], e["pattern"]): e for e in enzymes}
    bio = parse_report(report)
    agree, disagree = [], []
    for key, val in bio.items():
        e = by_key.get(key)
        if e is None:
            disagree.append({"enzyme": key[0], "issue": "not found in table"})
            continue
        ref = sites(seq, e, circular)
        got = sorted(val["pos"])
        (agree if got == ref and val["freq"] == len(ref) else disagree).append(
            key[0] if got == ref else {"enzyme": key[0], "pattern": key[1],
                                       "bioedit": got, "reference": ref})
    listed = {k for k in bio}
    missing = [{"enzyme": e["name"], "pattern": e["pattern"], "reference": sites(seq, e, circular)}
               for e in enzymes
               if not e["isoschizomer"] and e["specified"] >= 6
               and (e["name"], e["pattern"]) not in listed and sites(seq, e, circular)]
    short = sorted({k[0] for k in bio if k in by_key and by_key[k]["specified"] < 6})
    print(json.dumps({"circular": circular, "length": len(seq), "reported": len(bio),
                      "agree": len(agree), "disagree": disagree,
                      "missing_ge6bp_enzymes": missing,
                      "listed_although_fewer_than_6_specified_bases": short}, indent=1))


if __name__ == "__main__":
    main()
