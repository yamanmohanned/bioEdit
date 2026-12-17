"""Check recorded BioEdit transform outputs against IUPAC rules.

The values below were read from the saved sandbox file after each operation
(Ctrl+S overwrote the same file each time) and transcribed from the session log.
"""
from pathlib import Path

HERE = Path(__file__).resolve().parent
PAIRS = dict(zip("ACGTURYSWKMBDHVN", "TGCAAYRSWMKVHDBN"))


def complement(s, rna):
    out = []
    for c in s:
        if c.upper() in PAIRS:
            p = PAIRS[c.upper()]
            if rna and p == "T":
                p = "U"
            out.append(p if c.isupper() else p.lower())
        else:
            out.append(c)
    return "".join(out)


def read_fasta(path):
    out, name = {}, None
    for line in path.read_text().splitlines():
        if line.startswith(">"):
            name = line[1:]
            out[name] = ""
        elif name:
            out[name] += line
    return out


src = read_fasta(HERE / "transforms.fasta")
rna = {k: k.startswith("rna") for k in src}
revcomp = {"dna_iupac": "nbdhvkmwsryacgtNBDHVKMWSRYACGT", "dna_gapped": "TTAA.TC~GG-CAT",
           "rna_plain": "UCAGCGGCCCAUUACAAUGGCCAU"}
comp = {"dna_iupac": "TGCAYRSWMKVHDBNtgcayrswmkvhdbn", "dna_gapped": "TAC-GG~CT.AATT",
        "rna_plain": "UACCGGUAACAUUACCCGGCGACU"}
to_rna = {"dna_iupac": "UGCAYRSWMKVHDBNugcayrswmkvhdbn", "dna_gapped": "UAC-GG~CU.AAUU",
          "rna_plain": "UACCGGUAACAUUACCCGGCGACU"}
to_dna = {"dna_iupac": "TGCAYRSWMKVHDBNtgcayrswmkvhdbn", "dna_gapped": "TAC-GG~CT.AATT",
          "rna_plain": "TACCGGTAACATTACCCGGCGACT"}

checks = []
for k in src:
    checks.append(("reverse complement", k, revcomp[k] == complement(src[k][::-1], rna[k])))
    checks.append(("complement", k, comp[k] == complement(src[k], rna[k])))
    checks.append(("DNA->RNA after complement", k, to_rna[k] == comp[k].replace("T", "U").replace("t", "u")))
    checks.append(("RNA->DNA after that", k, to_dna[k] == to_rna[k].replace("U", "T").replace("u", "t")))
for op, name, ok in checks:
    print("PASS" if ok else "FAIL", op, name)
print(sum(ok for *_, ok in checks), "of", len(checks), "checks passed")
