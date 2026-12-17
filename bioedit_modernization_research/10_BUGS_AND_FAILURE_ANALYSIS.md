# 10 — Bugs and Failure Analysis

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. These findings are **not** claims about later versions (7.7.1 was not tested).

## 1. Classification

| Severity | Meaning |
|---|---|
| **Critical** | Silently produces scientifically wrong stored data |
| **High** | Wrong result on screen, loss of original data, or crash with bad output |
| **Medium** | Function unusable, information lost, or misleading configuration |
| **Low** | Cosmetic or minor |

| Type | Meaning |
|---|---|
| **Defect** | Behaviour contradicts the program's own stated purpose |
| **Design risk** | Works as built, but endangers data |
| **Ageing** | Broke because the surrounding platform or services changed |

## 2. Summary

| ID | Sev. | Type | Title | Test | Reproduced |
|---|---|---|---|---|---|
| B-01 | Critical | Defect | Annotation coordinates not updated after insertion/deletion | T-GB-02 | Once, deterministic mechanism |
| B-02 | High | Defect | Global pairwise alignment shows non-optimal result | T-PW-01/05/07 | 3 distinct inputs |
| B-03 | High | Defect | Exporting trace values crashes and writes garbage | T-ABI-04 | Once, synthetic file |
| B-04 | High | Design risk | Saving a trace overwrites the instrument file | T-ABI-05 | Yes |
| B-05 | Medium | Design risk | Saving empties the undo history (4 levels by default) | E13, T-UNDO-01 | Yes |
| B-06 | High | Defect or configuration | Local BLAST dialog presents E-value 1e-100 | T-BL-03 | Dialog seen once |
| B-07 | High | Defect | PHYLIP export truncates names, creates duplicates, pads rows silently | T-FM-05 | Yes |
| B-08 | Medium | Defect | NBRF/PIR descriptions replaced on save | T-FM-04 | Yes |
| B-09 | Medium | Defect | GenBank save drops `DBLINK` and adds a `TITLE` line | T-GB-01 | Yes |
| B-10 | Medium | Ageing | Converter for EMBL and others is 16-bit | T-FM-01, T-EXT-01 | Yes |
| B-11 | Medium | Defect | "blastx" preset runs `tblastn` | Config inspection | n/a |
| B-12 | Medium | Defect | Restriction length filter ignored; duplicate lines | T-RS-03 | Both maps |
| B-13 | Medium | Defect (file validity unconfirmed) | SCF load shows empty error dialogs | T-SCF-01/02 | Both variants |
| B-14 | Medium | Design risk | Ctrl+S overwrites source; FASTA Save As defaults to GenBank | T-IO-02 | Yes |
| B-15 | Medium | Ageing | Local BLAST needs to write `C:\Windows\ncbi.ini` | Shipped note | n/a |
| B-16 | Medium | Design risk | Temporary files with user sequences remain in the install folder | T-CW-02 | Yes |
| B-17 | Low | Defect | Unknown symbols and empty records accepted silently | T-FM-07 | Yes |
| B-18 | Low | Defect | Placeholder text `pos2Label` visible | screen | Yes |
| B-19 | Low | Defect | Restriction dialog stays open after producing the map | T-RS | Yes |
| B-20 | Low | Defect | Bootstrap requested by default but no tree file appears | T-CW-03 | Once |
| U-01 | ? | Unconfirmed | Slide after Undo not undoable | E9 | **No** |
| U-02 | ? | Unconfirmed | Blank window while a second instance runs | R3 | Twice, one session |
| U-03 | ? | Unconfirmed | Analysed-channel trace view blank | T-ABI-03 | Synthetic only |

## 3. Detail for Critical and High items (and B-05, re-rated)

### B-01 Annotation coordinates (Critical)

| | |
|---|---|
| Steps | Open `formats_features.gb` → Edit mode → delete the base at position 5 → save as GenBank |
| Expected | Features after position 5 shift by −1, or the user is warned |
| Actual | All locations unchanged; `LOCUS` still says 200 bp for a 199 nt sequence; `join(190..200,1..8)` exceeds the length |
| Impact | Wrong coding regions, wrong translation, invalid record that other tools may reject or, worse, accept |
| Workaround | Do not edit annotated sequences in BioEdit; if you must, re-annotate and check every feature |
| Successor requirement | One coordinate engine re-maps every annotation on every edit; features that cross an edit are flagged for review |

### B-02 Global pairwise (High)

| | |
|---|---|
| Steps | Select two sequences → Sequence → Pairwise alignment → optimal GLOBAL |
| Inputs | `pairwise.fasta` (help, slide), `pairwise_diag.fasta` (lead) |
| Actual | Displayed alignments score 0, −1, 41 where optima are 5, 4, 46 |
| Impact | Wrong residue pairing; wrong identity figures derived from it |
| Workaround | Use "ends slide" where appropriate (correct in 2/2 tests, not proven in general) or a validated external tool |
| Root cause | UNKNOWN (no source) |

### B-03 Trace-value export crash (High)

| | |
|---|---|
| Steps | Open `trace_synth_sn.ab1` → File → Export trace values |
| Actual | `Access violation at address 00687707 in module 'BioEdit.exe'. Read of address 02A30000`; file of about 1 MB and 40,197 lines, header `Points: 0 to 0`, meaningless values |
| Impact | A plausible-looking but invalid data file stays on disk |
| Caveat | Triggered with a synthetic file; behaviour with instrument files UNKNOWN |

### B-04 Instrument file overwritten (High)

Typing one base into the editable sequence and choosing Save rewrote the `.ab1` with no prompt (one byte at offset 11654; hash changed). The original call survives in `PBAS2`, but the original file does not. **Workaround:** copy traces and mark originals read-only before opening.

### B-05 Saving empties the undo history (Medium, was High)

Complement, reverse complement, DNA→RNA, degap, gap lock and sort can all be undone before saving. After Ctrl+S, Undo and Redo are greyed and Ctrl+Z does nothing (tested after complement, reverse complement and a slide). With B-14 (silent overwrite) a save makes the changes permanent. **Workaround:** keep the original file, check each change before saving, and save under a new name.

**Correction:** an earlier draft said these commands could not be undone at all. The Edit menu had been read after saving; the retest on 2026-12-05 disproved the claim.

### B-06 BLAST E-value (High)

The dialog offered `1.0E-100`. A search at that value loses a perfect 150 nt match. **Origin UNKNOWN** (shipped default or stored setting). **Workaround:** set the value explicitly every time.

### B-07 PHYLIP export (High)

`gi|123456|ref|NM_TEST01.1| …` became `gi|123456|`; two records stayed named `dup`; shorter sequences were padded with `-`. **Impact:** mislabelled taxa in trees. **Workaround:** rename to unique ≤ 10 character IDs first and keep a mapping table.

## 4. Failure analysis: common causes

```mermaid
flowchart TD
  subgraph Design
    D1[Annotations not coupled to sequence] --> B01[B-01]
    D2[Edit state stored in characters] --> L1[lock confusion]
    D3[Short history, cleared on save] --> B05[B-05]
    D4[File = working copy] --> B04[B-04]
    D4 --> B14[B-14]
  end
  subgraph Verification
    V1[No visible automated checks of results] --> B02[B-02]
    V1 --> B12[B-12]
    V1 --> B03[B-03]
  end
  subgraph Ageing
    A1[16-bit helpers] --> B10[B-10]
    A2[Old BLAST and ncbi.ini] --> B15[B-15]
    A3[Old URLs and presets] --> B11[B-11]
  end
```

The diagram's "no visible automated checks" is **INFERRED** from the defects; the original development process is UNKNOWN.

## 5. Immediate advice for current BioEdit users

1. Keep originals in a read-only folder; open copies.
2. Check each change, and undo it if needed, before saving: saving empties the undo history.
3. Never edit a sequence that carries features and then trust the features.
4. Cross-check any global pairwise result.
5. Set the BLAST E-value explicitly.
6. Do not export trace values; copy traces before editing.
7. Check names after PHYLIP export.
8. Clear `Temp\` after working with sensitive sequences.
9. Consider testing the newer 7.7.1 from the author's site on a copy of this machine's data before relying on any item above as still present.
