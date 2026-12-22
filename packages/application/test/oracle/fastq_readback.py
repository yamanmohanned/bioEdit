"""Independent read-back of FASTQ files written by Sequence Studio (Milestone 3, B4).

Biopython reads a written file (plain or gzip) and a second file that was made another way (the source file itself, the output of
cutadapt, or the source with edits worked out by plain index arithmetic), and the two must hold the same reads. The bytes of the
written file are also checked on their own, without Biopython, because Biopython accepts some files a strict reader would not.

    python3 -I fastq_readback.py check <spec.json>      -> one JSON line {"ok": bool, "reads": n, "problems": [...]}
    python3 -I fastq_readback.py canon <in> <out>       -> writes any FASTQ (plain, gzip, wrapped) as plain four-line FASTQ
    python3 -I fastq_readback.py leave-emptied <source> <trimmed> <out>   -> the source with each read replaced by its trimmed form when there is one
    python3 -I fastq_readback.py stats <in> [phred33|phred64]   -> one JSON line with the numbers the viewer reports
    python3 -I fastq_readback.py tamper <in> <out> <how> -> a damaged copy of a plain FASTQ file (to prove that "check" can fail)

spec.json: {"written": path, "format": "fastq-sanger"|"fastq-illumina", "expect": {"kind": "file", "path": path}
            | {"kind": "keep", "path": source, "keep": {"<read index>": [base indices kept]}}}
"""
import gzip
import json
import sys

import Bio
from Bio import SeqIO
from Bio.SeqIO.QualityIO import FastqGeneralIterator


def raw_text(path):
    data = open(path, "rb").read()
    if data[:2] == b"\x1f\x8b":
        data = gzip.decompress(data)
    return data


def text_handle(path):
    import io
    return io.StringIO(raw_text(path).decode("latin-1"))


def structure(path, offset, problems):
    """The bytes of a written file, read without Biopython: LF only, four lines to a read, a bare '+', equal lengths, a final newline."""
    data = raw_text(path)
    if len(data) == 0:
        problems.append("the file is empty")
        return 0
    if b"\r" in data:
        problems.append("the file holds a carriage return")
    if not data.endswith(b"\n"):
        problems.append("the file does not end with a newline")
    lines = data.split(b"\n")
    if lines[-1] == b"":
        lines.pop()
    if len(lines) % 4 != 0:
        problems.append("the number of lines (%d) is not a multiple of 4" % len(lines))
    n = len(lines) // 4
    for i in range(n):
        t, s, p, q = lines[4 * i:4 * i + 4]
        if not t.startswith(b"@"):
            problems.append("read %d: the name line does not start with @" % i)
        if p != b"+":
            problems.append("read %d: the third line is not a bare +" % i)
        if len(s) != len(q):
            problems.append("read %d: %d bases and %d quality characters" % (i, len(s), len(q)))
        if len(s) == 0:
            problems.append("read %d: no bases" % i)
        if q and (min(q) < offset or max(q) > 126):
            problems.append("read %d: a quality character outside Phred+%d" % (i, offset))
        if len(problems) > 20:
            break
    return n


def compare(written, expected, problems):
    if len(written) != len(expected):
        problems.append("%d reads written, %d expected" % (len(written), len(expected)))
    for i, (a, b) in enumerate(zip(written, expected)):
        if a.id != b.id or a.description != b.description:
            problems.append("read %d: name %r, expected %r" % (i, a.description, b.description))
        elif str(a.seq) != str(b.seq):
            problems.append("read %d: sequence differs" % i)
        elif a.letter_annotations["phred_quality"] != b.letter_annotations["phred_quality"]:
            problems.append("read %d: quality differs" % i)
        if len(problems) > 20:
            break


def keep_records(path, fmt, keep):
    """The source reads, with the bases listed in `keep` for a read that has an entry (plain index arithmetic) and no change for the others."""
    from Bio.Seq import Seq
    from Bio.SeqRecord import SeqRecord
    out = []
    for i, r in enumerate(SeqIO.parse(text_handle(path), fmt)):
        k = keep.get(str(i))
        if k is not None:
            q = r.letter_annotations["phred_quality"]
            s = str(r.seq)
            r2 = SeqRecord(Seq("".join(s[j] for j in k)), id=r.id, name=r.name, description=r.description)
            r2.letter_annotations["phred_quality"] = [q[j] for j in k]
            r = r2
        out.append(r)
    return out


def check(spec):
    problems = []
    fmt = spec.get("format", "fastq-sanger")
    offset = 64 if fmt == "fastq-illumina" else 33
    written_path = spec["written"]
    raw = open(written_path, "rb").read()
    if spec.get("compressed") is True and raw[:3] != b"\x1f\x8b\x08":
        problems.append("the file is not gzip")
    if spec.get("compressed") is False and raw[:2] == b"\x1f\x8b":
        problems.append("the file is gzip but was written as plain text")
    n_struct = structure(written_path, offset, problems)
    written = list(SeqIO.parse(text_handle(written_path), fmt))
    if n_struct != len(written):
        problems.append("a strict count of reads (%d) differs from Biopython's (%d)" % (n_struct, len(written)))
    e = spec["expect"]
    efmt = e.get("format", fmt)
    if e["kind"] == "file":
        expected = list(SeqIO.parse(text_handle(e["path"]), efmt))
    elif e["kind"] == "keep":
        expected = keep_records(e["path"], efmt, e["keep"])
    else:
        raise SystemExit("unknown expectation")
    compare(written, expected, problems)
    return {"ok": not problems, "reads": len(written), "problems": problems[:20], "biopython": Bio.__version__}


def canon(src, dst):
    with open(dst, "w", encoding="latin-1", newline="\n") as out:
        for t, s, q in FastqGeneralIterator(text_handle(src)):
            out.write("@%s\n%s\n+\n%s\n" % (t, s, q))


def leave_emptied(src, cut, dst):
    """The source reads in order, each replaced by its trimmed form when the trimmed file (a subsequence of the source) holds it, and left as it was
    when the tool dropped it (a read that the trimming would empty or shorten below the minimum is not dropped from a case)."""
    cut_reads = FastqGeneralIterator(text_handle(cut))
    nxt = next(cut_reads, None)
    with open(dst, "w", encoding="latin-1", newline="\n") as out:
        for t, s, q in FastqGeneralIterator(text_handle(src)):
            if nxt is not None and nxt[0] == t:
                t, s, q = nxt
                nxt = next(cut_reads, None)
            out.write("@%s\n%s\n+\n%s\n" % (t, s, q))
    if nxt is not None:
        raise SystemExit("the trimmed file is not a subsequence of the source")


def stats(src, enc):
    offset = 64 if enc == "phred64" else 33
    fmt = "fastq-illumina" if enc == "phred64" else "fastq-sanger"
    hist = [0] * 94
    reads = bases = total = q20 = q30 = 0
    lo, hi = 10 ** 9, 0
    for r in SeqIO.parse(text_handle(src), fmt):
        reads += 1
        L = len(r)
        bases += L
        lo, hi = min(lo, L), max(hi, L)
        for v in r.letter_annotations["phred_quality"]:
            hist[v] += 1
            total += v
            if v >= 20:
                q20 += 1
            if v >= 30:
                q30 += 1
    return {"reads": reads, "bases": bases, "minLength": lo, "maxLength": hi, "histogram": hist,
            "meanQuality": total / bases, "q20": q20 / bases, "q30": q30 / bases}


def tamper(src, dst, how):
    data = open(src, "rb").read()
    lines = data.split(b"\n")
    if how == "quality":      # one quality character of the middle read changed by one step
        i = (len(lines) // 8) * 4 + 3
        q = bytearray(lines[i])
        q[len(q) // 2] = q[len(q) // 2] + 1 if q[len(q) // 2] < 120 else q[len(q) // 2] - 1
        lines[i] = bytes(q)
    elif how == "base":       # one base changed
        i = (len(lines) // 8) * 4 + 1
        s = bytearray(lines[i])
        s[0] = ord("A") if s[0] != ord("A") else ord("C")
        lines[i] = bytes(s)
    elif how == "name":       # the comment of one name dropped
        i = (len(lines) // 8) * 4
        lines[i] = lines[i].split(b" ")[0] + b" x"
    elif how == "drop":       # the last read missing
        lines = lines[:-5] + [b""]
    elif how == "swap":       # two reads swapped
        a, b = 0, 4
        lines[a:a + 4], lines[b:b + 4] = lines[b:b + 4], lines[a:a + 4]
    elif how == "crlf":
        data = b"\r\n".join(lines)
        open(dst, "wb").write(data)
        return
    elif how == "nofinalnewline":
        data = b"\n".join(lines).rstrip(b"\n")
        open(dst, "wb").write(data)
        return
    elif how == "repeat":     # the name repeated after the +
        lines[2] = b"+" + lines[0][1:]
    else:
        raise SystemExit("unknown tampering")
    open(dst, "wb").write(b"\n".join(lines))


if __name__ == "__main__":
    mode = sys.argv[1]
    if mode == "check":
        print(json.dumps(check(json.load(open(sys.argv[2])))))
    elif mode == "canon":
        canon(sys.argv[2], sys.argv[3])
    elif mode == "leave-emptied":
        leave_emptied(sys.argv[2], sys.argv[3], sys.argv[4])
    elif mode == "stats":
        print(json.dumps(stats(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else "phred33")))
    elif mode == "tamper":
        tamper(sys.argv[2], sys.argv[3], sys.argv[4])
    else:
        raise SystemExit("unknown mode")
