"""Command-line tests of the engines bundled with BioEdit (run from SANDBOX COPIES).

Never points at the original installation. Results -> ../evidence/engine_results.json
and raw tool outputs -> ../evidence/engine_raw/.
"""
import json
import math
import os
import shutil
import subprocess
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APPS = ROOT / "sandbox" / "BioEdit" / "apps"
TABLES = ROOT / "sandbox" / "BioEdit" / "tables"
WORK = ROOT / "sandbox" / "work" / "engines"
RAW = HERE.parent / "evidence" / "engine_raw"
shutil.rmtree(WORK, ignore_errors=True)
WORK.mkdir(parents=True)
RAW.mkdir(parents=True, exist_ok=True)
truth = json.loads((HERE / "truth.json").read_text())
results = {}


def run(args, stdin=None, cwd=WORK, timeout=600):
    t0 = time.perf_counter()
    p = subprocess.run(args, cwd=cwd, input=stdin, capture_output=True, timeout=timeout)
    return (p.returncode, p.stdout.decode("latin-1"), p.stderr.decode("latin-1"),
            round(time.perf_counter() - t0, 3))


def read_fasta(path):
    recs = []
    for line in Path(path).read_text(encoding="latin-1").splitlines():
        if line.startswith(">"):
            recs.append([line[1:], ""])
        elif recs:
            recs[-1][1] += line.strip()
    return recs


def read_aln(path):
    seqs = {}
    for line in Path(path).read_text(encoding="latin-1").splitlines()[1:]:
        if not line or line[0] in " \t":
            continue
        parts = line.split()
        if len(parts) >= 2:
            seqs[parts[0]] = seqs.get(parts[0], "") + parts[1]
    return seqs


def columns(aln, names):
    counters = {n: 0 for n in names}
    cols = []
    for i in range(len(aln[names[0]])):
        col = []
        for n in names:
            if aln[n][i] not in "-.~":
                col.append((n, counters[n]))
                counters[n] += 1
        cols.append(col)
    return cols


def sp_tc(ref, test):
    names = sorted(ref)
    pairs = lambda cols: {(a, b) for c in cols for k, a in enumerate(c) for b in c[k + 1:]}
    rc, tc = columns(ref, names), columns(test, names)
    rp, tp = pairs(rc), pairs(tc)
    rcols = [tuple(c) for c in rc if len(c) > 1]
    tset = {tuple(c) for c in tc}
    return (round(len(rp & tp) / len(rp), 4),
            round(sum(c in tset for c in rcols) / len(rcols), 4))


# ---------------- ClustalW ----------------
msa = {}
for name in ("msa_prot_close", "msa_prot_mid", "msa_prot_far",
             "msa_dna_close", "msa_dna_far"):
    shutil.copy(HERE / (name + ".fasta"), WORK / (name + ".fasta"))
    rc, out, err, sec = run([str(APPS / "clustalw.exe"), "/infile=%s.fasta" % name,
                             "/align", "/outfile=%s.aln" % name], stdin=b"\n")
    (RAW / (name + ".clustalw.log")).write_text(out + err, encoding="utf-8")
    aln_path = WORK / (name + ".aln")
    if not aln_path.exists():
        msa[name] = {"rc": rc, "error": out[-500:]}
        continue
    shutil.copy(aln_path, RAW / aln_path.name)
    test = read_aln(aln_path)
    ref = {t: s for t, s in read_fasta(HERE / (name + ".truth.fasta"))}
    inp = {t: s for t, s in read_fasta(HERE / (name + ".fasta"))}
    intact = all(test.get(n, "").replace("-", "") == inp[n] for n in inp)
    sp, tcs = sp_tc(ref, test)
    first = aln_path.read_bytes()
    run([str(APPS / "clustalw.exe"), "/infile=%s.fasta" % name, "/align",
         "/outfile=%s.rep.aln" % name], stdin=b"\n")
    msa[name] = {"rc": rc, "seconds": sec, "SP": sp, "TC": tcs,
                 "residues_preserved": intact,
                 "deterministic_rerun": (WORK / (name + ".rep.aln")).read_bytes() == first,
                 "output_order": list(test)}
results["clustalw"] = msa

# ---------------- BLAST ----------------
blast = {}
for f in ("blast_db.fasta", "blast_query.fasta", "blast_prot_db.fasta", "blast_prot_query.fasta"):
    shutil.copy(HERE / f, WORK / f)
(WORK / "ncbi.ini").write_text("[NCBI]\nDATA=%s\\\n" % TABLES)
for db, isprot in (("blast_db.fasta", "F"), ("blast_prot_db.fasta", "T")):
    rc, out, err, sec = run([str(APPS / "btformatdb.exe"), "-i", db, "-p", isprot, "-o", "T"])
    blast["formatdb_" + db] = {"rc": rc, "stderr": err[:300], "seconds": sec}
rc, out, err, sec = run([str(APPS / "btblastall.exe"), "-p", "blastn", "-d", "blast_db.fasta",
                         "-i", "blast_query.fasta", "-F", "F", "-m", "8"])
blast["blastn"] = {"rc": rc, "tabular": out.strip().splitlines(), "stderr": err[:300], "seconds": sec}
rc, out2, err, sec = run([str(APPS / "btblastall.exe"), "-p", "blastn", "-d", "blast_db.fasta",
                          "-i", "blast_query.fasta", "-F", "F", "-m", "8"])
blast["blastn"]["deterministic_rerun"] = out2 == out
PCMD = [str(APPS / "btblastall.exe"), "-p", "blastp", "-d", "blast_prot_db.fasta",
        "-i", "blast_prot_query.fasta", "-F", "F", "-m", "8"]
rc, out, err, sec = run(PCMD)
blast["blastp_without_matrix_path"] = {"rc": rc, "tabular": out.strip().splitlines(),
                                       "stderr": err[:600], "seconds": sec}
(WORK / "data").mkdir()
shutil.copy(TABLES / "BLOSUM62", WORK / "data" / "BLOSUM62")
rc, out, err, sec = run(PCMD)
blast["blastp_with_local_matrix"] = {"rc": rc, "tabular": out.strip().splitlines(),
                                     "stderr": err[:600], "seconds": sec}
rc, out, err, sec = run([str(APPS / "btblastall.exe"), "-p", "blastn", "-d", "blast_db.fasta",
                         "-i", "blast_query.fasta", "-F", "F", "-e", "1.0E-100", "-m", "8"])
blast["blastn_e1e-100"] = {"hits": out.strip().splitlines()}
results["blast"] = blast

# ---------------- CAP ----------------
shutil.copy(HERE / "cap_reads.fasta", WORK / "cap_reads.fasta")
# Documented form: cap infile outfile MIN_OVERLAP PERCENT_MATCH (BioEdit defaults 20 / 85)
rc, out, err, sec = run([str(APPS / "cap.EXE"), "cap_reads.fasta", "cap_out.fasta", "20", "85"],
                        stdin=bytes([13, 10]))
(RAW / "cap_output.txt").write_text(out + err, encoding="utf-8")
contigs = [(t, s.upper().replace("-", "")) for t, s in read_fasta(WORK / "cap_out.fasta")]
shutil.copy(WORK / "cap_out.fasta", RAW / "cap_out.fasta")
results["cap"] = {"rc": rc, "seconds": sec,
                  "records": [(t, len(s)) for t, s in contigs],
                  "a_contig_equals_source_genome": any(s == truth["cap_genome"] for _, s in contigs)}

# ---------------- PHYLIP DNADIST + NEIGHBOR ----------------
shutil.copy(HERE / "dist.phy", WORK / "infile")
rc, out, err, sec = run([str(APPS / "dnadist.exe")], stdin=b"Y\r\n")
dist_text = (WORK / "outfile").read_text() if (WORK / "outfile").exists() else out
(RAW / "dnadist_outfile.txt").write_text(dist_text, encoding="utf-8")


def k2p(p, q):
    return -0.5 * math.log((1 - 2 * p - q) * math.sqrt(1 - 2 * q))


shutil.copy(HERE / "dist.phy", WORK / "infile")
(WORK / "outfile").rename(WORK / "outfile.f84")
run([str(APPS / "dnadist.exe")], stdin="D,D,Y,".replace(",", chr(13) + chr(10)).encode())
jc_text = (WORK / "outfile").read_text()
(WORK / "outfile").unlink()
(WORK / "outfile.f84").rename(WORK / "outfile")
jc = lambda p: -0.75 * math.log(1 - 4 * p / 3)
lines = (HERE / "dist.phy").read_text().split()[2:]
phy = dict(zip(lines[0::2], lines[1::2]))
observed = {"%s-%s" % (x, y): sum(i != j for i, j in zip(phy[x], phy[y])) / len(phy[x])
            for x, y in (("ref", "ts10"), ("ref", "tv20"), ("ts10", "tv20"))}
results["dnadist_jukes_cantor"] = {"outfile": jc_text, "observed_p": observed,
                                   "independent_JC69": {k: round(jc(v), 4) for k, v in observed.items()}}
results["dnadist"] = {
    "rc": rc, "seconds": sec, "outfile": dist_text, "menu": out[:1500],
    "independent_classic_K2P": {"ref-ts10": round(k2p(0.1, 0), 5), "ref-tv20": round(k2p(0, 0.2), 5)},
}
if (WORK / "outfile").exists():
    shutil.move(WORK / "outfile", WORK / "infile")
    rc, out, err, sec = run([str(APPS / "NEIGHBOR.EXE")], stdin=b"Y\r\n")
    results["neighbor"] = {"rc": rc, "tree": (WORK / "outtree").read_text()
                           if (WORK / "outtree").exists() else out[-400:]}

# ---------------- legacy / 16-bit ----------------
for exe in ("readseq.exe", "DOS4GW.EXE"):
    try:
        run([str(APPS / exe)], stdin=b"\n", timeout=15)
        results[exe] = "launched"
    except OSError as e:
        results[exe] = "CANNOT LAUNCH: %s" % e

(HERE.parent / "evidence" / "engine_results.json").write_text(json.dumps(results, indent=1))
print(json.dumps(results, indent=1))
