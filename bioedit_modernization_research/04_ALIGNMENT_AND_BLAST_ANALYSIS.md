# 04 — Alignment and BLAST Analysis

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Evidence: `evidence/pairwise_results.json`, `evidence/engine_results.json`, `evidence/engine_raw/`, `evidence/gui_outputs/`. All sequences were synthetic.

## 1. What runs inside BioEdit and what is external

| Function | Where it runs | Identity |
|---|---|---|
| Pairwise alignment (two modes) | **Internal** | Unnamed affine-gap dynamic programming (help) |
| Multiple alignment | External `clustalw.exe` | CLUSTAL W 1.81 |
| Local search | External `btblastall.exe` / `btformatdb.exe` | NCBI BLAST 2.2.10 |
| Remote search | External `blastcl3.exe` or web URLs | Legacy NCBI services |
| Manual alignment | Internal | See report 03 |

## 2. Pairwise alignment

### 2.1 Behaviour

| Property | Value | Class |
|---|---|---|
| "Optimal GLOBAL alignment" | End gaps penalised | VERIFIED (help + scores) |
| "Allow ends to slide" | Leading and trailing gaps free | VERIFIED |
| Local (Smith–Waterman) mode | Not offered | VERIFIED (menus, help) |
| Protein scoring | Selected matrix (default BLOSUM62), gap open 8, extend 2 | VERIFIED (INI) |
| Nucleotide scoring | Match +2, mismatch −1, gap open 3, extend 1 | VERIFIED (INI) |
| Gap convention | A gap of length *k* costs `open + (k−1)·extend` | INFERRED: the reported score equals the optimum under this rule in 7 of the 9 runs below; the other 2 are defects |
| Output | New temporary document (`Temp\~out.tmp`) plus a text summary with score, identities, similarities, matrix | OBSERVED |

### 2.2 Validation against an independent implementation

Reference: `testdata/check_pairwise.py`, an affine-gap (Gotoh) implementation written for this audit, with a self-check that every traceback re-scores to its optimum.

| Pair | Mode | BioEdit reports | Score of the alignment it **shows** | True optimum | Result |
|---|---|---:|---:|---:|---|
| help example | global | 5 | **0** | 5 | ❌ |
| help example | slide | 13 | 13 | 13 | ✅ |
| protein, small indels | global | 169 | 169 | 169 | ✅ |
| nucleotide, small indels | global | 53 | 53 | 53 | ✅ |
| long end offsets | global | 1 | **−1** | 4 | ❌ |
| long end offsets | slide | 24 | 24 | 24 | ✅ |
| extra leading bases | global | 43 | **41** | 46 | ❌ |
| extra trailing bases | global | 46 | 46 | 46 | ✅ |
| internal deletion | global | 41 | 41 | 41 | ✅ |

Example (help case): shown `TETSEFLY / TESTSE-Q` (score 0); an optimal answer is `TE-TSEFLY / TESTSE--Q` (score 5).

**Finding (VERIFIED, high severity):** in 3 of 7 global cases the alignment on screen is not optimal. In two of them the *reported* score is also wrong: it matches neither the displayed alignment nor the true optimum ("long end offsets" 1 against 4; "extra leading bases" 43 against 46).

| Case | Reported = optimum? | Shown = optimum? |
|---|---|---|
| help | yes (5) | no |
| long end offsets | **no** | no |
| leading bases | **no** | no |

**Cause: UNKNOWN.** Two failures strand a single residue before a leading gap, which suggests a boundary-initialisation or traceback error; that is a hypothesis only. Initialisation errors of exactly this family are known to be common in Gotoh implementations ([Flouri et al. 2015, bioRxiv 031500](https://doi.org/10.1101/031500); read through a search summary, full text not retrieved).

The author's change log records pairwise problems and later fixes in the 7.0.x series. Those entries neither confirm nor refute the behaviour measured here in 7.2.5.

**RECOMMENDATION:** until the successor exists, do not rely on BioEdit's global pairwise output. Cross-check with an independently validated tool. In the successor, validate the engine against a reference implementation on randomised pairs, including leading and trailing gaps.

## 3. Multiple alignment with ClustalW

### 3.1 Integration

| Step | Behaviour (OBSERVED) |
|---|---|
| Input | Selected sequences written to a temp FASTA file, renamed `0000000000…` |
| Dialog defaults | Full multiple alignment ✓, NJ tree ✗, FAST ✗, **Bootstrap NJ ✓ (1000)** |
| Parameters passed | `/infile /outfile /output=PIR /align /bootstrap=1000` |
| Gap penalties, matrices | Not passed in the default run, so ClustalW's own built-in defaults apply; extra parameters can be typed in the dialog |
| Output | Opened as a new Untitled document; original names and input order restored; source file untouched |
| Temp files | Contain the user's sequences; **left in the install folder** (the dialog says so) |
| Translated alignments | `*` replaced by `X` |
| Anomaly | Bootstrap was requested but no bootstrap tree file (`.phb`) appeared |
| Fidelity | GUI result identical to the command-line run (8/8 rows, length 232) ✅ |

ClustalW is a progressive method: pairwise distances → guide tree → progressive profile alignment, with sequence weighting and position-specific gap penalties (Thompson et al. 1994; classic reference, not re-read for this audit). Errors made early are never revisited.

### 3.2 Measured quality

Simulated families with known true alignments: 8 sequences each; protein ancestor 200 aa, DNA 400 nt; substitution rate 0.08–0.55 and indel rate 0.02–0.08 per site per sequence (`make_testdata.py`). SP = fraction of true residue pairs recovered; TC = fraction of true columns recovered.

| Set | Substitution / indel rate | SP | TC | Time (s) |
|---|---|---:|---:|---:|
| protein close | 0.10 / 0.02 | 0.976 | 0.880 | 0.10 |
| protein medium | 0.35 / 0.05 | 0.574 | 0.160 | 0.10 |
| protein far | 0.55 / 0.08 | 0.291 | 0.025 | 0.09 |
| DNA close | 0.08 / 0.02 | 0.905 | 0.685 | 0.36 |
| DNA far | 0.30 / 0.06 | 0.425 | 0.030 | 0.28 |

All residues were preserved, reruns were byte-identical, and output order follows the guide tree.

**Limits of this table.** One random replicate per condition; uniform random substitutions with no protein exchangeability model; no structural reference; **no other aligner was run**, so these numbers say nothing about whether a newer tool would do better on these data. Low scores on very divergent random data are expected of any method and are **not** a defect.

### 3.3 Manual correction

Results are corrected with the editing tools in report 03. Limitations: no per-column confidence, no realignment of just a selected block found in the menus, no record of which columns were hand-edited, and an undo history that is lost on save.

## 4. BLAST

### 4.1 Engine tests (command line, bundled 2.2.10, random database of 20 × 1,000 nt)

| Query | Expected | Result |
|---|---|---|
| Exact 200 nt of subj03 | Hit at 201–400 | ✅ 100 %, E = 1e-113 |
| Same region type with 4 mismatches (subj07) | Hit at 101–300 | ✅ 98 %, E = 4e-104 |
| Reverse complement of subj11 501–650 | Minus-strand hit | ✅ coordinates 650→501, E = 6e-84 |
| Chance 11 nt matches | Weak | E = 0.72 |
| Rerun | Identical | ✅ |
| Protein query, 100 aa of p05 | Hit at 51–150 | ✅ E = 2e-67, **only** with a matrix file found |
| Same without a matrix path | — | ❌ "Unable to open BLOSUM62", no hits |
| `-e 1e-100` | — | **The true 150 nt reverse-strand hit disappears** |

Filtering was disabled (`-F F`) in these runs. E-values depend on database size; they are not comparable with searches against other databases.

### 4.2 GUI local BLAST (dialog inspected, **not run**)

| Setting observed at run time | Value |
|---|---|
| Program | blastn |
| **Expect value** | **1.0E-100** |
| Matrix | BLOSUM62 (9 offered) |
| Filter | Off |
| Gapped | On |
| Max hits / alignments | 500 / 250 |
| Command line limit | The dialog warns of 128 characters or fewer |

**Finding (high):** with an E-value default of 1e-100, a search silently returns nothing for short or moderately similar queries. §4.1 shows a perfect 150 nt hit being lost. Whether the value is a shipped default or was stored from earlier use on this machine is **UNKNOWN**; it was the value presented on first inspection.

The search was not run from the GUI because BioEdit would write `C:\Windows\ncbi.ini`, a system change outside the audit's rules.

### 4.3 Online BLAST and retrieval — is it still working?

**UNKNOWN by test** (no query was sent from BioEdit). Evidence points to failure or degradation (**INFERRED**):

- `blastcl3` is a legacy client; NCBI replaced it with BLAST+ `-remote`. The last legacy releases sit in a directory marked not supported ([NCBI FTP](https://ftp.ncbi.nlm.nih.gov/blast/executables/legacy.NOTSUPPORTED/)).
- Preset URLs and the efetch URL are plain `http`; NCBI moved to HTTPS-only in November 2016 ([notice](https://www.ncbi.nlm.nih.gov/home/develop/https-guidance/)).
- One preset is mislabelled: "blastx" runs `tblastn`.

### 4.4 Result handling

| Aspect | Current state | Gap |
|---|---|---|
| Query preparation | Selected sequence to temp file | No record of the exact query |
| Database choice | Folder of locally formatted databases (empty here) | No database version or date recorded |
| Display | Text report | No sortable hit table, no coverage view |
| Statistics | Whatever the engine prints | Not stored with parameters |
| Saving | Save the text | Not reproducible |

### 4.5 Modern options

| Option | Use | Note |
|---|---|---|
| BLAST+ 2.17.0 local ([download](https://ftp.ncbi.nlm.nih.gov/blast/executables/blast+/LATEST/), files dated 2025-07-01) | Default engine; Windows x64 installer | Reads BLAST databases v5; no `ncbi.ini` in `C:\Windows` needed |
| NCBI BLAST URL API | Occasional remote search, with consent | Limits: ≤ 1 request / 10 s, poll one request ID ≤ 1 / min, heavy users throttled; send `tool` and `email` ([rules](https://blast.ncbi.nlm.nih.gov/doc/blast-help/developerinfo.html)) |
| ClusteredNR | Faster, less redundant protein search; indexed version announced June 2026 (NCBI BLAST news) | |
| DIAMOND, MMseqs2 | Large-scale search | Not evaluated in this audit |

Sending a sequence to NCBI discloses it to a third party. The successor must ask before every new destination (**RECOMMENDATION**).

## 5. Recommended alignment and search design

```mermaid
flowchart LR
  S[Selection] --> P[Parameter form<br/>safe defaults, shown in full]
  P --> A{Adapter}
  A --> M[MAFFT]
  A --> U[MUSCLE 5]
  A --> C[Clustal Omega]
  A --> I[Internal pairwise<br/>global / local / semi-global]
  A --> B[BLAST+ local or remote]
  M & U & C & I --> R[Proposed alignment<br/>as a new revision]
  B --> H[Hit table + HSP view]
  R --> V{User review}
  V -->|accept| W[Working copy]
  V -->|reject| X[Discarded, still logged]
  R & H --> L[(Provenance: tool, version,<br/>command, database, inputs hash)]
```

## 6. Not tested

GUI local BLAST execution, internet BLAST, sequence retrieval, protein–protein ClustalW options beyond defaults, the remote ClustalW host, dot plot, alignment of very large families with ClustalW.
