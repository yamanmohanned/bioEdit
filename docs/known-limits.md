# Known limits and unverified claims

Each item is a limit of this release or something that was **not tested**. Nothing here is hidden elsewhere.

## Not verified

- **Windows.** The product is designed Windows-first, but every build, test and benchmark ran on Linux x64 in a container under
  Xvfb with software rendering. No Windows build, no Windows installer, no code signing (no certificate exists), no
  file-association registry entries. **Windows runtime validation is pending.** Do not call it Windows-verified.
  `.github/workflows/windows-portable.yml` is prepared (manual start only) and has never been run.
- **Performance on a real workstation.** All numbers in `benchmarks.md` come from the container. They are not a statement about
  any other machine, and not a comparison with BioEdit: no equivalent baseline run exists (the study's BioEdit numbers come from
  a different machine and operating system and are quoted only for reference).
- **BioEdit findings.** None was re-run (BioEdit is a 32-bit Windows program). Study findings are *Reported* or *Documented*,
  never *Reproduced*; the study kept no screenshots; only 7.2.5.0 was studied. Evidence gate E01 is **PARTIAL** (`evidence.md`).
- **Screen readers** and other assistive technology were not tested. Keyboard operation, contrast in both themes, 200% text and
  125% scaling were (V01–V05, `design-review.md`, `walkthrough.md`).
- **Unprivileged Linux users** with Chromium's sandbox, macOS, and installation on a clean machine other than the container.
- **Real trace files.** ABI (AB1) and SCF files open in a read-only viewer. AB1 was compared with Biopython on real instrument files; SCF was not (no independent reader or real SCF file available), so it is verified against the format description only.
- **AI assistance.** There is no trained model. "Review places in this case" runs deterministic checks (ambiguous symbols,
  repeated names, names with edge spaces, bookmarks that lost their place). A scripted test provider exists only in the test
  build to exercise failure handling (R05); it is not part of the packaged program and is never a model.
- **Backups across versions.** Only backups made by this version were restored.

## Behaviour limits

- **No Cancel control while a file is being read.** The parsing worker can be cancelled and is tested; the window does not
  offer the button. A 48 MiB, 1,000 × 50,000 alignment takes about 4 s to preview and about 6 s to first paint here.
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
- **MSF and Stockholm files** (EV-U45). MSF export needs an aligned case of DNA, RNA or protein (the file states `Type: N` or `Type: P`) and
  writes every gap as `.`, the MSF spelling; it is read back as `-`. Each sequence carries its GCG checksum, recomputed from the file when the
  export is checked. The whole-file `Check:` in the header is written as 0: its definition could not be confirmed, so no value is claimed (programs
  that read the file, Biopython among them, do not use it). MSF import refuses a header whose column count disagrees with the sequences, as
  Biopython does, and does not pad rows that are shorter than the header (Biopython does): such a file opens as unaligned records. `.` and `~`
  are accepted as gaps only in MSF (`~` at the ends of a row means missing data and is read as a gap); sequence weights are not kept; a file
  holding several alignments is not read. Stockholm export writes sequences only (no `#=GF`, `#=GS` or `#=GC` annotation, none is read into the case), one
  line per sequence however wide the alignment, and refuses names that start with `#` or are `//`. A Stockholm file that uses `.` for gaps is still
  refused by the usual gap check, as before. Nothing here was checked against a file written by GCG's own programs.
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
  test files). The topology of a circular record is carried only on a feature that spans it (`Is_circular=true`). No `Parent`
  links are made. A position held in `Target`, `Gap`, `start_range` or `end_range` of an imported GFF3 feature is not
  recomputed after an edit. Protein cases are refused. An attribute word with no `=` in an imported file is skipped on import
  (named there), so it is not exported. BCBio-GFF 0.7.1 cannot read an empty attribute column or a sequence named `.`: a feature
  with no qualifier gets an `ID`, and a record named `.` is called `record` plus its number.
- **Block operations** (Space with rows selected, *Gaps → Insert gaps at the selection (every selected row)…*, *Close the gaps under the selection…*, a Ctrl+Shift+V of several rows) act on consecutive records, are always shown first and are one revision. The two gap operations need an aligned case. *Use gaps to the right* refuses the whole block when one row has too little room and names that row; *Widen the alignment* pads every other row at its right end, so the new columns can be all gaps (the preview says so) and a later *Remove all-gap columns* takes them out. Closing gaps moves the tail of each selected row left and pads its right end, so the columns to the right of the closed gaps change for those rows only. Gap-only changes carry no sequence edit: bookmarks and features keep their residues and a bookmark column follows only the added columns. A block that includes a hidden row is refused. There is no block insert of a pasted name or FASTA record.
- **Block delete and fill (EV-U46)**: with several rows selected, Delete removes the symbols under the block and a typed letter (or *Fill the selection with one symbol…*) replaces them with one symbol; both are always shown first and are one revision. Delete asks how the alignment adapts: *leave gaps* changes nothing else; *close up* moves the rest of each selected row left and adds the same number of gaps at its right end, so rows outside the block keep their columns and no longer line up with the shifted rows to the right of the block (the preview says so); *remove the columns* is allowed only when every row outside the block holds only gaps there, and then the width shrinks. A block row that holds only gaps there is left as it is by *leave gaps* and moves with the others under *close up*; a block with no symbol at all is refused, and so is a deletion that would leave a record without a symbol (the row is named). A fill uses the symbol exactly as typed: it does not follow the case of the symbol it replaces, so a soft-masked (lower-case) stretch becomes upper case unless a lower-case symbol is typed (the preview counts them). Gaps under a fill stay gaps unless *Fill the gaps too* is chosen, which makes those sequences longer. In an unaligned case a row shorter than the block is only changed where it has symbols. The rows must be consecutive and all shown (a block over a hidden row is refused); there is no block cut, and no fill with a gap (use Delete, *leave gaps*).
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
confirmation. The ones that affect a person's work (Cancel while reading a very large file, lazy bookmark anchors) are the first
items in the next step list in `handoff.md`.
