# Milestone 3 backlog (implementation-ready)

Written at the end of Milestone 2 work (branch `claude/kind-ritchie-hcpm0s`). Order is by value to a scientist's daily work, then by risk to
data. Every item names what is built, the acceptance test, and the independent evidence required before it may be called verified. Nothing
here is started. Rules that hold for every item: offline, no shell, strict IPC, originals immutable, English-only text, no claim beyond
the evidence, a Windows run before an item is called Windows-verified.

## A. Close the Windows evidence (blocks any release-candidate statement)

| # | Work | Acceptance | Evidence |
| --- | --- | --- | --- |
| A1 | Owner runs W1 to W17 (`windows-validation.md` §2) on real hardware and records results in `release-gates.md` | every case PASS, or each failure recorded with Windows build, scaling, steps, screenshot | owner report; a CI result never replaces it |
| A2 | Owner decision on code signing (certificate) and on the unsigned SmartScreen warning | signed installer smoke test on the runner | signature verified with `signtool verify` |
| A3 | The owner's original "changes not immediately visible" report: reproduce on the owner's machine with `e2e/repaint.e2e.ts` and a screen recording | defect reproduced and fixed, or closed as not reproducible by the owner | direct evidence from the owner's machine only |
| A4 | Build from a checkout whose path has non-English letters (`scripts/build.mjs`, `scripts/package.mjs` use `fs.cpSync`) | `pnpm build && pnpm package` succeeds in such a folder on the runner | new CI job with a non-ASCII checkout path |
| A5 | BLAST+ on Windows: result of the CI step that installs BLAST+ (see `windows-validation.md`); non-ASCII database paths | BLAST+ unit, service and window tests run (not skipped) on Windows | CI log with test counts |

**Result of A (session 15; the Windows runs are in `windows-validation.md` §4 and rows 38 and 39):**

* **A4 DONE on the runner (EV-U106).** The first run of the new job failed exactly where predicted (`fs.cpSync`, exit code 0xC0000409) and showed a second fault (`shell: true` split a path with a space); both are fixed and the job passes: install, build, package (3,107 files) and `verify:package` 6 of 6 in a checkout folder named with Arabic letters and a space.
* **A5 DONE on the runner (EV-U107).** The BLAST+ unit, service and window tests ran without being skipped (counts in the evidence row). The folder-name behaviour of BLAST+ 2.16.0 was measured instead of assumed and it differed from the assumption in two places: a space in a database path made a database unusable (fixed by quoting), and `makeblastdb` fails in a working folder with a space (fixed by running it in a plain folder and copying). A database in a folder with accented or Arabic letters stays refused, now with a measured reason.
* **A1, A2, A3 are the owner's and are not done.** `owner-checklist.md` is the worksheet: the W1 to W19 table to fill in, the code-signing decision with its acceptance, and the repaint report with the steps to run on the owner's machine. Nothing in it is a result.
* Not claimed: a real Windows machine for any case; a user name with non-ASCII letters (the program refuses the databases it would keep under that profile and says so, which is an owner decision if such users are a use case, `known-limits.md`); IQ-TREE with such paths (not probed).

## B. FASTQ as an editable case (EV-U71 follow-up)

Before B1 a FASTQ was edited in the viewer and saved as a *new FASTQ file*, and quality was not stored inside a case. **B1 is done on Linux and on the Windows runner (session 6, EV-U75); B2 is done on Linux and on the Windows runner (session 7, EV-U76 to EV-U78; `windows-validation.md` rows 22 to 25)**; B3 is done on Linux (session 8, EV-U79); B4 is done on Linux (session 9, EV-U80). Section B is complete; section C is done on Linux (session 10, EV-U81 to EV-U83); what remains of Milestone 3 is in sections A and D.

1. **DONE (Linux, and the Windows runner at `4db211b`, `windows-validation.md` row 21; real hardware W14 is the owner's).** Store per-base quality next to the sequence in the case (schema version bump, migration with a backup, round trip tested). Acceptance: open FASTQ → edit → close → reopen keeps edits, measured quality and unknown quality distinct; undo/redo and case isolation tests extended; export writes the same file as the viewer save did (byte-compare).
2. **DONE (Linux, and the Windows runner at `1c57aea`, `windows-validation.md` rows 22 to 25; real hardware W15 is the owner's).** Remove a whole read; compressed FASTQ (`.gz`, using Node `zlib`, no new dependency); paired-end files kept in step (names, order, counts checked, a mismatch refused). Done as three parts: compressed files read and written (EV-U76); two files trimmed and saved together, equal to cutadapt 5.2 paired mode (EV-U77); a generic *remove the selected records* operation for any case, with Undo, restore and backup (EV-U78). Left out on purpose: a pair opened as one case, interleaved files, other compressors, adding records to a case.
3. **DONE on Linux (session 8, EV-U79; `windows-validation.md` for the runner; real hardware W16 is the owner's).** Quality-aware operations on the case (trim by quality, remove reads by mean quality, length or N) reusing EV-U66 code; each is one revision whose summary says why (`trimRecords`, `removeRecords` with a reason). Decision confirmed by the owner (2026-12-22): a read with a base of unknown quality is not judged by quality (counted, named, left as it is); the length and N rules apply to every read. Left out on purpose: judging such reads on their measured bases, a quality strip in the grid, adapter trimming.
4. **DONE on Linux (session 9, EV-U80).** Evidence: Biopython `SeqIO` read-back of every written file; real files (Biopython `Quality/`, plus a public Illumina file with a stated licence). Four writers, plain and gzip, on the 9 Biopython files and on a MiSeq run of 96,255 pairs (Zenodo 8303276, CC-BY 4.0) and a NextSeq pair (nf-core, MIT); `real-data-validation.md` has the sources and digests. A defect found with this data was fixed (writing a case of about 100,000 reads took 40 to 50 s).

## C. BLAST+ follow-ups (EV-U69)

**Section C is done on Linux (session 10, EV-U81 to EV-U83); the Windows runner result is in `windows-validation.md`; real hardware W17 is the owner's.**

1. **DONE on Linux (EV-U81).** Hits as ranges that follow edits (the same mechanism as feature positions), with the alignment-column ↔ ungapped-coordinate mapping already built; open a hit region as a new case (query and subject segments, provenance kept). The hit as a case holds the text that was searched, not the current text.
2. **DONE on Linux (EV-U82).** Database management inside the program: `makeblastdb` through the same no-shell adapter, with version check and a size-based integrity check; list and remove databases the program built. Only databases the program built are listed or removed.
3. **DONE on Linux (EV-U83).** Result import for searches run elsewhere (`outfmt 5` only; the strict parser of EV-U69 plus a consistency check of every alignment and the text of the query). Tabular output is not read (it carries no aligned text to check).
4. **DONE on Linux (EV-U81 to EV-U83).** Evidence: every new path is compared with BLAST+ run directly (`blastn`, `blastp`, `blastx`, `makeblastdb`, `blastdbcmd`) and, for the XML, with Biopython `NCBIXML`; each has mutation checks; the Windows run follows in `windows-validation.md` (A5; the runner installs BLAST+ 2.16.0).

## D. Trees (EV-U70 follow-up)

1. **DONE on Linux (EV-U84).** Maximum likelihood is **not** to be written inside the program. Add an adapter for an installed IQ-TREE or RAxML-NG in the way BLAST+ and MAFFT are used (discovery, version check, no shell, progress, Stop, provenance, results labelled with the program and model). Acceptance: tree and support values equal the tool's own output file; the dialog says which program produced it.
2. **DONE on Linux (EV-U85).** Rooting by an outgroup (explicit user choice), midpoint rooting labelled as an assumption; tree comparison (Robinson–Foulds, with the splits already computed for bootstrap); compare against Biopython `Phylo` and `dendropy` on shared inputs.
3. **DONE on Linux (EV-U86).** Save the drawing as SVG and PNG (file write through the existing atomic writer); linked selection between a tree clade and alignment rows.
4. **DONE on Linux (EV-U87; the matrices come from pyvolve, BSD 2-clause, with the notice kept in `third-party-notices.md`, and equal IQ-TREE's entry by entry).** Protein distance models beyond Poisson (JTT, WAG distances need published matrices stored with citation and checked against a reference implementation).

## E. Formats and traces

1. **DONE on Linux for the reader; real instrument files still not found (EV-U88).** SCF: obtain real files with 1-byte samples, version 3.10 and non-zero clip points (EV-U72 limits). Searched; none among the files found. The variants are now checked on files that Staden io_lib wrote from real ABI traces (an independent writer), which is stronger than synthetic and weaker than instrument files; the item stays open for real instrument files.
2. **DONE on Linux (EV-U89).** Trace base-call editing: base calls and traces stay separate from the original ABI/SCF file (immutable), every edit has provenance.
3. **DONE on Linux (EV-U90, EV-U91, EV-U92).** GCG MSF from real GCG software (the writer's checksum was wrong and is fixed); Stockholm with several alignments and markup lines (each alignment its own case, markup counted by kind, `.` gaps read); GenBank/EMBL/GFF3 annotation kept with the case as a verified snapshot taken at import (and case backups now carry every file the case keeps).
4. **DONE on Linux (EV-U93).** Review of the 7 GFF3 features whose part order could not be kept: decided for a custom attribute (`seqstudio_part_order`), which this program reads back and other programs ignore.

## F. Performance (numbers from `milestone-checklist.md` C2 and `benchmarks.md`)

1. **DONE on Linux (EV-U94): 10.9 s to 0.61 s (17.9 times), identical results; no worker thread, see the evidence for why.** Identity matrix: 9.9 s for 200 × 20,000 on one thread. Work: typed-array comparison and a worker thread; acceptance: identical matrix to `identityMatrix` on the existing oracle cases, at least 5× faster on the profiled size.
2. **DONE on Linux (EV-U95): the 100 Mb benchmark gave 51.2 s (and 3.9 GB), so Stop and progress were added; the scan is also faster (20.6 s, 1.3 GB).** ORF scan 3.1 s at 10 Mb: give Stop only if the benchmark on a 100 Mb case exceeds 10 s.
3. **DONE on Linux (EV-U96): the profile put 81 percent of the import in the alphabet check; first paint 3,808 ms to 1,313 ms in the real window.** 1,000 × 50,000 first paint 3.8 s: profile import and tile build before changing anything.

## G. Product work carried over from Milestone 1 and the first plan

Source of the requirements: `prompt_2_update_1.md` (B02 command map and palettes, E01 workspace and provenance, E02 guided pipeline, E03 reports) and the BioEdit inventory `bioedit_modernization_research/02_BIOEDIT_FUNCTIONAL_INVENTORY.md`. The backlog asked that each item has its own acceptance test before work starts; they are written here first and are the tests the work is judged by. Screen-reader testing and the owner's colour check need a person on real hardware and are listed at the end as not work this environment can do.

**G1. BioEdit to Sequence Studio command map** (B02; milestone-checklist D4). A panel *Coming from BioEdit* (Help) and the same names found by the command search.
1. Every row is one of three kinds and says which: a command (its id exists in the command list, and the real window runs it from the row; the command may open a dialog or panel), a gesture in the grid (said in words, with no button), or not offered (with the reason).
2. Every BioEdit function named in a row appears, worded as there, in `02_BIOEDIT_FUNCTIONAL_INVENTORY.md`; no function is invented and no menu text of BioEdit is copied.
3. No row says the result is the same as BioEdit's: the program has not been compared with BioEdit on any function except the identity matrix and a few others that the inventory marks as exercised, and the map says only that a function exists here. Where it is done differently (for example a BioEdit step that changes the file in place and one here that makes a copy) the row says how, in one line.
4. Typing a BioEdit function name in the command search finds the Sequence Studio command.
5. A function of the inventory sections 2 to 5 and 9 that has no row is listed as left out, with the reason, in the test's own list; the test fails if a function is in neither list.

**G2. Saved analysis runs with provenance, stale marking and rerun** (E01). Case schema 6.
1. Every analysis task the program runs on a case keeps a run with the task, the parameters, the revision, the SHA-256 of the exact input rows, the engine name and version where an outside program ran, the warnings, the time it took, the time it was run, and the SHA-256 of the result; the result itself is kept unless it is larger than a stated limit, and then the run says that it was not kept.
2. The kept result read back equals the result that was shown (apart from the time it took).
3. A run is stale when the rows it analysed now have another digest: an edit to one of them makes it stale and the run names which records changed; Undo to the same text makes it current again; an edit to a record the run did not use leaves it current.
4. Rerun adds a new run beside the old one and never replaces it; for the deterministic tasks (composition, identity, ORFs, codon usage, translation, columns, distance trees with a seed) a rerun on unchanged rows gives the same result digest, shown in a test for each task.
5. A case of schema 5 is migrated with a backup, its history is unchanged, and a backup made before this version restores; a backup made after it carries the runs.
6. Runs survive closing and opening the program (real window); a case never shows the runs of another case; Undo and Redo of edits do not change runs.

**G3. Reports with deterministic output** (E03).
1. The same case, revision and options give byte-identical HTML and CSV twice and after a restart; no time of writing is in the file unless the person asks for it (the times of the runs are those stored).
2. By default records appear under aliases (R001, R002 …) and no record name, symbol or file path is in any file; including names or symbols is an explicit option, and a test with distinctive names finds none of them without it.
3. Every number in a table is a stored run's value or is computed from the case by a function named in the methods section; a stale run is labelled stale; warnings of the runs are carried.
4. An independent reader (Python standard library `csv` and `html.parser`, never the program's code) reads the files back and recomputes the record count, lengths, composition and, where the report has one, the identity matrix; they equal the report.
5. The file is written the way every export is (checked before the destination is touched, atomic, never over an existing file, read back).
6. PDF is not part of this item unless it can be produced and checked without a new dependency; if not it is listed as not done.

**G4. Persistent edit sessions** (E02 step 7). Written before the code; item 4 changes the first plan on purpose and says why.
1. After the program is closed and opened, twice in a row, the same tabs are open in the same order, the same tab is active, the tabs that were pinned are pinned, and the side panel that was open is open. A dialog is never reopened. A real-window test closes and opens twice, and once ends the program without closing it (the session was saved when it changed, not only at a normal close).
2. In every tab: selection, scroll position, zoom, hidden and pinned rows, reference row, residue colouring and the unfinished edit are those that were left. The numbers are read from the window (the selection read-out, the scroll position of the grid) and compared with what the test did, never with what the program saved.
3. Search: the kind, the text, case sensitivity, scope, action and replacement text are restored; the matches are searched again on the revision that is open (a hit list from before is never shown); the current match is kept when it still exists. Matches the person had unchecked are not restored, because they belong to one revision; this is said in the known limits.
4. Mode: Navigate stays the default in every tab after a restart (EV-U21, a safety decision of an earlier session: a restart must never land in a mode that writes at once). Review (which refuses every edit) is restored. **Quick edit is never restored.** This is a change of the first plan, which said "mode".
5. Review queue: the pending and deferred items are those that were left; an item that was accepted, rejected or resolved before the restart does not come back; the card shows the item at the restored selection, so the same item is shown.
6. The saved runs of G2 are those that were left, with Current or Stale decided at the revision that is open.
7. A saved tab whose case was removed or cannot be opened is left out with a notice that names it, and the other tabs open. A saved session that cannot be read is ignored: the program starts at the list of cases and says nothing is wrong with the cases.
8. Another profile never sees the tabs of this one.

**G5 and G6: scope fixed after G1 to G4, from what is in the code.** What is there: a case already holds its immutable original, every revision, bookmarks, review items, annotations and (G2) analysis runs; `index.db` holds the list of cases and a `preferences` table that nothing used before G4; a case made from another one records its parent and revision (`derivedFrom`); the Cases list (Switcher) finds a case by its name only; there is no grouping of cases, no saved filter, and no place that says where a case stands in the E02 sequence. Written before the code. Whatever is not in the lists below is **not done** and is listed in the known limits at the end of the step.

**G5. Project workspace** (E01), the smallest part that is real:
1. A *project* is a named set of cases kept at profile level (`index.db`, schema 2; the existing file is backed up before it is changed). A person makes it, names it, adds and removes cases, and gives each member a role from a fixed list (input, reference, trace, derived, other) and, optionally, the one other member it is *associated with*. A case belongs to any number of projects. Removing a case from a project, or deleting the project, never touches the case.
2. Nothing is inferred: a member is there because the person put it there, an association exists because the person made it, and two cases with similar names are never joined. The recorded `derivedFrom` of a case is shown beside its members as a recorded fact, apart from the associations the person made.
3. The Cases list finds a case by the text of its name, its project, its state (needs recovery, original missing, places to review) or whether it is pinned; the same query can be saved under a name (a saved filter, profile level, a limit of 20) and applied again. The filter is run by the application layer on the stored index, so it works the same for a hundred cases as for three, and a case that no longer exists is never listed.
4. Everything survives closing and opening the program, a project survives the removal of a member's case (the member is shown as *not found* and can be removed), and another profile sees none of it. Nothing of a project is in a case, in a backup of a case or in an export.
5. Not part of this item and said so: a bundle that exports several cases with a manifest; sharing with redaction; batch operations beyond opening every member of a project; trees and reports as members (a report file is not a case).

**G6. Guided pipeline** (E02), the smallest part that is real:
1. A *Workflow* panel (side panel, also in the View menu and the command search) shows the seven steps of E02 for the case in the tab. For every step it lists *facts read from the case* (never typed in) and a state: **done** (a recorded outcome exists), **open**, **skipped** (the person said so, with the revision it was said at), or **changed** (it was decided at an earlier revision and the case has changed since, so look again). A person can mark a step done or skipped, and take it back. No step runs by itself, and nothing in the panel changes a base.
2. The facts: step 1 the format the file was read as, the record count, whether the original snapshot still matches its fingerprint and the import notes; step 2 whether measured quality or a trace exists (missing evidence is said in words, never filled in), where it came from and how many reads; step 3 duplicate record names, ambiguous symbols, how many checks were run and how many places are pending or deferred; step 4 whether the case is aligned, the reference row, the number of records; step 5 the saved runs by task and how many are stale (G2); step 6 the files that were written for this case (kind, revision, time) and whether any was written for the revision that is open (G3); step 7 that the tabs and the place are kept (G4).
3. Each step has the existing command that does it (trim, checks, align, analyse, report, export) and the same command is in the normal menus; a test checks that every command named by a step exists in the command list and in a menu.
4. A decision (done or skipped) is part of the case (`pipeline_step`, case schema 7; the case is backed up before it is changed), is not a revision and is untouched by Undo and Redo; it is in a backup of the case and restored with it.
5. Gate E workflow in the real window with a counter of every action a person makes: open a FASTQ-or-FASTA file → inspect → run the checks → decide the review items → align (or open an aligned file) → analyse → write the report → export → close and open the program → the same place. The test records the number of actions and the number of times the person had to leave the window (zero is asserted, not assumed: the test fails if a native dialog other than the file dialogs appears or a second window opens). The written report and export are read back by the independent readers that exist (G3 reader, Biopython for FASTA).
6. Not part of this item and said so: saved workflows or presets with versioned settings, batch processing of many files with isolation of a failing file, a step that runs by itself, and an alignment engine other than the one already in the program.

**Result of G (Linux; the Windows runs are in `windows-validation.md` rows 32 and 33):**

* G1 **DONE (EV-U97, U99)**; G2 **DONE (EV-U98)**; G3 **DONE (EV-U100)**; G4 **DONE (EV-U101)**; G5 **DONE (EV-U103)**; G6 **DONE (EV-U102)**. Every acceptance paragraph above was written before its code; the evidence rows say which checks ran, which mutations were caught and what is not claimed.
* **Changed on purpose against the first plan:** Navigate stays the default after a restart and Quick edit is never restored (G4); the project part is the smallest real one (no bundle with manifest, no sharing with redaction); PDF reports are not offered.
* **Found by the Windows runner (EV-U104):** a refused case or index kept its database handle open. Fixed and covered by a test on Linux; the Windows run of the fix passed unit, `verify:package` and the installer smoke test, and one window test failed in its own set-up (EV-U105, cause not found).
* Not done and not claimed: a screen-reader or user test, a check of the command map by a person who knows BioEdit, the Gate E count made by a person.

**Owner and hardware items, not done here:** screen-reader testing with NVDA and Narrator on Windows; the owner's own check of the colour-blind palette (a numeric check of its contrast and distance exists, `apps/editor/test/palette.test.ts`).

## Order proposed

A (owner side, in parallel with everything), then B1 (data safety), C1, D1, F1, then the rest. B1 changes the case schema and so needs the backup/restore tests of the existing release gates re-run first.
