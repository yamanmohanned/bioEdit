"""Independent affine-gap pairwise alignment (Gotoh) to validate BioEdit pairwise output.

Usage:
  python check_pairwise.py                     # optimal scores for every test pair
  python check_pairwise.py --score A B kind mode
      kind = prot | nuc, mode = global | slide ; A and B are gapped strings

Two common gap conventions are evaluated because BioEdit's is not documented:
  open_first : a gap of length k costs  open + (k-1)*extend
  open_plus  : a gap of length k costs  open + k*extend
mode "global" penalises end gaps; mode "slide" leaves leading/trailing gaps free.
Scoring parameters are the ones stored in BioEdit.ini [Pairwise alignment].
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
NEG = float("-inf")
PARAMS = {"prot": (8, 2), "nuc": (3, 1)}
CONVENTIONS = ("open_first", "open_plus")


def blosum62():
    rows = [l.split() for l in (ROOT / "sandbox" / "BioEdit" / "tables" / "BLOSUM62")
            .read_text().splitlines() if l.strip() and not l.startswith("#")]
    cols = rows[0]
    return {(r[0], c): int(v) for r in rows[1:] for c, v in zip(cols, r[1:])}


BL = blosum62()


def sub(a, b, kind):
    if kind == "prot":
        return BL[(a, b)]
    return 2 if a == b else -1


def gap_costs(kind, conv):
    opening, ext = PARAMS[kind]
    return (opening if conv == "open_first" else opening + ext), ext


def optimal(a, b, kind, conv, mode, limit=8):
    first, ext = gap_costs(kind, conv)
    n, m = len(a), len(b)
    free = mode == "slide"
    M = [[NEG] * (m + 1) for _ in range(n + 1)]
    X = [[NEG] * (m + 1) for _ in range(n + 1)]  # gap in b (consumes a)
    Y = [[NEG] * (m + 1) for _ in range(n + 1)]  # gap in a (consumes b)
    M[0][0] = 0
    for i in range(1, n + 1):
        X[i][0] = 0 if free else -(first + (i - 1) * ext)
    for j in range(1, m + 1):
        Y[0][j] = 0 if free else -(first + (j - 1) * ext)
    for i in range(1, n + 1):
        for j in range(1, m + 1):
            M[i][j] = max(M[i - 1][j - 1], X[i - 1][j - 1], Y[i - 1][j - 1]) + sub(a[i - 1], b[j - 1], kind)
            fx = 0 if (free and j == m) else first
            ex = 0 if (free and j == m) else ext
            X[i][j] = max(M[i - 1][j] - fx, Y[i - 1][j] - fx, X[i - 1][j] - ex)
            fy = 0 if (free and i == n) else first
            ey = 0 if (free and i == n) else ext
            Y[i][j] = max(M[i][j - 1] - fy, X[i][j - 1] - fy, Y[i][j - 1] - ey)
    best = max(M[n][m], X[n][m], Y[n][m])
    # enumerate co-optimal alignments by re-scoring candidate tracebacks
    found = set()

    def back(i, j, state, sa, sb):
        if len(found) >= limit:
            return
        if i == 0 and j == 0:
            found.add((sa, sb))
            return
        if state == "M":
            s = sub(a[i - 1], b[j - 1], kind)
            for prev, T in (("M", M), ("X", X), ("Y", Y)):
                if T[i - 1][j - 1] + s == M[i][j]:
                    back(i - 1, j - 1, prev, a[i - 1] + sa, b[j - 1] + sb)
        elif state == "X":
            if j == 0:
                back(0, 0, "M", a[:i] + sa, "-" * i + sb)
                return
            zero = free and j == m
            for prev, T, c in (("M", M, first), ("Y", Y, first), ("X", X, ext)):
                if T[i - 1][j] - (0 if zero else c) == X[i][j]:
                    back(i - 1, j, prev, a[i - 1] + sa, "-" + sb)
        else:
            if i == 0:
                back(0, 0, "M", "-" * j + sa, b[:j] + sb)
                return
            zero = free and i == n
            for prev, T, c in (("M", M, first), ("X", X, first), ("Y", Y, ext)):
                if T[i][j - 1] - (0 if zero else c) == Y[i][j]:
                    back(i, j - 1, prev, "-" + sa, b[j - 1] + sb)

    for state, T in (("M", M), ("X", X), ("Y", Y)):
        if T[n][m] == best:
            back(n, m, state, "", "")
    return best, sorted(found)


def score_alignment(sa, sb, kind, conv, mode):
    """Score a given gapped alignment (what the user actually sees)."""
    first, ext = gap_costs(kind, conv)
    width = max(len(sa), len(sb))
    sa, sb = sa.ljust(width, "-"), sb.ljust(width, "-")
    cols = [(x, y) for x, y in zip(sa, sb) if not (x == "-" and y == "-")]
    inner = [k for k, (x, y) in enumerate(cols) if x != "-" and y != "-"]
    total, prev = 0, None
    for k, (x, y) in enumerate(cols):
        cur = "a" if x == "-" else "b" if y == "-" else None
        if cur is None:
            total += sub(x, y, kind)
        else:
            end = not inner or k < inner[0] or k > inner[-1]
            if not (mode == "slide" and end):
                total -= ext if prev == cur else first
        prev = cur
    return total


def stats(sa, sb, kind):
    pairs = list(zip(sa, sb))
    ident = sum(x == y and x != "-" for x, y in pairs)
    positive = sum(x != "-" and y != "-" and sub(x, y, kind) > 0 for x, y in pairs)
    return round(ident / len(pairs), 7), round(positive / len(pairs), 7)


def read_fasta(path):
    out = {}
    name = None
    for line in Path(path).read_text().splitlines():
        if line.startswith(">"):
            name = line[1:].strip()
            out[name] = ""
        elif name:
            out[name] += line.strip()
    return out


def main():
    if "--score" in sys.argv:
        sa, sb, kind, mode = sys.argv[2:6]
        for conv in CONVENTIONS:
            print(conv, "score of shown alignment =", score_alignment(sa, sb, kind, conv, mode))
        print("identity, positive fraction =", stats(sa, sb, kind))
        a, b = sa.replace("-", ""), sb.replace("-", "")
        best, alns = optimal(a, b, kind, "open_first", mode)
        print("optimum (open_first) =", best)
        for x, y in alns[:2]:
            print("    " + x)
            print("    " + y)
        return
    seqs = read_fasta(HERE / "pairwise.fasta")
    for pair, kind in (("help", "prot"), ("prot", "prot"), ("nuc", "nuc"), ("slide", "nuc")):
        a, b = seqs[pair + "_a"], seqs[pair + "_b"]
        for mode in ("global", "slide"):
            for conv in CONVENTIONS:
                best, alns = optimal(a, b, kind, conv, mode)
                # self-check: every traceback must re-score to the DP optimum
                assert all(score_alignment(x, y, kind, conv, mode) == best for x, y in alns), (pair, mode, conv)
                print(pair, mode, conv, "optimum =", best, "co-optimal shown:", len(alns))
                for x, y in alns[:3]:
                    print("    " + x)
                    print("    " + y)


if __name__ == "__main__":
    main()
