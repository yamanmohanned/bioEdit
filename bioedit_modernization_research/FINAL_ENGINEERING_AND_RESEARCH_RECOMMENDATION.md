# Final Engineering and Research Recommendation

Date: 2026-12-05. Subject: BioEdit **7.2.5.0**. No replacement software has been built.

## 1. Recommendation in brief

1. **Now:** keep using BioEdit only with the safeguards in §6. Two results need cross-checking: **global pairwise alignment** and **any annotated record that was edited**.
2. **Do not modernise BioEdit's code.** None is available.
3. **Run a short build-or-adopt evaluation first** (UGENE and BioEdit 7.7.1 against the must-have list).
4. **If real gaps remain, build Scenario C**: a new modular workbench, integrity first, with a BioEdit-compatibility layer taken from Scenario B.
5. **No AI in the first release.**

## 2. What the audit established

| Finding | Class | Report |
|---|---|---|
| Editing an annotated sequence leaves feature coordinates unchanged and writes an invalid record | VERIFIED | 03, 10 B-01 |
| Global pairwise alignment displayed a non-optimal result in 3 of 7 tests | VERIFIED | 04, 10 B-02 |
| Saving empties the undo history, and only 4 levels are kept by default | OBSERVED | 03, 10 B-05 |
| Saving overwrites the source file, including trace files | OBSERVED | 05, 10 |
| Trace-value export crashed and wrote invalid output | OBSERVED (synthetic file) | 10 B-03 |
| Local BLAST dialog presented E = 1e-100, which discards real hits | OBSERVED / VERIFIED effect | 04 |
| PHYLIP, PIR and GenBank exports lose information; EMBL import fails | VERIFIED | 06 |
| Transforms, standard translation and restriction arithmetic matched independent checks | VERIFIED | 08 |
| Loading is fast and light | VERIFIED | 09 |
| Engines and reference data date from about 2000–2005 (enzymes 2002) | VERIFIED | 01 |

A retest corrected one earlier draft finding: menu commands such as complement, degap and sort **can** be undone, but only until the file is saved.

These apply to 7.2.5. The author's site offers 7.7.1.0 (2021), which was **not** tested.

## 3. Scenario comparison

- **A — Modernise BioEdit itself**
- **B — Build a BioEdit-compatible successor** (reproduce its behaviour and interface closely)
- **C — Build a new modular bioinformatics workbench**

Ratings are engineering judgement: ●●● good, ●● fair, ● poor.

| Criterion | A | B | C | Reason |
|---|:-:|:-:|:-:|---|
| Scientific capability | ● | ●● | ●●● | C starts from current engines and a sound data model |
| Feasibility | ● (not feasible) | ●● | ●● | No source, so A would mean binary patching |
| Complexity | very high | high | high | C carries more scope; B carries behavioural archaeology |
| Performance | ●● | ●●● | ●●● | Needs proof by prototype |
| Maintainability | ● | ●● | ●●● | Modular, tested, documented |
| File compatibility | ●●● | ●●● | ●● → ●●● | C needs the compatibility layer and a `.bio` decision |
| Extensibility | ● | ●● | ●●● | Adapters and plugins |
| AI integration | ● | ●● | ●●● | Isolated proposal layer |
| User experience | ● | ●● (familiar) | ●●● (if tested with users) | Risk in C: unfamiliar to loyal users |
| Long-term sustainability | ● | ●● | ●● | Depends on maintainers and funding, not architecture |
| Legal constraints | ● (blocked) | ●● (copying risk) | ●●● | Clean-room, own design |

**A fourth option must stay on the table: adopt or extend existing software.** UGENE 53.1 already documents chromatogram viewing, circular maps, restriction analysis, local BLAST, undo/redo alignment editing and workflows under GPL-2.0 (report 12 §2). It was **not tested**. Building without checking it would risk duplicating years of work.

```mermaid
flowchart TD
  S[P0 requirements from users] --> E[Evaluate UGENE, Jalview, AliView, BioEdit 7.7.1]
  E --> Q{P0 met by existing software?}
  Q -- yes --> AD[Adopt; contribute or script the gaps]
  Q -- "mostly, gaps are small" --> EX[Extend through plugins]
  Q -- no --> C[Scenario C + compatibility layer]
  C --> G{Latency spike passes?}
  G -- yes --> B1[Build data foundation first]
  G -- no --> R[Change grid technology] --> G
```

**Choice, if building is justified: C.** It is the only option that can fix the data model, which is the root of the most serious findings. A is ruled out by missing source and license limits. B alone would spend effort reproducing behaviour that includes the weaknesses; its useful part — familiar gestures and file compatibility — is carried into C.

## 4. Answers to the fourteen questions

**1. Which features should be preserved?**
Direct manual alignment (slide, grab-and-drag, gap clicks, move-downstream), anchors, locks and synchronised groups, typing directly in the alignment, shaded and conservation-dot views, the two-strand restriction report, GenBank-field sorting and renaming, external-tool configuration, keeping original trace calls, offline use, speed.

**2. Which features should be redesigned?**
History and saving; the annotation and coordinate model; gap locking (metadata, not characters); format export; trace workspace; plasmid maps (linked to the sequence); BLAST forms and result tables; help; toolbar.

**3. Which can be improved with existing algorithms, with no AI?**
Pairwise (validated library, add local), multiple alignment (MAFFT, MUSCLE 5, Clustal Omega), search (BLAST+), phylogeny (IQ-TREE, FastTree), restriction (current data), translation (IUPAC-aware), trace trimming and mixed bases (quality values, Tracy), alignment reliability (ensembles, GUIDANCE-style), annotation (homology pipelines).

**4. Which would genuinely benefit from AI?**
**None is proven yet.** The reasonable research candidates are alignment-reliability scoring, ranking annotation evidence, and an optional explanation assistant. Trace mixed-base calling is a later research item with the highest risk.

**5. Is custom model training necessary?**
No. Reconsider only after a measured non-AI baseline shows a specific shortfall and labelled data with clear rights exist.

**6. Which external tools should be integrated?**
First: one MSA engine (MAFFT), then MUSCLE 5 and Clustal Omega; BLAST+; a parser library (Biopython). Later: IQ-TREE/FastTree, Tracy, ViennaRNA and Infernal as optional plugins. Confirm each licence before bundling.

**7. Which datasets are required?**
For correctness: synthetic and hand-built cases with known truth; real public records with complex features (INSDC); BAliBASE-type structural references; dated REBASE and NCBI genetic-code data. For traces: instrument files from several platforms with independently confirmed sequences. For migration: the users' own files, with permission. For AI, if ever: clustered, leakage-safe sets with provenance and licences (report 13 §5).

**8. How should the system be validated?**
Independent oracles for deterministic functions, property-based tests for coordinates and history, same-command comparison for adapters, benchmarks fixed in advance for heuristics, head-to-head runs on a frozen corpus (report 17), then a parallel pilot. BioEdit output is never ground truth.

**9. What architecture should be used?**
A layered, modular desktop application: pure data engine; command/history service; adapters for formats and tools; optional isolated AI layer; UI on top; project folder holding untouched originals, an operation log and results (report 15). Provisionally Python with PySide6 and compiled hot paths, **conditional on a latency prototype**.

**10. How will users edit and approve?**
Direct editing creates logged, reversible operations. Tool and model output arrives as proposals showing original value, proposed value, reason, evidence, source and uncertainty. Users accept, edit or reject; nothing is pre-selected (report 14).

**11. How will reproducibility be achieved?**
Hash and keep originals; log every operation; store tool and database versions, parameters, command lines **and outputs**; export a manifest with each result.

**12. What is the highest priority?**
**Data integrity**: protected originals, correct coordinate handling, complete undo — then correct alignment.

**13. What are the major risks?**

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Rebuilding what already exists | Medium | High | Gate A evaluation |
| Scope creep to match every menu item | High | High | P0 list from real use |
| Alignment grid too slow in chosen toolkit | Medium | High | Spike before UI work |
| Coordinate edge cases | High | Critical | Property tests from day one |
| Users reject unfamiliar behaviour | Medium | High | Early sessions; BioEdit-style gesture preset |
| Licence conflict (GPL tools, REBASE, ViennaRNA) | Medium | High | Review before bundling |
| No long-term maintainer | High | High | Funding and two-maintainer rule; BioEdit itself shows the cost |
| AI over-trust | Medium | High | Advisory only; evaluation gate |
| `.bio` projects cannot be migrated | Unknown | Medium | Check early whether users depend on them |
| Sensitive data sent to remote services | Low–medium | High | Network off by default; consent |

**14. What is the recommended strategy?**
Protect current work → close audit gaps → requirements with users → build-or-adopt gate → (if building) prototype → data foundation → editing and alignment → analyses → visualisation → validation and pilot → release. AI runs as a separate research track that the product does not depend on (report 18).

## 5. Confidence and open points

| Statement | Confidence |
|---|---|
| The listed 7.2.5 behaviours occur on this machine | High for items with saved evidence; moderate for screen-only observations |
| Cause of the pairwise and crash defects | Unknown |
| They persist in 7.7.1 | Unknown |
| Behaviour with real instrument traces | Unknown |
| UGENE meets the requirements | Unknown |
| Effort figures in report 18 | Low; planning assumptions |
| Value of AI features | Unproven |

**Not verified:** GUI local BLAST and every network function; shading, protein profiles, primer/Tm and RNA comparative tools; groups, anchors, masks, Grab & Drag; plasmid editing beyond creation; very large alignments; modern tools (none installed); some licence pages (Clustal Omega, REBASE, parts of UniProt and ENA) could not be read.

## 6. Safeguards for current BioEdit use

1. Keep original files read-only; work on copies.
2. After editing an annotated sequence, do not trust the features; re-annotate.
3. Cross-check global pairwise alignments.
4. Set the BLAST E-value explicitly.
5. Check each change, and undo it if needed, **before** saving: saving empties the undo history. Save under a new name.
6. Do not use trace-value export; never save over instrument traces.
7. Use unique names of 10 characters or fewer before PHYLIP export.

## 7. Next steps needing your authorisation

| Step | What it involves |
|---|---|
| Retest on BioEdit 7.7.1 | Downloading it from the author's site; run only in a sandbox |
| Fit-gap evaluation | Downloading and installing UGENE (and optionally Jalview, AliView) |
| Engine comparison | Downloading MAFFT, MUSCLE and BLAST+ |
| Real-data checks | You choose sample files; nothing is sent to external services |

## 8. Integrity of the reference system

| Check at the end of the audit | Result |
|---|---|
| SHA-256 of all files in `C:\BioEdit` against the baseline | 112/112 identical; none added or removed |
| `C:\Windows\ncbi.ini` and its VirtualStore copy | Not created |
| File associations | Still point to `C:\BioEdit\BioEdit.exe` |
| BioEdit processes left running | None |
| Sequence data sent over the network | None |

Side effects on the desktop session, for completeness: the audit closed one empty BioEdit window of yours with your permission, and screen control hid other windows (for example Calculator) while it was capturing.

## Report index

| # | File |
|---|---|
| 01 | `01_BIOEDIT_ENVIRONMENT_AND_DISCOVERY.md` |
| 02 | `02_BIOEDIT_FUNCTIONAL_INVENTORY.md` |
| 03 | `03_SEQUENCE_EDITING_ANALYSIS.md` |
| 04 | `04_ALIGNMENT_AND_BLAST_ANALYSIS.md` |
| 05 | `05_BIOLOGICAL_ANALYSIS_TOOLS.md` |
| 06 | `06_FILE_FORMAT_COMPATIBILITY.md` |
| 07 | `07_FUNCTIONAL_TEST_REPORT.md` |
| 08 | `08_SCIENTIFIC_VALIDATION_REPORT.md` |
| 09 | `09_PERFORMANCE_AND_RELIABILITY_REPORT.md` |
| 10 | `10_BUGS_AND_FAILURE_ANALYSIS.md` |
| 11 | `11_BIOEDIT_STRENGTHS_WEAKNESSES_AND_IMPROVEMENTS.md` |
| 12 | `12_MODERN_BIOINFORMATICS_TECHNOLOGY_RESEARCH.md` |
| 13 | `13_AI_AND_MACHINE_LEARNING_RESEARCH_STRATEGY.md` |
| 14 | `14_HUMAN_IN_THE_LOOP_AND_EDITING_ARCHITECTURE.md` |
| 15 | `15_PROPOSED_NEXT_GENERATION_ARCHITECTURE.md` |
| 16 | `16_UX_UI_AND_WORKFLOW_DESIGN.md` |
| 17 | `17_BIOEDIT_VS_NEXT_GENERATION_SYSTEM.md` |
| 18 | `18_IMPLEMENTATION_ROADMAP.md` |
