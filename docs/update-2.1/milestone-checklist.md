# Milestone checklist (single authoritative list)

Branch `claude/kind-ritchie-hcpm0s`. Milestone 1 started at `fa1346a79a05b795d688b7d74562e34bb1befcbd`. States: DONE (tested, evidence in `evidence.md`), PARTIAL, BLOCKED, OPEN, NOT STARTED, DESIGN ONLY. The detailed rows are in `requirements-matrix.md`; the gate results are in `release-gates.md`.

## Milestone 1

| # | Item | State | Evidence / what is left |
| --- | --- | --- | --- |
| A1 | Independent correctness review of bulk logic; adversarial, property, regression and mutation-style tests | DONE | EV-U52, EV-U58 (a real defect found and fixed: a locked range stopped only Find and replace); 6 mutations caught |
| B1 | Paste names and FASTA text | DONE | EV-U59 (pasting FASTA never creates records, by design) |
| B2 | Multi-row and block editing, preview and confirm, one revision, identity kept | DONE | EV-U43, U51; block of unaligned rows cannot be deleted as a block (would make rows of different lengths) |
| C1 | Progress and safe Stop: file read, batch check, pairwise, built-in and MAFFT alignment, bulk replace, export | DONE | EV-U48, EV-U60 (9 tests, 2 mutations caught); a point of no return after which Stop is refused and the result is reported |
| C2 | Stop for the remaining analysis tasks (composition, identity, ORFs, codon usage, trees) | DONE where profiling justified | profiled: identity 200 × 20,000 took 9.9 s (now with progress and Stop, EV-U73); ORFs on 10 Mb 3.1 s, translate 0.8 s, composition 0.4 s, columns 0.3 s, codon usage 0.2 s: no Stop; trees (bootstrap) and BLAST+ already have it |
| D1 | Guided onboarding on the sample case | DONE | EV-U61 |
| D2 | Synchronized split view | DONE (Linux; Windows run 50892751160 passed) | a second view of the same alignment below the first: columns linked in both directions (and can be unlinked), rows independent, one selection, the keyboard goes to the pane that has it (Ctrl+Alt+Y open/close, Ctrl+Alt+W switch), deletion marks read for both windows (`e2e/split-view.e2e.ts` 7 tests, `apps/editor/test/split.test.ts` 4; 3 mutations caught; EV-U68). The original-and-current strip (`e2e/compare-strip.e2e.ts`) remains. Not built: a third reference pane, saved split layout across restarts |
| D3 | Keyboard, focus, accessibility | PARTIAL | structural audit in the real window (EV-U62); **no screen-reader or user testing** |
| D4 | Command map from BioEdit to Sequence Studio | NOT STARTED | |
| D5 | English-only user-facing text | DONE | enforced by `pnpm lint` (450 text files) |
| W1 | Windows: build, unit, e2e, package, installer on a real runner | DONE (hosted runner) | `windows-validation.md`, EV-U64, EV-U65 |
| W2 | Windows: `verify:package` fully green | DONE (hosted runner) | 6 of 6 at `acde8d8`; cause of the earlier failure: the page check (fixed, EV-U64) and `fs.cpSync` garbling the test's destination |
| W3 | Windows: real monitors, DPI, UNC, long paths, FAT/exFAT, antivirus | BLOCKED | no such host; procedure W1 to W9 |
| W4 | "Modifications not immediately visible" | NOT REPRODUCED | tile revision guard, pixel regression test `e2e/repaint.e2e.ts` (passes on Linux and on the Windows runner); not claimed fixed |
| W5 | Intermittent pane-toggle overlap in `layout.e2e.ts` | NOT REPRODUCED | no failure in the last runs on either OS; root cause unproven; the check polls up to 3 s |
| T1 | Skipped tests reviewed and classified | DONE | `release-gates.md` |
| T2 | Full validation at checkpoint | DONE | `release-gates.md` |
| S1 | Scientific validation with real data | DONE | `real-data-validation.md`, `scientific-validation.md` |

## Milestone 2 (capacity permitting)

| # | Item | State | What is left |
| --- | --- | --- | --- |
| M2-1 | SCF validation with real files | DONE (Linux, with stated limits) | 4 real SCF files (v2.00, v3.00) from the BioPerl repository compared with Staden io_lib 1.15; EV-U72. Not covered: 1-byte samples, v3.10, non-zero clip points, instrument provenance of the files (not stated by the source) |
| M2-2 | FASTQ editing with quality preserved, trimming, QC | DONE (Linux; Windows unit and window tests passed in run 50901007453) | EV-U66 (QC, trimming), EV-U71 (base editing in the FASTQ viewer: substitution, insertion, deletion, trimming, undo/redo, declared-quality export, report). Quality is still not stored in a case: a FASTQ edited here is saved as FASTQ; opening reads as a case keeps sequences only. Edits live in the open viewer until saved. No adapter trimming, paired reads or compressed files |
| M2-3 | Phylogenetic trees | DONE as distance trees (Linux; Windows unit and window tests passed in run 50901007453) | NJ, UPGMA; p, Jukes-Cantor, Kimura 2P, Poisson distances with pairwise or complete deletion; seeded bootstrap; Newick import, export and navigation (EV-U63, EV-U67, EV-U70). No maximum-likelihood or Bayesian method: not offered, not claimed |
| M2-4 | BLAST workflow | DONE (Linux with BLAST+ 2.12.0; hosted Windows runner with BLAST+ 2.16.0, EV-U74) | Analyse → BLAST+; local BLAST+ 2.12.0 compared with Biopython (EV-U69); `blast-design.md` |
| M2-5 | Codon usage and protein matrices | DONE | EV-U56, EV-U57 |

## Milestone 3 (`milestone-3-backlog.md`)

| # | Item | State | Evidence / what is left |
| --- | --- | --- | --- |
| M3-B1 | FASTQ as an editable case: per-base quality stored next to the sequence (schema 5, migration with a backup), edits, Undo/Redo, restart, export equal to the viewer's save | DONE (Linux, and the Windows runner at `4db211b`, `windows-validation.md` row 21; real hardware W14 is the owner's) | EV-U75: 400 random edit lists equal Biopython per base, 9 real Biopython files (37 reads, 4,939 bases) compared with Biopython and byte for byte with the viewer's save, 6 mutations caught. Not done (B2/B3): removing a whole read, `.gz`, paired files, a quality strip in the grid, quality-aware operations on a case. Limits: a restore point re-inserts removed bases with unknown quality; derived cases hold no quality |
| M3-B2 | Compressed FASTQ (`.gz`, Node zlib), paired files kept in step, removing whole records | DONE (Linux, and the Windows runner at `1c57aea`, `windows-validation.md` rows 22 to 25; real hardware W15 is the owner's) | EV-U76: 9 real Biopython files compressed with Python gzip, written `.gz` read back by Biopython, bomb and damaged files refused, 4 mutations caught. EV-U77: equal to cutadapt 5.2 paired mode on 12 cases (300 pairs each) and 8 saved pairs, refusals with nothing written, 3 mutations caught, 1 uncatchable. EV-U78: a `removeRecords` operation with a records patch, domain model test, Undo/Redo/restore/backup/restart, lock refusal, FASTQ quality back after Undo, real window, 7 mutations caught. Not done: a pair as one case, interleaved files, adding records to a case, quality-aware operations (B3), a quality strip in the grid |
| M3-B3 | Quality-aware operations on a case: trim by quality, remove reads by mean quality, length or N, each one revision with its reason | DONE on Linux (the Windows runner result is in `windows-validation.md`; real hardware W16 is the owner's) | EV-U79: the case written after a trim equals cutadapt 5.2 read for read on 1,500 generated reads (5 settings) and on 9 real Biopython files; removal equals Biopython 1.89 (mean, length, N) on 1,200 reads (5 rule sets) and cutadapt `-m`, `--max-n`; unknown quality never estimated (a read with such a base is not judged by quality); 9 mutations caught; a defect found and fixed (a change with the edits of 200,000 reads could not be undone or reopened). Policy for reads with unknown quality (not judged by quality) confirmed by the owner on 2026-12-22. Not done: B4, a quality strip in the grid, adapter trimming
| M3-B4 | Evidence: every written FASTQ file read back by Biopython, on real files and a public Illumina file with a stated licence | DONE on Linux (the Windows runner result is in `windows-validation.md`; it runs only the data-free speed test) | EV-U80: 4 writers × plain/gzip on the 9 Biopython files (72 files) and on real Illumina reads (MiSeq 96,255 pairs, CC-BY 4.0, Zenodo 8303276; NextSeq 100 pairs, MIT), compared with the source, cutadapt 5.2 (single and paired) or index arithmetic, plus a byte-level strict check; the check is shown to find 8 kinds of damage; 4 writer mutations caught, all missed by the program's own check after writing; a defect found and fixed (a case of 96,255 reads took 40 to 50 s to write, now seconds). Not done: long-read files, a survey of instruments
| M3-C1 | BLAST hits follow edits; a hit opens as a case | DONE on Linux (the Windows runner result is in `windows-validation.md`) | EV-U81: each hit carried to the current revision with the feature-position mapping and labelled unchanged, moved, edited, lost or record removed, equal to a fresh BLAST+ search after the edit; the hit opens as an aligned case of two rows equal to `blastn -outfmt "6 … qseq sseq"`, with provenance; 11 mutations caught |
| M3-C2 | Databases built and managed in the program | DONE on Linux (the Windows runner result is in `windows-validation.md`) | EV-U82: `makeblastdb` through the no-shell adapter, read back with `blastdbcmd`, a search equal to `blastn -db` on a database made by hand; size-checked list; only the program's own databases listed or removed; 8 mutations caught. Not claimed: a change inside a file of the right size is not found |
| M3-C3 | BLAST+ XML result of a search run elsewhere | DONE on Linux (the Windows runner result is in `windows-validation.md`) | EV-U83: 79 alignments of the 5 oracle cases equal Biopython `NCBIXML` and BLAST+ tabular output; every alignment checked for consistency and against the text of the record; 14 kinds of damaged file or wrong case refused; 5 mutations caught. Not claimed: the search is not repeated; tabular output is not read |


## Not declared

Release candidate: not declared (open: W3 real-hardware cases, D3, D4; Milestone 3 backlog in `milestone-3-backlog.md`). No pull request has been merged; the draft pull request is prepared from this branch and not merged.
