# 03 — Sequence Editing Analysis

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Evidence: `evidence/editing_tests.txt` (E1–E14), `evidence/genbank_edit_check.txt`, `evidence/gui_outputs/`, report 07.

## 1. Editing model

| Aspect | Behaviour | Class |
|---|---|---|
| Storage | The whole alignment is held in memory as rows of characters | VERIFIED (help), OBSERVED |
| Gaps | Ordinary characters in the row. `-` = **locked** gap; `~` and `.` = unlocked gap | VERIFIED (help + E3–E6) |
| Coordinates | Annotations are stored as numbers and are **not** re-mapped when residues are inserted or deleted | VERIFIED (report 07, T-GB-02) |
| History | Undo/redo stack, default depth 4; **saving empties it** | OBSERVED |
| Original file | No protected original: Save writes over the opened file | OBSERVED |
| Change record | None: no log of what was changed, when, or by which operation | INFERRED (no such feature in menus or help) |

Three interaction modes exist: **Select/Slide** (default), **Edit** (insert or overwrite typing) and **Grab & Drag** (move one residue).

```mermaid
stateDiagram-v2
  [*] --> Loaded: open file
  Loaded --> Edited: slide / type / gap edit / menu command
  Edited --> Loaded: Undo (max 4 by default)
  Edited --> Overwritten: Ctrl+S (no prompt)
  note right of Overwritten
    Undo history is empty here
  end note
```

## 2. Exact operations and their effect on data

| Operation | Effect on the data | Undo | Evidence |
|---|---|---|---|
| Drag selected residues (slide) | Moves the block; consumes unlocked gaps ahead and opens new ones behind; Shift moves everything downstream | Yes, until save | E3, E7, E13; help |
| Slide that pads the row start | Writes `~~` into the row **and into the saved FASTA** | — | E3 |
| Typing / Delete in Edit mode | Inserts, overwrites or removes residues; features unchanged | Yes (≤4) | T-GB-02, T-UNDO-01 |
| Lock gaps | Rewrites gap characters to `-` | Yes | E10, E14; help |
| Unlock gaps | Rewrites every `-` to `~` in the data | Offered; reversal not checked | E5, E11 |
| Degap | Removes only unlocked gaps in selected rows | Yes | E4, E6, E11 |
| Reverse complement / complement | Replaces the residues | Yes | T-NA-01/02, E12 |
| DNA→RNA / RNA→DNA | Replaces T↔U | Yes (DNA→RNA checked) | T-NA-03, E12 |
| Sort by title | Reorders rows | Yes; earlier history kept | E8, E14 |
| Create consensus | Appends a row named `Consensus` to the document | Yes | E2 |
| Save (Ctrl+S) | Overwrites the file in its current format; **empties the undo history** | Clears it | T-IO-02, E13 |
| Save as FASTA/PHYLIP | May drop annotation, truncate names | — | report 06 |

**Correction (retest, 2026-12-05).** An earlier draft said that complement, reverse complement, DNA/RNA conversion, degap and sort could not be undone. That was wrong: the Edit menu had been read after saving. Before a save they can be undone (E11, E12, E14); after a save nothing can (E13).

### 2.1 Why "`-` means locked" matters

Every common tool writes `-` for an ordinary gap. On import BioEdit therefore treats all of them as **locked**:

1. Degap appears to do nothing (E4) until the user unlocks.
2. Unlocking rewrites the characters to `~`, which then lands in exported files (E5).
3. Editing state and biological data share one channel, so a downstream tool that does not accept `~` may fail or miscount (**INFERRED**; no third-party tool was available to test).

This is documented behaviour, not a bug. It is still a data-model weakness. **RECOMMENDATION:** keep locks as separate metadata and keep one gap symbol in the data.

### 2.2 Annotation coordinates (critical)

Deleting one base at position 5 of a 200 bp circular record, then saving as GenBank (**VERIFIED**):

| Item | Expected | Written |
|---|---|---|
| Sequence length | 199 | 199 |
| `LOCUS` length | 199 | **200** |
| `gene 10..120` | `9..119` | `10..120` |
| `CDS join(10..39,61..120)` | `join(9..38,60..119)` | unchanged |
| `join(190..200,1..8)` | `join(189..199,1..8)` | unchanged, **points past the end** |
| `/translation` | flagged stale | unchanged |

Every downstream feature now describes different bases, with no warning.

## 3. Selection, naming, sorting, grouping, comments

| Function | Behaviour (source) | Weakness | Improvement |
|---|---|---|---|
| Select rows | Click, box, Shift, Ctrl (help; observed) | — | Preserve |
| Select residues | Rectangle selection across rows (observed) | No visible coordinate range in ungapped terms for all rows (INFERRED) | Show alignment and sequence coordinates together |
| Rename | Click a selected title, or rename from GenBank fields (help, menus) | Duplicates allowed (observed on PHYLIP export) | Stable internal ID separate from display name |
| Sort | Many keys | Reorders the data itself; undo is lost on save | Sort as a view; reorder only on request |
| Reorder rows | Drag titles (help) | — | Preserve |
| Lock a sequence | Per-sequence flag in single-sequence editor; blocks sliding but, per help, still allows right-click gap edits | "Lock" does not fully protect | A true read-only lock |
| Anchors | Protect alignment columns from sliding (help; not tested) | — | Preserve |
| Groups | Locked groups slide together (help; not tested) | Single gap clicks are not synchronised | Preserve and make consistent |
| Comment rows | Non-sequence rows excluded from calculations (help) | Mixed with data rows | Separate annotation tracks |

## 4. Visualisation, colouring, shading, consensus, identity

| Feature | Definition | Validation |
|---|---|---|
| Residue colouring | Colour tables (`tables\color.tab` etc.) | Observed only |
| Strength of alignment | Greyscale by information content: maximum information minus column entropy; nucleotide alphabet size 5, protein 21 (gap counted); only user-defined "valid" characters contribute (help) | Not validated. The help itself notes the measure is approximate |
| Identity/similarity shading | Column frequency ≥ threshold (10% steps); nucleotides by identity; proteins also by the chosen matrix (help) | Not validated |
| Conservation plot | Replace residues equal to a reference row with `.` | Not tested. The plot symbol `.` is also a gap symbol |
| Identity matrix | identical ÷ (columns where not both rows are gapped), truncated to 3 decimals | ✅ E1 (17/20, 14/19→0.736, 14/20) |
| Consensus | IUPAC consensus with a low inclusion threshold; a column with one residue and two gaps reported as that residue | ✅ E2 matches this rule; the rule can hide gap-dominated columns |
| Split views, hidden columns, flags | Navigation aids | Not tested |

**Observation on definitions:** "percent identity" has several common definitions. For the pair beta/alpha above BioEdit gives 0.850, while identity over ungapped columns only would be 1.000. The successor must name its definition next to every number.

## 5. Usability weaknesses and improvements

| # | Weakness | Evidence | Improvement (RECOMMENDATION) |
|---|---|---|---|
| U1 | Saving empties the undo history; 4 levels by default | E13, T-UNDO-01 | Unlimited, persistent history that survives saving |
| U2 | Save overwrites the source | T-IO-02 | Immutable originals; explicit export |
| U3 | Annotations drift on indels | §2.2 | Coordinate-aware edit operations |
| U4 | Lock state hidden in characters | §2.1 | Locks as metadata, visible overlay |
| U5 | Operation scope depends on title selection versus residue selection | Help (Degap) | Show "this will change N rows, M residues" before applying |
| U6 | Small, dense icon toolbar without text | Observed | Labelled tools, command palette, configurable shortcuts |
| U7 | Fixed 96-DPI era layout | INFERRED from toolkit; not tested at high DPI | Scalable rendering |
| U8 | Cosmetic placeholder label `pos2Label` can appear in the position field | Observed | — |
| U9 | Once, a slide made right after an Undo could not be undone | E9 (**not reproduced**; a save may explain it) | Automated history tests |

## 6. What to preserve

These are the reasons people keep using BioEdit (**INFERRED** from its feature design) and should be reproduced faithfully:

- Direct, mouse-driven residue sliding with fast response (reverse complement of 10,000 × 1,500 nt took 4.4 s CPU and stayed responsive).
- Column anchors, sequence locks and group-synchronised editing.
- Overwrite and insert typing directly in the alignment.
- Right-click gap insert/delete, including the "all other sequences" variants.
- Conservation-dot view, threshold shading, publication-style export.
- Sorting and renaming from GenBank fields.

## 7. Not tested

Grab & Drag, right-click gap insert/delete, the lock toggle button, anchors, groups, masks, find/replace, clipboard operations between documents, shading thresholds, graphic view and printing, behaviour near the 20,000-sequence limit.
