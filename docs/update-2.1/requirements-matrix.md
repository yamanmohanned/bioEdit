# Requirements matrix (Update 2.1)

State vocabulary: **implemented**, **partial**, **blocked**, **not started**. Nothing is marked complete without a test or recorded evidence.
Test paths are relative to the repository root.

| ID | Requirement | State | Evidence / tests | Remaining |
| --- | --- | --- | --- | --- |
| A01 | Owner-reported substitution | **partial** | `packages/application/test/kat-shape.test.ts` (53 x 4,343 synthetic equivalent: preview, cancel, single commit, duplicate request, stale preview, undo/redo, restart, export, independent readback, source row stays `g`); `e2e/kat.e2e.ts` (real window: go to 1308, type, review, real click on Confirm, keyboard-only path, undo/redo); `apps/editor/test/typed-symbol.test.ts` | Real bytes unavailable (zenodo blocked). The explicit Pending → Confirming → Applied → Saved state chip, scroll-into-view and change marker were **not** added. Root causes found: see `evidence.md` EV-U01, EV-U02 |
| A02 | Coordinate and transaction integrity | **done (Linux)** | sticky revision-aware bookmark anchors (EV-U17, U18) and a real mid-transaction storage error test for commit and undo (EV-U19); export/backup faults were already swept in `faultsweep.test.ts` | line-by-line independent review of the bulk service is not done; corrupt-snapshot recovery is covered by the existing source-integrity tests only |
| A03 | Windows release engineering | **blocked** (no Windows host) | NSIS script compiled against a stub folder on Linux; `release-gates.md` | run workflow on Windows, DPI/installer matrix |
| BR | Branding (user request) | **implemented on Linux, Windows parts unverified** | `apps/desktop/test/branding.test.ts`, `e2e/branding.e2e.ts`, `e2e/package/package.pkg.ts`, `scripts/verify-package.mjs` | exe resource embedding and installer run on Windows |
| B01 | Editing interaction (modes, quick edit, multi-select, drag) | **partial** | Navigate / Quick edit / Review modes, quick overwrite with immediate Undo, visible edit-state chip, rectangular selection with bounded copy, drag-and-drop row reorder (Quick edit only), next/previous difference (EV-U20 to U25), Space gap, Alt+Shift+Left/Right slide and one-Enter Delete in Quick edit (EV-U31), paste of a row or a block with preview (EV-U32), IUPAC motif search on one or both strands (EV-U33), Go to with coordinate selector, ranges, moves and record names, next/previous gap and ambiguity code (EV-U34) | block insert, paste of names or FASTA, selectable residue groups, pinned rows rendering are not done; motif search has no mismatches or PROSITE patterns; Review mode only blocks edits (decisions stay in the review list) |
| B02 | Layout and usability | not started | About dialog and header mark only | |
| B03 | Workflow measurement | not started | | |
| C01 | Alignment formats | **implemented** | Clustal, PHYLIP, Stockholm open as alignments (EV-U12); Clustal and PHYLIP export (EV-U16); NEXUS read and write (EV-U26) | MSF, Stockholm export not started |
| C02 | FASTQ | **implemented (read-only viewer)** | EV-U11, `e2e/trace.e2e.ts` | not editable as a case, no trimming or QC reports |
| C03 | AB1 chromatogram viewer | **implemented (read-only)** | EV-U10, `e2e/trace.e2e.ts` | SCF read (EV-U27) but not yet compared with real files; no base-call editing; no export of trace values |
| C04 | GenBank / EMBL / GFF3 | **partial** | GenBank and EMBL sequence import (EMBL: EV-U30) with an exact loss notice, verified against Biopython (EV-U28); read-only annotated-features panel with feature positions carried through edits and `unplaced` when an end symbol is gone (EV-U29) | Annotations are not editable and not exported; no GenBank export; no feature track in the grid; CDS translations are shown as written, not recomputed; GFF3 not started; EMBL feature locations fuzzy ends not compared exactly |
| C05 | Format evidence gate | partial | format matrix and EV-U12, U26, U27, U28, U30 | MSF, GFF3, real SCF |
| D01 | Composition, identity, conservation, consensus, translation, ORFs | **implemented** | `analysis.test.ts` (domain 26, application 8), `e2e/analysis.e2e.ts` | codon usage UI, protein substitution matrices |
| D02 | Pairwise alignment (global/local, affine) | **implemented** | EV-U13 | no linked source-coordinate view in the grid |
| D03 | Automatic MSA (built-in centre-star, MAFFT) | **implemented, MAFFT optional** | EV-U14 | MUSCLE/Clustal Omega not integrated; protein alignment refused; not packaged with MAFFT |
| D04–D05 | Trees, annotation views, BLAST | not started | | |
| E01–E03 | Project workspace, guided pipeline, reports | not started | | |
| F | Deterministic QC (AI remains design-only) | not started | existing deterministic review provider only | |
