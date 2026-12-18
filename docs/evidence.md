# Evidence register (P0)

**Exit gate E01: PARTIAL.** Every prioritised item below links to evidence, or is labelled an owner requirement or a design hypothesis. The earlier BioEdit study was found and read. Three limits keep the gate from being fully met, and all three are recorded as gaps, not hidden:

1. No BioEdit finding was re-run in this project. BioEdit is a 32-bit Windows program and this build and test environment is Linux. The earlier study's own repeat counts are quoted; they are not upgraded. The **status** of every BioEdit finding below is therefore *Reported* or *Documented*, never *Reproduced*.
2. The study keeps no screenshots or recordings (the repository holds none; checked by file type). Results marked *screen* in the study cannot be re-inspected. Those rows say so.
3. Only BioEdit **7.2.5.0** was studied. Whether any finding holds in 7.7.1 (the author's newest release) is unknown. **No claim of parity or of superiority over BioEdit is made anywhere in this project.**

Status vocabulary (plane.md P0): *Reported* (stated by the study, not re-run here), *Reproduced* (re-run here), *Documented* (stated by shipped help or notes, not run), *Contradicted* (two sources disagree), *Unknown*.
Decision vocabulary: *preserve, simplify, repair, deliberately differ, defer, investigate*.

## 1. Provenance

| Item | Value | Locator |
| --- | --- | --- |
| Program studied | BioEdit 7.2.5.0, installed at `C:\BioEdit`, run from a sandbox copy | `R01` §1 |
| Executable | 6,366,208 bytes, SHA-256 `F339B74A…CEF066`, PE32, not signed | `R01` §1 |
| Host | Windows 10 Enterprise 10.0.19045 x64, i7-4800MQ, 15.65 GB | `R09` §1 |
| Study date | 2026-12-05 | `R01`, `R07` |
| Test data | Synthetic only (generator seed 20261205 or hand-written); no real or private data | `R07` §1 |
| Oracles | Independent scripts written for the audit (IUPAC rules, NCBI code 1, Gotoh alignment, restriction matcher, JC69, simulated truth) | `R07` §1 |
| Study outcomes | 64 test rows: 35 PASS, 13 FAIL, 5 PARTIAL, 2 INCONCLUSIVE, 7 OBSERVED, 2 NOT RUN. Rows are probes of risk, not a sample of user activity; the counts are not a quality score | `R07` §7 |
| Study's own corrections | Undo "impossible" claim withdrawn after retest (E6, E8, T-NA-04 re-recorded) | `R07` §7, `R10` B-05 |

Locator key (all under `bioedit_modernization_research/`): `R01`…`R18` are the numbered reports (`01_…md` to `18_…md`); `RF` is `FINAL_ENGINEERING_AND_RESEARCH_RECOMMENDATION.md`; `EV/` is `evidence/`; `TD/` is `testdata/`; `GUI/` is `evidence/gui_outputs/`. Raw evidence stays in that folder and is not copied into the product. `sandbox/` holds the studied program's own files: it was not read for implementation, nothing in the build references it, and it is excluded from packaging.

Unreadable or absent: screenshots and recordings (none in the repository); the original BioEdit `.HLP` help (unreadable on Windows 10 per `R11` §2.3, so help-derived rows are *Documented* from the study's paraphrase, not from the help itself); real instrument trace files and real GenBank/EMBL records (only synthetic ones exist); any `.bio` project (none analysed, `R06` §5.8).

## 2. Register

"Replay" means `packages/application/test/replay.test.ts` run against the study's own synthetic file in `TD/`; its outputs are in `docs/replay-results.json`.

| ID | Source locator | Finding and conditions | Status | Decision | Product link: screen · test IDs |
| --- | --- | --- | --- | --- | --- |
| EV-01 | `R10` §3 B-01; `R03` §2.2; `R07` T-GB-02; `EV/genbank_edit_check.txt`; `GUI/out_t7_features_after_delete.gb` | After deleting one base of a 200 bp annotated GenBank record and saving, every feature location was unchanged, `LOCUS` still said 200 for a 199-nt sequence, and a `join(190..200,1..8)` pointed past the end. One run, deterministic mechanism, synthetic record | Reported (file-verified) | repair for the data this release holds (positions follow edits); defer annotations and GenBank | Bookmarks panel · W06 (bookmark follows an insertion, becomes *unresolved* after deletion, keeps its note), replay T-GB-02 (GenBank refused, file unchanged) |
| EV-02 | `R10` B-05; `R07` E13, T-UNDO-01; `R03` §1 | Undo depth 4 by default; saving empties undo and redo. Six edits: four undone. Retested; the earlier "cannot be undone at all" claim was wrong | Reported (Contradicted earlier draft, corrected by the study) | repair | History panel, Edit menu · A01, replay T-UNDO-01/E13 (6 of 6 undone, export between does not touch history), F03 |
| EV-03 | `R10` B-04, B-14; `R07` T-IO-02, T-ABI-05; `EV/abi_edit_hashes_before.txt` | Ctrl+S overwrote the opened file without a prompt; one byte of an `.ab1` changed. FASTA *Save As* defaulted to GenBank | Reported (hash-verified for the trace) | repair | Export dialog, status strip · A01 (original byte-identical), F02 (aliases, overwrite, identity), F05 |
| EV-04 | `R03` §2.1; `R07` E3, E4, E5, E10 | `-` is read as *locked*; Degap then does nothing until gaps are unlocked; unlocking writes `~` into saved FASTA; slide writes `~~` padding | Reported (file-verified: `GUI/out_t14…`, `out_t15…`) | deliberately differs (one gap symbol; no lock state in characters) | Grid, inspector · W05, replay E3/E4/E5/E10 |
| EV-05 | `R10` B-02; `R07` T-PW-01/05/07; `EV/pairwise_results.json`; `TD/check_pairwise.py` | Global pairwise alignment displayed scores 0, −1, 41 where independent optima are 5, 4, 46 (three inputs). Root cause unknown (no source) | Reported (independent oracle) | defer: no aligner in this release; the oracle script and `TD/pairwise*.fasta` become the first tests when one is added | none in this release · none |
| EV-06 | `R10` B-03; `R07` T-ABI-04 | Exporting trace values: access violation, ~1 MB corrupt file. Synthetic trace only; instrument files unknown | Reported | defer (traces are evidence-led, read-only first) | Import preview · replay T-ABI (trace refused, bytes unchanged) |
| EV-07 | `R10` B-06; `R07` T-BL-03 | The BLAST dialog offered E-value 1e-100, which lost a true 150-nt hit. Whether that was the shipped default or a stored setting is unknown | Reported; origin Unknown | defer (offline product has no BLAST). Smallest discriminating test: first launch of a fresh 7.2.5 install, read the dialog | none |
| EV-08 | `R10` B-07; `R07` T-FM-05; `GUI/out_t12_longtitle.phy`; `TD/formats_longtitle.fasta` | PHYLIP export cut `gi\|123456\|ref\|NM_TEST01.1\|…` to `gi\|123456\|`, kept two records named `dup`, padded short rows with `-`, all silently | Reported (file-verified) | repair by omission: headers kept whole, duplicates flagged, never renamed, no lossy export offered | Import preview · replay T-FM-05 |
| EV-09 | `R10` B-08; `R07` T-FM-04 | NBRF/PIR descriptions replaced on re-save | Reported (file-verified) | defer (format unsupported; named and refused) | Import preview · replay T-FM-03/04 |
| EV-10 | `R10` B-09; `R07` T-GB-01; `GUI/out_t6_features_resaved.gb` | GenBank plain round trip kept topology, features, qualifiers; dropped `DBLINK`; added a `TITLE` line | Reported (file-verified) | defer | Import preview · replay T-GB-01 |
| EV-11 | `R10` B-10; `R07` T-FM-01, T-EXT-01 | EMBL import fails; the 16-bit helper cannot start on 64-bit Windows | Reported | defer | Import preview · replay T-FM-01 |
| EV-12 | `R10` B-11 | The "blastx" preset ran `tblastn` (configuration inspection, not a run) | Documented | defer (no BLAST) | none |
| EV-13 | `R10` B-12; `R07` T-RS-03 | Restriction recognition-length filter ignored; duplicate "do not cut" lines | Reported | defer (no restriction tool) | none |
| EV-14 | `R10` B-13; `R07` T-SCF-01/02 | SCF 3.00 failed, SCF 2.00 loaded with empty error dialogs. File validity of the synthetic SCF not confirmed | Reported; Unknown validity | defer | Import preview · replay T-SCF |
| EV-15 | `R10` B-15, B-16; `R07` T-CW-02 | Local BLAST wanted to write `C:\Windows\ncbi.ini`; temporary files holding user sequences stayed in the install folder | Reported | repair: per-user profile only; temporary export file is removed on success and on failure | Settings · F02, F03 |
| EV-16 | `R10` B-17; `R07` T-FM-07; `TD/formats_symbols.fasta` | `* ? ! 1 2 3 X J O Z` and an empty record were accepted silently; spaces dropped | Reported (screen only; no retained image) | repair | Import preview · F01, W04, replay T-FM-07 |
| EV-17 | `R10` B-18, B-19, B-20 | Placeholder text `pos2Label`; restriction dialog stays open; bootstrap tree file absent | Reported | not applicable (no matching feature) | none |
| EV-18 | `R07` T-IO-01, T-IO-03; `R06` §3 | FASTA open preserved characters; reverse-complement twice then save was byte-identical (111 of 111 bytes) | Reported (file-verified) | preserve | Export dialog · A01, F05, replay T-IO-03 (original-copy and normalised export both byte-identical) |
| EV-19 | `R07` T-FM-08; `TD/formats_unix_nl.fasta` | LF-only FASTA opens | Reported | preserve | Import preview · replay T-FM-08, F01 |
| EV-20 | `R07` T-FM-02, T-FM-03, T-FM-06 | Clustal, NBRF and PHYLIP 4 import were correct | Reported | defer (named and refused; read support is future work) | Import preview · replay |
| EV-21 | `R07` T-NA-01…03, T-TR-01, T-RS-01/02; `EV/transform_check.txt`, `restriction_*_check.json` | Complement, reverse complement, DNA↔RNA, 64-codon translation and restriction cut positions matched independent oracles | Reported (independent oracle) | defer; keep as accepted behaviour to reproduce when added, with `TD/check_transforms.py` and `TD/check_restriction.py` as oracles | none in this release |
| EV-22 | `R03` §4; `R07` E1; `EV/editing_tests.txt` | Identity matrix 0.850 / 0.736 / 0.700 for the three-row fixture, defined as identical ÷ columns not gapped in both. The study notes other definitions give other numbers (1.000 over ungapped columns) | Reported (hand-calculated) | investigate: any identity figure must name its definition; none is shown today. `TD/editing_small.fasta` values are the first test when added | Reference differences list (counts only) · W03 |
| EV-23 | `R03` §2, §4; `R07` E2 | IUPAC consensus appended as a row; a column of one residue and two gaps is reported as that residue | Reported | defer | none |
| EV-24 | `R07` E3, E7, E8; `R03` §2 | Slide keeps residues intact and is undoable before saving; sort by title reorders and is undoable | Reported (file-verified) | preserve slide; sort is a view/reorder (API exists, no row-reorder control: known limit) | Grid, inspector · W05, V03 (row reorder through the API) |
| EV-25 | `R10` U-01; `R07` E9; `R09` R6 | A slide made right after an Undo could not be undone, once; not reproduced; a save may explain it | Unknown | investigate. Smallest discriminating test on 7.2.5: consensus → Undo → slide → Ctrl+Z, five repeats, no save between. Not applicable by design here (history is a revision tree) | History panel · replay T-UNDO-01 |
| EV-26 | `R09` §2, §3; `EV/performance.csv`, `performance_operations.txt` | Start 0.35 s; 100×1,500 nt settled 1.93 s; 10,000×1,500 nt 2.31 s, 37 MB working set (3 repeats, medians). Reverse complement of all rows 4.36 CPU s (single run). Per-key and per-drag latency **not measured** | Reported; latency Unknown | investigate: this project's P6 numbers are on different hardware and OS and are **not** compared with these | none · P6 benchmarks |
| EV-27 | `R09` §7; `R01` | 32-bit, 2 GB address space, whole alignment in memory; ReadMe states 20,000 sequences per document and 20 documents (not tested) | Documented | n/a | none |
| EV-28 | `R09` R3; `R10` U-02 | Black window with no menus while a second instance ran, twice in one session; cause unknown | Unknown | investigate. A second window on the same case is exercised here | Tabs, two windows · F04 |
| EV-29 | `R09` R4, §3 | Restriction map of a 4.6 Mb sequence made the program unresponsive; Cancel was offered | Reported | defer; long jobs here run off the interface thread | none · worker tests |
| EV-30 | `R01` §2 | Licence: free, redistribution only with original files unaltered; bundled third-party programs belong to their authors | Documented | deliberately differs: no BioEdit code, icons, installer or bundled program is used | none · release checklist |
| EV-31 | `R16` §1–§3, `R17`, `R14` | UX principles, workspaces and wireframes. The study states these are a design proposal and that no user research or usability test was carried out | Reported as proposal | design hypothesis, tested here by V01–V05 and the P2 comparison, not by users | All screens · V01–V05, `docs/design-review.md` |
| EV-32 | `R11` §1; `R03` §6 | Strengths: direct slide, anchors, groups, locks, restriction report, free and offline. Anchors, groups and locks are from the help and were not tested | Documented | preserve the ideas: anchors→bookmarks, slide; defer groups | Bookmarks, grid · W05, W06 |
| EV-33 | `R11` §2.3 | High-DPI behaviour and accessibility of BioEdit not tested | Unknown | n/a (no baseline; this product is measured on its own terms) | All screens · V04, V05 |
| EV-34 | `R01` header | Version 7.7.1.0 exists (author's page, 2021-05-10); not downloaded or tested | Unknown | investigate before any parity statement | none |
| EV-35 | repository check | No screenshots, recordings or PDFs exist in the study folder (file types counted); *screen* results have no retained image | Unknown (gap) | n/a | none |

## 3. How E01 is met for prioritised items

| Prioritised item (plane.md) | Basis |
| --- | --- |
| Immutable originals, verified export | EV-03, EV-15 |
| Persistent revision history that survives saving | EV-02 |
| Positions that follow edits; both coordinates shown | EV-01, EV-22 |
| Visible validation, no silent loss | EV-08, EV-16, EV-09, EV-10 |
| Review before applying a change (P5) | Owner requirement (plane.md R01–R06); EV-31 for the layout |
| Keyboard use, remapping, accessibility (V01–V05) | Owner requirement; EV-33 unknown |
| Two review arrangements compared (P2) | Design hypothesis, measured in `docs/design-review.md` |
| Performance targets (P6) | Owner requirement; EV-26 baseline is for different hardware and is not used for comparison |
| Trace, GenBank, FASTQ and other formats | Evidence-led and deferred: EV-06, EV-10, EV-14; see `docs/workflows.md` §4 |

## 4. Where sources disagree

| Claim A | Claim B | Smallest test that decides |
| --- | --- | --- |
| "Complement, reverse complement, degap and sort cannot be undone" (earlier draft of `R03`/`R10`) | They can, before saving (retest E11, E12, E14) | Already decided by the study's retest; kept here so nobody re-imports the first claim |
| A slide after Undo was not undone (E9, once) | Not reproduced on retest | Five repeats of consensus → Undo → slide → Ctrl+Z without saving (EV-25) |
| BLAST E-value 1e-100 is a shipped default | It is a stored setting | Read the dialog on a fresh install (EV-07) |
| "Percent identity" 0.850 for beta/alpha | 1.000 if counted over ungapped columns only | Not a conflict of fact but of definition: every figure must name its definition (EV-22) |
