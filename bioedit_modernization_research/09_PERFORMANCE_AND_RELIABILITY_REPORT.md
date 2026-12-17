# 09 — Performance and Reliability Report

Subject: BioEdit 7.2.5.0 (sandbox copy). Date: 2026-12-05.

## 1. Environment and method

| Item | Value |
|---|---|
| Hardware | i7-4800MQ (4C/8T, 2.7 GHz), 15.65 GB RAM, Quadro K3100M + HD 4600 |
| Software | Windows 10 Enterprise 10.0.19045 x64; files on drive E: |
| Load timing | `testdata/measure_perf.ps1`: process start with a file argument, no input sent; "settled" = CPU use stopped (2 s quiet window) |
| Repetitions | 3 per file; medians below |
| Operations | Process CPU time and memory read before and after; **single run each** |
| Caveats | File-system cache warm after the first run; timings include window painting; UI latency per keystroke or drag was not instrumented |

## 2. Load time and memory

Raw data: `evidence/performance.csv`.

| Input | Size | Settled (s) | CPU (s) | Working set (MB) | Private (MB) |
|---|---:|---:|---:|---:|---:|
| none | — | 0.35 | 0.13 | 13.7 | 3.1 |
| 3 short sequences | 111 B | 0.78 | 0.50 | 18.7 | 4.7 |
| 100 × 1,500 nt | 156 KB | 1.93 | 1.63 | 20.6 | 6.5 |
| 2,000 × 1,500 nt | 3.1 MB | 1.90 | 1.64 | 23.7 | 9.7 |
| 10,000 × 1,500 nt | 15.6 MB | 2.31 | 1.95 | 37.0 (peak 51.5) | 23.0 |
| 1 × 4.6 Mb | 4.75 MB | 1.05 | 0.77 | 23.1 (peak 36) | 9.0 |

"10000 total sequences" was confirmed on screen. Load performance and memory use are **good** for these sizes. Why 100 sequences take about as long as 2,000 is **UNKNOWN**.

## 3. Operations

Source: `evidence/performance_operations.txt`.

| Operation | Data | Time | Memory | Responsive |
|---|---|---|---|---|
| Reverse complement, all rows | 10,000 × 1,500 nt | 4.36 CPU s | 23 → 38.8 MB private (peak working set 52.9) | Yes |
| Restriction map | 4.6 Mb | Progress 17 % at ~15 s; report within ~105 s; 113.6 CPU s | 397 MB private, 411 MB peak working set | **No** at measurement |

The restriction output was not verified. Cancel was offered in the progress dialog.

## 4. Engine timings (command line)

| Engine | Data | Time |
|---|---|---:|
| ClustalW | 8 × ~200 aa | ~0.1 s |
| ClustalW | 8 × ~400 nt | ~0.3 s |
| `btblastall` | 3 queries, 20 kb database | 0.03 s |
| CAP | 7 reads | 0.03 s |
| DNADist | 3 sequences | 0.02 s |

These inputs are too small to say anything about scaling.

## 5. Not measured

Large multiple alignment, large BLAST database, network BLAST response, per-keystroke and drag latency, scrolling frame rate, GPU load, memory behaviour over long sessions, behaviour near 2 GB. **GPU:** drawing appears to use classic GDI and no compute libraries are imported, so GPU use is not expected (**INFERRED**, not measured).

## 6. Reliability observations

| ID | Observation | Class | Reproduced |
|---|---|---|---|
| R1 | Access violation exporting trace values; corrupt output written | OBSERVED | Once |
| R2 | Error dialogs with **no text** on SCF load | OBSERVED | Both SCF variants |
| R3 | Sandbox copy showed a black window with no menus while another BioEdit instance was running | OBSERVED | Twice in one session; cause UNKNOWN |
| R4 | Restriction map of 4.6 Mb made the program unresponsive | OBSERVED | Once |
| R5 | EMBL import ends in an operating-system "unsupported 16-bit application" box | OBSERVED | Once |
| R6 | A slide after an Undo could not be undone | OBSERVED | Once, not reproduced; a save may explain it (R10) |
| R7 | One degap/undo sequence left the screen lagging behind the data until a later repaint | INFERRED from screen captures | Uncertain; not seen on retest |
| R8 | Plasmid window asks for a 256-colour display | OBSERVED | — |
| R9 | Corrupted or lost user files | **None caused by crashes was seen**; silent overwrites are by design (report 10) | — |
| R10 | Saving empties the undo history | OBSERVED | Yes (complement, reverse complement, slide) |

No stress, fuzz or long-duration testing was done, so **absence of other crashes is not evidence of stability**.

## 7. Structural limits

| Limit | Basis |
|---|---|
| 2 GB address space (32-bit, not large-address-aware) | PE header |
| Whole alignment held in memory | Help |
| Documented 20,000 sequences per document, 20 documents | ReadMe (not tested) |
| Dot plot practical limit ~1,500–2,000 | Help (not tested) |
| BLAST command line ≤ 128 characters, which long paths exceed | Dialog warning; author's site |

## 8. Targets for the successor (RECOMMENDATION)

Targets to be confirmed with users, measured on the same hardware class and the same files:

| Scenario | BioEdit baseline | Proposed target |
|---|---|---|
| Open 10,000 × 1,500 | 2.3 s | ≤ 2.5 s to first interactive view |
| Memory for the same | 37 MB | ≤ 300 MB including history index |
| Reverse complement of all | 4.4 s | ≤ 4 s, with progress and undo |
| Slide / keystroke latency | Not measured | ≤ 50 ms at the 95th percentile; **measure BioEdit too** before comparing |
| Long tasks | Can block | Never block the UI; always cancellable |
| Crash safety | No autosave found | Journalled edits; no lost accepted change after a forced kill |

A richer data model (history, provenance, annotation) will cost memory. Do not promise to beat BioEdit's footprint.
