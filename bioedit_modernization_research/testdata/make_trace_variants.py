"""Variants of the synthetic traces, used to separate viewer faults from test-file quirks.

trace_synth_v2.scf  : same signal as trace_synth.scf in the SCF 2.00 layout
trace_synth_sn.ab1  : same as trace_synth.ab1 but with S/N% = 1000 instead of 100
"""
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent


def read_scf3(path):
    d = path.read_bytes()
    n, so, nb, _, _, bo, csize, co = struct.unpack(">8I", d[4:36])
    chans = []
    for c in range(4):
        v = list(struct.unpack_from(">%dH" % n, d, so + c * n * 2))
        for _ in range(2):  # undo delta-delta
            prev = 0
            for i in range(n):
                prev = (v[i] + prev) & 0xFFFF
                v[i] = prev
        chans.append(v)
    peaks = struct.unpack_from(">%dI" % nb, d, bo)
    probs = [d[bo + 4 * nb + k * nb: bo + 4 * nb + (k + 1) * nb] for k in range(4)]
    bases = d[bo + 8 * nb: bo + 9 * nb]
    return chans, peaks, probs, bases, d[co:co + csize]


def write_scf2(path, chans, peaks, probs, bases, comments):
    n, nb = len(chans[0]), len(bases)
    samples = b"".join(struct.pack(">4H", *(chans[c][i] for c in range(4))) for i in range(n))
    recs = b"".join(struct.pack(">I4Bc3x", peaks[i], *(probs[c][i] for c in range(4)),
                                bases[i:i + 1]) for i in range(nb))
    so, bo = 128, 128 + len(samples)
    co = bo + len(recs)
    hdr = struct.pack(">4s8I4s4I", b".scf", n, so, nb, 0, 0, bo, len(comments), co,
                      b"2.00", 2, 4, 0, co + len(comments)).ljust(128, b"\0")
    path.write_bytes(hdr + samples + recs + comments)


chans, peaks, probs, bases, comments = read_scf3(HERE / "trace_synth.scf")
write_scf2(HERE / "trace_synth_v2.scf", chans, peaks, probs, bases, comments)

ab1 = (HERE / "trace_synth.ab1").read_bytes()
old, new = struct.pack(">4h", 100, 100, 100, 100), struct.pack(">4h", 1000, 1000, 1000, 1000)
assert ab1.count(old) == 1
(HERE / "trace_synth_sn.ab1").write_bytes(ab1.replace(old, new))
print("SCF3 decode check: max signal per channel", [max(c) for c in chans], "bases", bases.decode())
