# 08 — Scientific Validation Report

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Test IDs refer to report 07.

## 1. What "validated" means here

A result is called valid only where an **independent** calculation or known truth was available. Nothing BioEdit produced was used as its own reference. All data are synthetic, so these checks establish **computational correctness on controlled inputs**, not biological performance.

```mermaid
flowchart LR
  G[Generator with known truth] --> I[Input files]
  I --> B[BioEdit or bundled engine]
  I --> R[Independent oracle]
  B --> C{Compare}
  R --> C
  G --> C
  C --> V[VERIFIED / FAIL / INCONCLUSIVE]
```

## 2. Verdict by area

| Area | Verdict | Basis |
|---|---|---|
| Sequence transforms | **Correct** on tested inputs | IUPAC rules, invariants |
| Standard-code translation | **Correct**; degenerate codons handled conservatively | NCBI table 1 |
| Restriction cut arithmetic | **Correct** on 36 rows | Independent matcher, same enzyme definitions |
| Restriction enzyme data | **Not validated**; dated 2002 | File header |
| Pairwise, ends slide | Correct (2/2) | Gotoh oracle |
| Pairwise, global | **Incorrect** in 3/7 | Gotoh oracle |
| Identity matrix, consensus | Correct on one small case | Hand calculation |
| ClustalW integration | Faithful pass-through | Command line comparison |
| ClustalW accuracy | Measured on random simulation only | Simulated truth |
| BLAST engine | Correct hits on planted queries | Known positions |
| BLAST integration and defaults | **Concern** (E-value, setup) | Observation |
| CAP, DNADist | Correct on trivial cases | Source sequence; JC69 formula |
| Annotation coordinates after editing | **Incorrect** | Coordinate arithmetic |
| Chromatograms | **Not validated** | No real data |
| Protein profiles, RNA statistics, primer/Tm | **Not validated** | Not tested |

## 3. Transformation invariants

| Invariant | Result |
|---|---|
| `rc(rc(x)) = x`, byte for byte | ✅ |
| Complement maps each IUPAC code to its complement set | ✅ |
| Case and gap symbols preserved | ✅ |
| RNA input stays RNA under complement | ✅ |
| `RNA→DNA(DNA→RNA(x)) = x` for DNA without U | ✅ |
| Translation of each of 64 codons equals table 1 | ✅ |

## 4. Alignment

### 4.1 Pairwise

Oracle: Gotoh with the BioEdit INI parameters, both common gap conventions; every oracle traceback re-scores to its own optimum. See report 04 §2.2 for the full table.

| Measure | Value |
|---|---|
| Runs | 9 |
| Displayed alignment optimal | 6 |
| Reported score equals optimum | 7 |
| Global mode failures | 3 of 7 |

A different but equally scoring alignment would have counted as a pass; the three failures are strictly lower-scoring.

### 4.2 Multiple sequence alignment

Definitions: **SP** = share of residue pairs aligned in the true alignment that the test also aligns; **TC** = share of true columns reproduced exactly.

| Condition from the brief | Covered by | Result |
|---|---|---|
| Similar sequences | prot close, DNA close | SP 0.98 / 0.91 |
| Divergent sequences | prot far, DNA far | SP 0.29 / 0.42 |
| Different lengths, gaps | All sets (simulated indels) | Residues preserved |
| Conserved regions | **Not isolated** | UNKNOWN |
| Ambiguous residues | **Not tested in MSA** | UNKNOWN |
| Large datasets | **Not tested for alignment** | UNKNOWN |
| Manual correction | Slide, gap lock/unlock/degap (report 03) | Residues preserved under slide and degap |

Differences between algorithms are expected and are not errors. These numbers are a **baseline for later comparison**, not a ranking: no other aligner was run.

## 5. BLAST

| Aspect | Finding |
|---|---|
| Query processing | Forward and reverse-strand queries found with correct coordinates |
| Database compatibility | Databases built by the bundled `btformatdb` work; BLAST+ v5 databases are **not** expected to work with 2.2.10 (INFERRED, not tested) |
| Retrieval | Hit IDs correct |
| E-value | Ordering sensible; value depends on database size; 1e-100 default removes real hits |
| Identity, length | 100 % / 200; 98 % / 200 with 4 substitutions (196/200) ✅ |
| Reproducibility | Identical output on rerun (single machine, single thread) |
| Version | Engine 2.2.10 (2005); database = audit's random sequences |
| Engine versus integration | Engine behaved correctly; the risks are in defaults, `ncbi.ini` handling, matrix path and obsolete remote client |

Protein search on random sequences also returned many short low-scoring chance hits (E 0.01–7), as expected.

## 6. Restriction analysis

| Aspect | Result |
|---|---|
| Recognition patterns including ambiguity codes | Matched oracle |
| Cut positions on both strands | Matched |
| Multiple sites per enzyme | Matched |
| Circular wrap-around | Matched (299, 300) |
| Linear ends | No false wrap-around |
| Discrepancies | Only presentation and filter behaviour (T-RS-03), no position errors |
| Not covered | Degenerate characters **in the target sequence**; methylation; enzymes that cleave twice per recognition site (not specifically exercised) |

## 7. Chromatograms

| Check | Result |
|---|---|
| Base calls read from `PBAS` tags | Exact on synthetic file |
| Signal rendering | Raw yes; analysed inconclusive |
| Edit persistence | `PBAS1` changed, `PBAS2` preserved |
| Peak position, quality, accuracy | **Cannot be assessed** without instrument data and reference sequences |

## 8. Data-integrity findings (scientifically most important)

| Finding | Scientific consequence |
|---|---|
| Features not re-mapped after indels | Wrong genes, CDS, primers and sites can be reported from a saved record |
| Global pairwise traceback errors | Wrong residue correspondences, wrong mutation calls |
| Silent overwrite of sequence and trace files | Loss of the original observation |
| PHYLIP truncation and duplicate names | Taxa can be confused in downstream trees |
| NBRF descriptions replaced | Loss of provenance |
| Very strict BLAST default | False "no hit" conclusions |

## 9. Validation plan for the successor (RECOMMENDATION)

| Area | Reference | Acceptance idea |
|---|---|---|
| Transforms, translation | Property-based tests against Biopython and NCBI code tables | Zero mismatches |
| Pairwise | At least two independent implementations on randomised pairs including end gaps | Identical optimal score in every case |
| MSA adapters | BAliBASE 3 (Thompson et al., *Proteins* 2005), structural and simulated sets | Output identical to the tool run directly; benchmark scores recorded, not promised |
| BLAST adapter | Same command run directly | Identical hit tables |
| Restriction | Dated REBASE release; known plasmid maps | Zero position mismatches |
| Coordinates | Random edit sequences over annotated records, then revert | Every feature extracts the same bases, or is flagged |
| Formats | Round-trip corpus (report 06 §6) | No unreported loss |
| Traces | Instrument files with validated reference sequences | Report per-base agreement with confidence intervals |

Tolerances for heuristic or stochastic tools must be fixed **before** results are seen.
