# Known limits and unverified claims

Each item is a limit of this release or something that was **not tested**. Nothing here is hidden elsewhere.

## Not verified

- **Windows.** The program was built, packaged, tested (unit 933 passed, real-window e2e 261 passed) and its installer installed,
  upgraded and uninstalled on a GitHub-hosted `windows-2022` runner (`windows-validation.md`). That runner has no real monitor, no
  per-monitor DPI scaling, no UNC share, no FAT/exFAT drive and no antivirus filter, and its display tops out at 1920x1080, so those
  cases (W1 to W7, W9) are **not verified**. A program folder named with Arabic letters runs (a defect in the page check was found and fixed); a build from a checkout whose path has
  non-English letters is not verified (`scripts/build.mjs`, `scripts/package.mjs` use `fs.cpSync`, which garbled such a destination in a test). No code signing (no certificate exists). The owner's "changes not
  immediately visible" report is not reproduced and not claimed fixed. Do not call the program Windows-verified.
- **Performance on a real workstation.** All numbers in `benchmarks.md` come from the container. They are not a statement about
  any other machine, and not a comparison with BioEdit: no equivalent baseline run exists (the study's BioEdit numbers come from
  a different machine and operating system and are quoted only for reference).
- **BioEdit findings.** None was re-run (BioEdit is a 32-bit Windows program). Study findings are *Reported* or *Documented*,
  never *Reproduced*; the study kept no screenshots; only 7.2.5.0 was studied. Evidence gate E01 is **PARTIAL** (`evidence.md`).
- **Screen readers** and other assistive technology were not tested. Keyboard operation, contrast in both themes, 200% text and
  125% scaling were (V01–V05, `design-review.md`, `walkthrough.md`).
- **Unprivileged Linux users** with Chromium's sandbox, macOS, and installation on a clean machine other than the container.
- **Real trace files.** ABI (AB1) and SCF files open in a read-only viewer. AB1 was compared with Biopython on real instrument files. SCF was compared with Staden io_lib on four real files (versions 2.00 and 3.00, 2-byte samples; EV-U72); 1-byte samples, version 3.10 and non-zero clip points are verified only with synthetic files, and the provenance of the four files (instrument or not) is not stated by their source.
- **AI assistance.** There is no trained model. "Review places in this case" runs deterministic checks (ambiguous symbols,
  repeated names, names with edge spaces, bookmarks that lost their place). A scripted test provider exists only in the test
  build to exercise failure handling (R05); it is not part of the packaged program and is never a model.
- **Backups across versions.** Only backups made by this version were restored.

## Behaviour limits

- **Stop is not offered for every long task.** Reading a file for import, the batch check, pairwise alignment, the built-in
  multiple alignment, MAFFT, the bulk replace preview and its confirmation, and export show progress and a Stop button (EV-U48,
  EV-U60). A stop heard before the write leaves nothing written; once the write has started (the point of no return of a bulk
  replace or an export) Stop is refused and the finished result is reported. Stopping a batch that is opening files keeps the
  cases already made and lists the rest as not processed. The identity matrix, distance trees (bootstrap) and BLAST+ also show progress and Stop (EV-U73).
  The other analysis tasks (composition, column statistics, translation, codon usage, ORFs) have neither; profiled on 10 Mb of random
  sequence or a 200 × 20,000 alignment they take 0.3 s, 0.3 s, 0.8 s, 0.2 s and 3.1 s here, so Stop was judged not worth its cost. A single
  pair of very long rows (tens of millions of columns) cannot be interrupted inside the pair, only between pairs. The bulk planner is fast (1.5 million edits in about 0.8 s here), so Stop there is
  tested at the service level, not by a real-window click. A 48 MiB, 1,000 × 50,000 alignment takes about 4 s to preview and about 6 s to first paint here.
- **Windows file systems are covered by simulation only.** Retry of locked files, the copy fallback where hard links do not exist,
  and case-insensitive path protection are tested with injected platform calls, not on a real Windows machine (EV-U49, `windows-validation.md`).
- **Key waiting.** In Quick edit the keys Enter, F2, Escape, Insert, Delete, Backspace and Space wait for edits still being written
  (up to 10 s) so they are never applied out of order (EV-U45).
- **Rows** are moved one at a time (Alt+Shift+Up/Down, the "Move row" form, or dragging a name in Quick edit) and sorted
  by one key at a time with *Sort rows* (Ctrl+Alt+S: name, order in the file, length, share of gaps, ambiguity codes,
  identity to a reference). A sort is one revision that Undo takes back.
- **Residue groups** (*Residue groups*, Ctrl+Alt+Q; Ctrl+F9 and Ctrl+Shift+F9 walk the stretches) tint the grid by a
  fixed list of six groupings: purine or pyrimidine, strong or weak pairing and amino or keto for DNA and RNA; side-chain
  chemistry, hydropathy and charge near pH 7 for protein. They are a view: no revision is written and exports are
  unchanged. The memberships are conventions, not measurements (histidine and tryptophan are the two residues that
  published schemes place differently, and the panel states the choice); an ambiguity code counts in a group only when
  every residue it can stand for is in it; "any letters" cases have no groups; groups cannot be defined by the user; the
  source strip, the compare views, the text view and exports are not tinted; colour is the only visual cue between groups
  (the panel and the announced cell text name them); the walk follows one row.
- **Hidden rows** (*Filter rows…*, Ctrl+Alt+J; Ctrl+Alt+K hides the selected rows, Ctrl+Alt+O shows only them, Ctrl+Alt+U
  shows all) are a view setting: no revision is written and the records stay in the case, in every export, in Find and
  replace, in analysis and in changes that apply to all records, so hiding a row does not protect it (use *Lock the selected
  range* for that). A filter is applied once, to the records at that moment, and is not re-evaluated after edits; a new
  filter replaces the old one; the conditions are name, length, share of gaps, ambiguity codes and identity to a
  reference. A multi-row paste is refused when it would also write into a hidden record; a block copies only its shown
  rows; whatever selects a hidden record (Go to, a search match, a bookmark) shows it again. Find, the review list and the
  overview strip still count hidden records. More than 50,000 hidden records are used until the case is closed and are not
  stored with it.
- **The feature track** (Ctrl+Alt+T) draws the features of the selected record above the grid, aligned with the columns, from the
  file the case was opened from, from attached GFF3 files and from features made here. Hover names a feature, a click selects the
  columns of the part under the pointer, a double-click opens it for editing, and the active cell's spoken text names the features over it. It never draws `source`
  features, shows six rows at most (the rest are counted in the label, and all are in *Annotated features*), draws only
  features that have a place in the revision (the others are counted as "not placed"), and draws nothing for a moment after an
  edit while the new places are read, rather than showing a feature where it used to be. A join is drawn as parts with a line
  across the gap; a feature edited inside has a dashed outline. Features of other records are not shown at the same time.
- **Annotation editing** (Ctrl+Alt+N, Ctrl+Alt+I, the Annotated features panel) changes the annotation of the case, never the file it
  came from. Each change is one revision. The location text you write counts positions of the record without gaps in the revision
  on screen and is carried through later sequence edits like a location read from a file; a location with an uncertain end
  `(a.b)`, a remote record `ACC:1..5` or a feature that lost an end symbol to an edit is shown as not placed, and a new location
  must be written for it. A `/translation` is kept as written and is not recomputed from the sequence or the location. The strand
  is changed only through the location text (the *Other strand* button adds or removes `complement`). A feature of an attached
  GFF3 file shows its source, score and phase as qualifiers; once it is edited the GFF3 export writes columns 2, 6 and 8 as `.`
  (a CDS phase is worked out from `/codon_start`) and those qualifiers as attributes. There are no bulk edits (many features at once), no drag handles
  on the track, no copy of features between records or cases, and a derived case (alignment, unaligned copy) starts without the
  annotation edits of its source. Detaching an attached GFF3 file takes its features out of the annotation, and the edits tied to them stop applying for good (they stay in the history; attaching the file again makes a new attachment). Restoring an
  earlier revision keeps the annotation edits made since: restore changes the sequence back, not the annotation. Undo goes
  back one change at a time. A deleted feature of a file is listed under *deleted here* so it can be put back; one made here is
  gone for good except through Undo.
- **Pinned rows** (Ctrl+Alt+P, the View menu, or the "×" on the row) keep up to six records above the grid while it scrolls.
  The strip is at most 30% of the window height and scrolls beyond that; on a small window a few pinned rows leave little
  room for the grid, so unpin what is not needed. Pinning is part of the view, stored with the case, never exported.
- **Large text on a small window.** At 200% text on a 768 px high window only two rows of the sequence fit while the review pane
  is open; collapse the pane with its toggle. At 911 × 512 (150% display scale) the grid is small when a panel is docked.
- **Bookmark anchors** are mapped through edits when the edit is made; an anchor that became `unresolved` stays so after undo.
  It keeps its last column and never changes a sequence.
- **GenBank and EMBL export** writes the sequence of the revision on screen with the features that still have a place there.
  A feature that lost an end symbol, an unreadable location, a key longer than 15 characters or an uncertain position `(a.b)`
  moved by an edit is left out and named in the result, never trimmed or guessed. A feature edited inside loses its
  `/translation` and gets a note. ACCESSION and VERSION are written only for a record that is still the imported one. RNA
  (`u`), an unspecified alphabet and, for EMBL, protein are refused. The files are not ready to submit to a sequence database:
  no `source` feature is added and nothing checks vocabularies or taxonomy. Across formats only the organism is carried from the
  header. The modern EMBL `ID` line is written even when the opened file used the old one.
- **GFF3 export** (*Export → GFF3 file, with features and sequences*, or *annotation only, no sequences*) writes the features of the
  revision on screen at the places the feature view gives them, one line per part. A feature with no place, an unreadable location,
  a part on another sequence, an uncertain position `(a.b)` or parts on both strands is left out and named. Types are the file's or
  the GenBank key, not Sequence Ontology terms. A CDS phase is worked out from `/codon_start` and the part lengths; a GFF3 feature
  keeps its own. GFF3 has no open ends, flags or `order()`: they are written as NCBI writes them (`partial=true` with
  `start_range`/`end_range`, `tag=true`, a join) and counted in the result. Parts that are not ascending on `+` (or descending on
  `-`), such as a join across the origin, are written in ascending order, so their order is lost (7 of 553 features of the real
  test files); the export result says how many features this affected. The topology of a circular record is carried only on a feature that spans it (`Is_circular=true`). No `Parent`
  links are made. A position held in `Target`, `Gap`, `start_range` or `end_range` of an imported GFF3 feature is not
  recomputed after an edit. Protein cases are refused. An attribute word with no `=` in an imported file is skipped on import
  (named there), so it is not exported. BCBio-GFF 0.7.1 cannot read an empty attribute column or a sequence named `.`: a feature
  with no qualifier gets an `ID`, and a record named `.` is called `record` plus its number.
- **Block operations** (Space with rows selected, *Gaps → Insert gaps at the selection (every selected row)…*, *Close the gaps under the selection…*, a Ctrl+Shift+V of several rows) act on consecutive records, are always shown first and are one revision. The two gap operations need an aligned case. *Use gaps to the right* refuses the whole block when one row has too little room and names that row; *Widen the alignment* pads every other row at its right end, so the new columns can be all gaps (the preview says so) and a later *Remove all-gap columns* takes them out. Closing gaps moves the tail of each selected row left and pads its right end, so the columns to the right of the closed gaps change for those rows only. Gap-only changes carry no sequence edit: bookmarks and features keep their residues and a bookmark column follows only the added columns. A block that includes a hidden row is refused. Rows cannot yet be deleted, filled or typed over as one block edit; there is no block insert of a pasted name or FASTA record.
- **Export rollback** keeps the old destination as a hard link while the new file is checked, and falls back to a copy on drives
  without hard links. The fallback is tested only through a fault-injection seam, not on such a drive.
- **End-to-end and package tests need a large virtual screen** on a headless machine:
  `xvfb-run -a -s "-screen 0 2560x1440x24" pnpm test:e2e`. The default screen gives environment failures. Rebuild first.
- **Draft recovery** keeps one draft per case: the text typed, the mode and the target selection. A draft with nothing typed is
  not kept. A draft saved against a selection that no longer exists is dropped.
- **Export** always writes one line per sequence with LF line endings; the exact original bytes are available only through
  "Export a copy of the original".
- **Restoring a backup** adds a case; it never replaces an existing one. A backup of a case that still exists is restored as a
  second case named "… (restored)".
- **Single profile, no network, no updates.** There is no auto-update, telemetry, crash upload or sync, by design.
- **One FASTA dialect.** A single gap symbol `-`; other gap spellings are refused, not converted.
- **Lint.** ESLint is not used because `typescript-eslint` does not support TypeScript 7.1; the compiler's strict flags and
  `scripts/lint.mjs` replace it.
- **Packaging.** The program runs from `resources/app` as plain files (no asar archive). The Linux folder is 302 MB, almost all
  of it the Electron runtime.

## Why these are acceptable for this release

None of them can change the content of an original, lose a committed revision, or make a change without a preview and a
confirmation. The ones that affect a person's work (Stop for the analysis tasks that still have none, lazy bookmark anchors) are the first
items in the next step list in `handoff.md`.
- **Locked ranges** (Ctrl+Alt+L) refuse every change of the program that would remove, replace or insert inside them (Find and replace, Quick edit, block edits, paste, new gap columns), naming the columns. Text inserted at the left edge counts as inside; at the right edge it is outside. Undo and redo are not blocked and can change locked text. A lock whose place could not be worked out after an undo is treated as covering its whole record until it is removed in the Protected ranges panel. A caution range never blocks a single edit; it asks for an acknowledgment in Find and replace only.
- **Second view of the grid** (Ctrl+Alt+Y): two panes of the same alignment with linked columns and independent rows. It is not remembered when the program is closed, it has no overview strip, pinned rows or feature track of its own (they stay above the first pane), and a three-pane reference/current/comparison layout is not built. In a small window (1366 x 768) each pane shows four to five rows; the review pane takes less height while the second view is open, and the divider can be moved.
- **BLAST+.** The search runs only with BLAST+ programs the person installs (2.9.0 or newer); the package contains none and there is no
  remote search. It was validated on Linux with BLAST+ 2.12.0 and on a hosted Windows runner with BLAST+ 2.16.0 (EV-U74); on Windows a database path with non-ASCII letters is refused (not tested there), and no real Windows machine was used. A result belongs to one revision and is marked stale after an edit. The database
  check compares file sizes and does not detect corruption inside a file of the right size.
- **Trees.** Distance trees only (neighbour joining, UPGMA): not maximum likelihood, not Bayesian. The bootstrap resamples columns of one alignment; its percentages say how stable a split is under resampling, not whether it is true. Equal distances can be merged in a different order by other programs. The Newick reader reads the first tree of a file and shows inner-node numbers as written (it cannot know whether they are shares or percentages). Quoted names are written back with Newick quoting; underscores are not turned into spaces.
- **FASTQ editing in the viewer.** Edits made in the FASTQ viewer are held there only (not stored between sessions); to keep edits, open the reads as a case (next entry). A changed or added base has no measured quality and the edited file cannot be written until the person declares a quality for such bases; that value is a declaration and is recorded as one. Source layouts with wrapped lines or a repeated read name after `+` are written in the plain four-line form. Reads cannot be emptied; reads over 5,000 bases are not editable in the window.
- **FASTQ reads as a case (Milestone 3, B1).** *Open trimmed reads as a case* stores the quality the instrument measured (one byte per base, Phred 0 to 93, case schema version 5) next to the sequences, so edits persist and Undo, Redo, restore points and branches each have their own quality. What it does not do: (1) quality is derived from the edit log, never estimated, and a base that an edit changed, or a base added by an edit, has **unknown** quality; putting the measured base back makes the measured value come back; text replaced by text of another length gives unknown quality to the new bases and drops the old ones (which base became which is not guessed); (2) *Restore this revision* adds a new revision, and a base that it has to bring back after it was deleted is a new base again with unknown quality (Undo and Redo, which only move along the history, keep the measured value); (3) copies made from a case (ungapped copy, alignment copy, a case made from a hit) do **not** carry quality, and a case made from FASTA or any other format holds none; (4) the quality is shown in the Inspector for the selected base and as a count for the read, not as a strip in the grid, and two operations use it since B3 (trim by quality, remove reads by quality, length or N: the next entries); (5) a whole read can be removed (B2, next entry); (6) *Export → FASTQ reads, with quality* writes the plain four-line form, the first word of a record's name as the read name and the rest as its description, in the encoding the reads came with, bases only (gaps are left out and counted in the notes), and stops when a base has unknown quality unless a quality is declared (recorded in the notes as declared, not measured); reads that trimming dropped before the case was made are not in the case and not in the export, and a read that trimming cut carries "[trimmed to bases a-b of n]" in its description; reads with a "-" among their bases are refused when opening as a case (a gap is not a base), unless trimming cuts it off; (7) a case holds at most the 200,000 reads the trimming tool opens, and 1 byte per base is added to the case file (a backup of the case includes it).
- **Compressed FASTQ, paired FASTQ files and removing records (Milestone 3, B2).** *Compressed files:* a `.gz` file is recognised by its first bytes, not by its name, and is opened like the plain file everywhere FASTQ is opened (viewer, trimming tool, case). The file on disk may be 256 MB at most and may expand to 256 MB of text at most; a file that expands further is refused before it is held in memory. A file made of several gzip members (as BGZF is) is read as one text. A file that is cut short, has data after its end, or does not match its checksum is refused with the reason and nothing is made. Trailing zero bytes after the last member are ignored (some tools pad files so). The size and SHA-256 shown are those of the file on disk; the size of the expanded text is shown next to them. A name ending in `.gz` is **written compressed** by the trimmed-reads save, the paired save and *Export → FASTQ reads, with quality*, and every written file is read back by expanding it and comparing with the text that was meant; the compressed bytes themselves depend on the zlib build (level 6) and are not promised to be the same on every machine, so compare the expanded text. Other compression formats (bzip2, xz, zstd), a gzip file that does not hold FASTQ, and compressed output for other formats (FASTA, GenBank and so on) are not handled. *Paired files:* two FASTQ files are trimmed and saved together from the trimming tool (*Paired reads: the other file holds the second read of each pair*; both files must be open in the program); the files must hold the same reads in the same order, mate 1 then mate 2 (names are compared without a `/1` or `/2` ending, or without the Casava `1:`/`2:` description; a mix of numbered and unnumbered names is refused), and a count or name mismatch is refused naming the first read that differs, with nothing written. A read whose mate is dropped by the filters is dropped too, so both files keep the same reads; the report says how many reads each file lost and how many only because of their mate. The two result files are new files (never over either source or over each other, and if the second cannot be written the first is removed again). What is not done: a pair cannot be opened as one case (a case holds one set of reads), interleaved files are not recognised as a pair, and orphan or singleton files are not written. *Removing records:* *Remove the selected records…* (the command palette, or the buttons of the View panel) takes whole records out of **any** case as one revision; the dialog names the records and their size, a case keeps at least one record, a record with a locked range is refused naming it, and Undo, Redo, restore points and a backup bring the records back with their names, symbols, place in the list and (in a case made from FASTQ) measured quality. Removing is not deleting a file: the files the case was opened from are never touched. A removed record's bookmarks show as unresolved while it is out and return with it, its annotation is not shown while it is out and returns with it, and a review item on it is shown as out of date by the check that handles any item whose place cannot be found (that path was not exercised by a separate test). *Restore this revision* works across a removal (the records that differ are replaced as one change). The case schema number did not change (a removal is a new kind of change in the history, not a new table), so an older program version is not stopped by a version check: by reading the old code it cannot replay a case that holds a removal and fails instead of showing other content, but that was not tried with an older build. Do not open a case that has had records removed with an older version. Records cannot be added to a case after it is made (merging cases is not offered).
- **Trimming and removing reads by measured quality (Milestone 3, B3).** In a case made from FASTQ reads, *Trim the reads by quality…* (View panel and command palette) cuts low-quality ends and, if asked, the first low-quality stretch, with the rules and code of the FASTQ trimming tool (equal to cutadapt, EV-U66, EV-U79); *Remove reads by quality, length or N…* removes the reads that fail any rule that is on (mean of the Phred values below a number, shorter than a length, more than a number of N). What it does not do: (1) **a base whose quality is not known (an edit changed or added it) is never given a quality. A read with such a base is not judged by quality: it is counted as not judged, named in the report and left as it is; the length and N rules apply to it all the same. This policy was confirmed by the owner on 2026-12-22 (the alternative, judging such reads on their measured bases alone, was offered and not chosen)**; (2) a read that a cut would leave without a base is left as it is and counted (a record cannot be empty); remove it with the second command; (3) both commands need a case of separate reads without gaps (an aligned case, or a read with a gap, is refused, and the removal by mean quality needs the case to hold quality); (4) the cuts are worked out on the revision on screen when the preview is made; if the case changes before *Apply*, the request is refused as out of date and nothing is written; (5) each is one revision with its reason in the history, so the change report lists each cut read and the removed reads; (6) *Restore this revision* across a trim brings the cut bases back as new bases with unknown quality (Undo and Redo keep the measured value, as before); (7) the cut of a read that is trimmed twice is two revisions, and a locked range stops a cut that would remove a base of it; (8) up to 200,000 reads (the size of a case from FASTQ reads); a run on 200,000 reads of 100 bases took seconds on the machine it was tried on, which is a single measurement and not part of the benchmark file.
- **FASTQ files written by the program, read back by Biopython (Milestone 3, B4, EV-U80).** The four writers (the trimming save, the paired save, the edit save, the export of a case; plain or gzip) were read back by Biopython 1.89 and by a byte-level check on the 9 real files of Biopython's tests and on real Illumina reads (a MiSeq run of 96,255 pairs, CC-BY 4.0, Zenodo record 8303276, and a NextSeq pair of 100 reads, MIT, nf-core test data) and compared with the source, cutadapt 5.2 or index arithmetic; all equal. What this does not show: the read files are two small samples of one MiSeq run and one NextSeq run, not a survey of instruments or of kits, and there is no Nanopore or PacBio file; the files are not in the repository (`real-data-validation.md` has the address, licence and SHA-256), and the tests that need them are skipped without them, so the Windows runner runs only the data-free speed test of this step; Biopython and the byte check are two readers, and another tool may be stricter or looser. A defect found with this data is fixed: writing a case of about 100,000 reads as FASTQ took 40 to 50 s for each write (opening it and writing it twice now takes about 20 s in all); a case of 200,000 reads, the largest, was not timed again after the fix.
