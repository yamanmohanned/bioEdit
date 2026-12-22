# Journeys, workflow comparison and scope decisions (P0)

All ranking in this file comes from judgment applied to the study's evidence, using the order plane.md P0 prescribes (possible corruption, wrong coordinates and lost history first; then observed frequency, effort saved, severity and confidence). **No usage data exists, so frequency is unknown and every ranking below is provisional.** No scoring weights were invented. Evidence IDs (`EV-nn`) are in [`evidence.md`](evidence.md); locators there.

## 1. Three journeys the study supports

The study ran one-off probes, not recorded user sessions, so each journey is reconstructed from the tests that exercised the steps. Action counts for BioEdit were not recorded and are not estimated here; where a count is given for BioEdit it is a count of *outcomes the study observed*, not of clicks.

### J1. Adjust an alignment by hand, then save it safely
| | |
| --- | --- |
| Initial state | `TD/editing_small.fasta`: three DNA rows, 20 columns, gaps written `-`, opened in BioEdit 7.2.5.0 |
| Goal | Move a block, correct a base, keep the file, be able to go back |
| Actual steps | Open → select block → drag (slide) → type in Edit mode → Ctrl+S (`R07` E3, E7, T-UNDO-01, E13, T-IO-02) |
| Expected | Edits tracked; source protected or the person asked; undo available |
| Observed | Slide kept every residue (E3 PASS) but wrote `~~` into the saved file; `-` is treated as *locked*, so Degap did nothing until gaps were unlocked, and unlocking rewrote `-` as `~` (E4, E5); undo reached 4 of 6 edits and was emptied by saving; Ctrl+S overwrote the opened file silently (EV-02, EV-03, EV-04) |
| Friction | Lock state hidden in characters; short history; no confirmation before overwrite; FASTA *Save As* defaulted to GenBank |
| Worked well (kept) | Direct sliding with fast response; before a save, undo worked for transforms, degap and sort (retest E6, E8, E11, E12, E14) |
| Locators | `R03` §2, §2.1; `R07` §2; `R10` B-05, B-14; `GUI/out_t14…`, `out_t15…`, `out_t17_undo_after_save.fas` |

### J2. Edit a record that carries annotations
| | |
| --- | --- |
| Initial state | `TD/formats_features.gb`: 200 bp circular record with `gene`, `CDS join(10..39,61..120)` and an origin-spanning `join(190..200,1..8)` (synthetic) |
| Goal | Delete one base and keep the annotations correct |
| Actual steps | Open → Edit mode → delete base 5 → save as GenBank (`R07` T-GB-02) |
| Expected | Locations shift by −1, or a warning |
| Observed | Every location unchanged; `LOCUS` still 200 for 199 nt; a `join` pointed past the end; `/translation` not flagged (EV-01). A plain round trip without editing kept topology, features and qualifiers but dropped `DBLINK` and added a `TITLE` line (EV-10) |
| Friction | Annotations are numbers detached from the sequence; the person gets no signal |
| Locators | `R03` §2.2; `R10` B-01; `EV/genbank_edit_check.txt`; `GUI/out_t7_features_after_delete.gb` |

### J3. Hand an alignment to another program in another format
| | |
| --- | --- |
| Initial state | `TD/formats_longtitle.fasta`: one 150-character header, two records named `dup`, unequal lengths; also `TD/formats_symbols.fasta` |
| Goal | Save a copy in a format a tree program reads |
| Actual steps | Open → Save As PHYLIP 4 (`R07` T-FM-05); open odd symbols (T-FM-07); re-save NBRF (T-FM-04) |
| Expected | Warning, or a reversible name map |
| Observed | First name cut to `gi\|123456\|`, duplicates written, short rows padded with `-`, none flagged (EV-08); symbols `* ? ! 1 2 3 X J O Z` and an empty record accepted silently (EV-16); NBRF descriptions replaced (EV-09) |
| Friction | Silent loss at export; no preview of what will change |
| Worked well (kept) | Clustal, NBRF and PHYLIP 4 files opened correctly; LF-only FASTA opened (EV-19, EV-20) |
| Locators | `R06` §2–§4; `R07` §5; `R10` B-07, B-08, B-17; `GUI/out_t12_longtitle.phy`, `out_t11_nbrf_resaved.pir` |

A fourth journey, reviewing a chromatogram and correcting a base call (`R07` T-ABI-01…05), is supported only by synthetic traces and by *screen* observations with no retained image. It is not reconstructed as a journey. It is recorded as a deferred, evidence-led item (§4).

## 2. Workflow comparison (provisional ranking)

"This product" columns come from tests that run here; "BioEdit" columns come from the study. The two were not run on the same machine, so **no timing or speed comparison is made**.

| Rank | Workflow | BioEdit 7.2.5.0 (study) | This product | Recorded outcome, this product | Tests |
| ---: | --- | --- | --- | --- | --- |
| 1 | Keep the original and the work apart | Save overwrites the opened file; one trace byte changed with no prompt (EV-03). Each save overwrote the file and emptied undo: 2 silent effects | Originals immutable (digest kept); every edit is a revision; export writes a new verified file, refuses the original and its aliases | Source digest equal before and after edits and export in every run: A01, F02 (symlink, hard link, private store), walkthrough | A01, F02, F05 |
| 2 | Go back, also after saving | Undo depth 4; emptied by save; 4 of 6 edits reversed (EV-02) | History is a revision tree; undo and redo move the head; restore creates a new revision; export does not touch history | 6 of 6 edits reversed with an export between; reopened case still has its history | A01, replay T-UNDO-01, walkthrough |
| 3 | Keep positions right after an edit | Annotation locations not re-mapped; 5 written values wrong after one deletion (EV-01) | Bookmarks follow edits; one that cannot be followed becomes *unresolved* and keeps its note; both coordinates (alignment column, sequence position) shown | Bookmark at column 8 followed an insertion; became unresolved after deletion | W06, V02, V03 |
| 4 | Know what a file is before it is opened | Odd symbols and empty records accepted silently (EV-16) | Import preview with per-issue record, line and position; unsupported formats named and refused | 8 of 8 unsupported fixtures refused with the format named and the file unchanged; of 14 malformed or unusual inputs in F01, all get a code and message, the 10 refused ones also a next step and no stored case, and 5 name the line | F01, replay |
| 5 | Export without silent loss | PHYLIP: three silent changes in one export (EV-08) | Only aligned FASTA, original copy and a change report are offered; headers kept whole; duplicates flagged, never renamed | A header of over 120 characters kept whole; duplicate names stay as distinct records | F05, replay T-FM-05, W08 |
| 6 | Review many places without reopening dialogs | Many modal dialogs and windows (`R11` §2.3, observed) | One inspector strip; Accept / Modify / Reject / Later; keyboard stops at each | Walkthrough: 42 key presses for open → review → correct → undo/redo → failed save and retry → export, 0 pointer actions, 1 in-app dialog | R01–R06, V01, walkthrough |
| 7 | Recover from a failed save | Not tested in the study (no autosave found, `R09` §8) | The draft and the preview stay on screen; the case is unchanged; one key press repeats the confirm | Injected storage failure: revision unchanged, error shown with the draft kept, retry succeeded without re-typing | F03, walkthrough |

Behaviours of BioEdit that **work and are preserved in spirit**: direct block sliding, anchors (as bookmarks), fast opening of large files (EV-26, to be measured here under P6, not compared).

## 3. The three highest-value changes (provisional)

| # | Change | Why it ranks first (judgment, labelled provisional) | Metric (provisional) | Baseline | Result so far |
| ---: | --- | --- | --- | --- | --- |
| 1 | Immutable originals, edits kept as revisions, history that survives saving | Prevents loss of the only evidence copy and of the ability to undo; both are *corruption or lost history*, the top of the plan's order (EV-02, EV-03) | (a) source SHA-256 unchanged after every operation; (b) edits reversible after an export, as a fraction | BioEdit: source overwritten on save (1 of 1 observed); 4 of 6 edits reversible | This product: unchanged in all runs of A01, F02, walkthrough and the replay; 6 of 6. P6 adds 20 save/reopen cycles |
| 2 | Positions that follow edits and always show both coordinates | Wrong-position edits and stale locations are *wrong coordinates*, second in the plan's order (EV-01, EV-22) | Count of position tests that fail: pointer at a cell centre selects that cell; bookmark follows an insertion; unresolved after a deletion | BioEdit: 5 of 5 written annotation values wrong after one deletion (one run) | This product: 0 failures in V03, W06, V02 at 100% and fractional scaling. Annotations themselves are not implemented, so this is not a like-for-like fix |
| 3 | An import and export path that says what it will do and refuses silent loss | Silent loss in the study was repeated across formats (EV-08, EV-09, EV-10, EV-16) | Invalid or lossy inputs accepted without a visible notice, among the study's own fixtures | BioEdit: 2 of 2 tried (odd symbols; PHYLIP export) accepted silently | This product: 0 of 11 invalid or lossy fixtures accepted silently (8 unsupported formats refused; the odd-symbol file and the `~`-gap file refused with place; the long and duplicate-name file opened with a notice). The 13 replayed fixtures also include 2 valid files that open as written |

Why these and not, for example, a new aligner or BLAST: nothing in the study shows a repeated need for them in this release's scope, EV-05 and EV-07 are defects of *engines* this offline release does not carry, and the plan places corruption and lost history first.

## 4. Compatibility table: every behaviour met in the study

Scope decisions for what the study encountered, including what this release does not do. "Not in release" means there is no corresponding feature; opening such a file names its format and leaves it unchanged.

| Behaviour (study ID) | Decision | In this product |
| --- | --- | --- |
| Open FASTA, wrapped lines, LF or CRLF (T-IO-01, T-FM-08) | preserve | Import preview, line-ending record; F01, F05 |
| Byte-identical round trip (T-IO-03) | preserve | Original-copy export; F05, replay |
| Slide a block (E3, E7) | preserve | `slide` operation with preview; W05 |
| Type, insert, overwrite, delete symbols | preserve | Previewed operations; A01, W04 |
| Insert or close gaps in several rows, insert a block of rows | new need from the plan | Select rows and press Space, or *Gaps* menu; Ctrl+Shift+V for text rows; one revision, shown first (EV-U43) |
| Lock gaps / unlock gaps / `~` as gap (E4, E5, E10) | deliberately differ | One gap symbol; no lock state in characters; files that use `~` or `.` are refused with an explanation, not converted (replay) |
| Degap | simplify | Remove columns that are all gaps only (`removeGapColumns`) |
| Undo, redo, depth (T-UNDO-01, E13) | repair | Revision tree, unlimited, persistent; A01 |
| Save and Save As to the source (T-IO-02) | deliberately differ | Export to a new path only; F02 |
| Sort by title, reorder rows (E8) | preserve | `moveRecord` (drag in Quick edit, Alt+Shift+Up/Down) and `sortRecords` (Ctrl+Alt+S: name in natural order, file order, length, gaps, ambiguity codes, identity to a reference); one revision each, Undo restores the order (EV-U24, EV-U37); hide rows or show only a few by name, length, gaps, ambiguity codes or identity to a reference (Ctrl+Alt+J, view only, EV-U40); tint residues by group and step through the stretches (Ctrl+Alt+Q, Ctrl+F9, view only, EV-U41) |
| Rename sequences | preserve | `renameRecord`; duplicate names allowed, internal IDs distinct (W02) |
| Anchors (help, untested) | preserve the idea | Bookmarks (W06); locks and groups deferred |
| Grab & Drag, right-click gap operations (not tested) | defer | Insert/Gaps/Slide modes exist; pointer drag editing not built |
| Consensus (E2), identity matrix (E1) | defer | Reference differences list only (W03); any identity figure must name its definition |
| Complement, reverse complement, DNA↔RNA (T-NA-01…03) | defer | Not in release; study results and `TD/check_transforms.py` remain the oracle |
| Translation (T-TR-01…03) | defer | Not in release |
| Restriction mapping (T-RS-01…03, B-12) | defer | Not in release |
| Pairwise alignment (T-PW-01…09, B-02) | defer | Not in release; `TD/pairwise*.fasta` and `check_pairwise.py` become tests when one is added |
| ClustalW, CAP, DNADist, Neighbor (T-CW, T-CAP, T-PH) | defer | Not in release; third-party programs are not bundled (EV-30) |
| BLAST local and Internet (T-BL, B-06, B-11, B-15) | defer | Not in release; the product makes no network requests (network test) |
| Plasmid map (T-PL-01) | defer | Not in release |
| Shading, conservation, strength-of-alignment views (`R03` §4, untested) | defer | Not in release; dim-matching against a reference exists |
| Search | preserve | Search panel with both coordinates; W02 |
| Batch open | new need from the plan | Batch dialog, stoppable; W07 |
| GenBank | sequence import | Opens the sequences; annotations named as not carried; original kept byte for byte (format matrix) |
| Annotation export (GenBank, EMBL, GFF3) | new need from the plan | *Export* menu or palette: the features of the opening file and of attached GFF3 files, carried to the revision on screen, written with the sequences (GFF3 also without); what was left out is named in the result; the file is read back and compared (EV-U39, EV-U42) |
| Annotation editing | new need from the plan | *Annotated features* panel, Ctrl+Alt+N / Ctrl+Alt+I, a double-click on a feature in the track: add, change, delete and put back features (key, location, qualifiers) of the opening file, of an attached GFF3 file or made here; each change is previewed, is one revision, and is written by the exports; the files are not changed (EV-U44) |
| NBRF | defer | Named and refused; see the format matrix in the handoff (EMBL now opens as sequences, like GenBank; MSF now opens, EV-U55) |
| FASTQ | trimming tool, viewer, base editing, case with quality, compressed files, paired files, removing reads, trimming and removing reads by measured quality on a case (EV-U66, EV-U71, EV-U75, EV-U76 to EV-U80) | Opened in the viewer (a `.fastq.gz` opens the same way); *Open trimmed reads as a case* keeps each base's measured quality in the case through edits, Undo, Redo and restart; *Trim the reads by quality…* and *Remove reads by quality, length or N…* change the case by its measured quality (a read with a base of unknown quality is not judged); *Remove the selected records…* takes reads out of the case as one revision that Undo brings back with their quality; *Export → FASTQ reads, with quality* writes it back (compressed when the name ends in `.gz`); two files of a pair are trimmed and saved together in the trimming tool |
| ABIF, SCF traces (T-ABI, T-SCF, B-03, B-04, B-13) | read-only viewer | Opened for viewing only; SCF checked against the format description, not against real files; no trace is invented |
| `.bio` project, XML, `.pmd` | investigate | Not analysed in the study; no sample |
| Audible readout, printing, figure export, scripts, taxonomy, matrix plotter, PCR/Tm (untested) | defer | Not in release |
| Install-folder and `C:\Windows` writes (B-15, B-16) | repair | Per-user profile only |
