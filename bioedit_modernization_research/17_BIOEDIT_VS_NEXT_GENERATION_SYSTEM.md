# 17 — BioEdit versus the Proposed System

Date: 2026-12-05. The "Proposed System" column states **intentions**. Nothing in it has been built or measured, so no superiority is claimed.

## 1. Comparison

| Evaluation Area | Existing BioEdit 7.2.5 (observed) | Proposed System (target) | Validation Method |
|---|---|---|---|
| File compatibility | Good FASTA; GenBank loses `DBLINK`; PHYLIP/PIR lossy; EMBL fails | Native reading of main formats; lossless where the format allows; loss report otherwise | Same corpus through both; field-by-field diff |
| Editing | Fast gestures; coordinates go stale | Same gestures; coordinate-aware | Scripted edit lists applied in both; compare residues and feature bases |
| Alignment quality (pairwise) | Global traceback wrong in 3/7 tests | Optimal score always | Randomised pairs, identical parameters, two independent oracles |
| Alignment quality (MSA) | ClustalW 1.81 | MAFFT / MUSCLE 5 / Clustal Omega, ClustalW retained for reproduction | Identical inputs; SP/TC on benchmark and simulated sets; report all results, including losses |
| Manual editing | 4-level undo, emptied on save | Unlimited persistent history | Replay and undo tests; user task timing |
| BLAST | Legacy 2.2.10; 1e-100 shown as default | BLAST+; visible defaults; database provenance | Same database **built from the same FASTA** for each engine; compare hits at equal parameters; differences between versions are expected and documented |
| Translation | Correct standard code; `X` for degenerate codons | IUPAC-aware; current code tables | Exhaustive codon tables against NCBI definitions |
| Restriction | Correct arithmetic; 2002 data | Same arithmetic; dated current data | First with the **same** enzyme table (positions must match), then compare data releases separately |
| Plasmid | Drawing without imported features | Linked annotated maps | Known plasmids; feature and site positions |
| Chromatogram | Overwrites file; export crash; SCF issues | Read-only evidence; layered edits; quality | Instrument files with validated references; both tools opened on copies |
| Performance | 10,000 × 1,500 in 2.3 s, 37 MB | Within targets of report 09 §8 | Same machine, same files, cold and warm runs, ≥ 5 repetitions |
| Reliability | One crash, empty error dialogs | Journalled, crash-safe | Fuzzed inputs, kill tests, long sessions in both |
| UX | Efficient for experts, cryptic | Preview, undo, readable help | Task-based study with both, counterbalanced order |
| AI assistance | None | Optional advisory proposals | Against non-AI baseline (report 13 §6); BioEdit has nothing to compare with |
| Data integrity | Originals and annotations at risk | Immutable originals, provenance | Hash checks; revert-to-original equality |

## 2. Rules for fair comparison

1. Same input bytes, same parameters, same scoring matrices and gap conventions. Where conventions differ, convert and state it.
2. Same reference database content; record versions.
3. BioEdit output is **never** the ground truth.
4. Different but equally valid results (co-optimal alignments, tie order) are not errors; define equivalence first.
5. Pre-register metrics and thresholds.
6. Run BioEdit on copies in a sandbox.
7. Include the newest available BioEdit (7.7.1) and UGENE as additional comparators, so the case for building is honest.
8. Report failures of the new system with the same prominence as failures of the old one.

```mermaid
flowchart LR
  C[(Frozen test corpus)] --> A[BioEdit 7.2.5 copy]
  C --> B[BioEdit 7.7.1]
  C --> U[UGENE]
  C --> N[Proposed system]
  O[(Independent oracles)] --> J
  A & B & U & N --> J[Scored comparison]
  J --> G{All P0 criteria met?}
  G -- no --> N2[Do not replace]
  G -- yes --> PIL[Parallel pilot] --> R[Replace when users sign off]
```

## 3. Replacement gate

The new system must **not** replace BioEdit in production until: all P0 acceptance tests pass; no open Critical or High defect; a parallel-use pilot on real (authorised) work finds no unexplained difference; the users who own the data sign off; and a way back to exported standard formats is demonstrated.
