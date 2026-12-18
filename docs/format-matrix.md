# Format support matrix

Cell values: **verified** (an automated test with the fixture named in the row passed), **partial** (part of it is verified;
the note says which part), **blocked** (the product detects it and refuses with a named reason and a next step; nothing is
stored), **unsupported** (not implemented and not claimed). Nothing here was tested on Windows.
Test files live under `packages/*/test` and `e2e/`; fixtures are synthetic (`fixtures/`, `packages/test-support/src/synthetic.ts`).

## What opens, edits and saves

| Input | Open | Edit | Export | Fixtures and tests | Largest tested | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| FASTA, aligned nucleotides (DNA, IUPAC codes, `-` gaps) | verified | verified | verified | `a01.fasta` (2×7), `synthetic-24x600.fasta`; A01 tests, W01–W08, V01–V05, fault sweep | 1,000 rows × 50,000 columns, 48.4 MiB (`03-stress.bench.ts`); 100 × 10,000 (`02-viewport`); 10,000 × 1,500, 14.6 MiB (`05-many-rows`) | Gap symbol is only `-`. Edits: overwrite, insert (consume gaps or add columns), delete (leave gaps or remove columns), insert gaps, slide, remove gap columns, rename, move. Export writes every record on one line with LF line endings. |
| FASTA, records not aligned (different lengths) | verified | partial | verified | F01 table, `formats.test.ts` ("ragged"), F02, F03 | same file sizes | Overwrite is verified on unaligned cases (F02, F03). Insert and delete are verified on aligned cases and in the domain tests only. Ragged records cannot be opened as an alignment (refused, nothing stored). |
| FASTA, RNA (`U`) | verified | verified | verified | F01, F05 (hand-computed export bytes and a second edit) | small | `ACGU` is never offered as DNA. |
| FASTA, protein (20 amino acids, `B Z X J U O`, stop `*`) | verified | partial | verified | `formats.test.ts` (protein) | small | Import, overwrite, symbol refusal and export are verified. Insert, delete and slide on protein are covered by the alphabet-independent domain tests only. |
| FASTA with BOM, CRLF, lone CR, mixed endings, wrapped lines, lower or mixed case, empty header, duplicate headers, Arabic or other Unicode headers | verified | verified | verified | F01 table (14 inputs), `fasta-scale.test.ts`, fault sweep fixture 3, `formats.test.ts`, `recovery.e2e.ts` | 6 MB LF and CRLF | Read as written; notices are shown, nothing is repaired. Case is preserved. Export normalises line endings to LF and removes wrapping; "Export a copy of the original" returns the exact original bytes. |
| Native case backup (`.ssbackup`) | verified | – | verified | F03 (damaged backups), fault sweep, `recovery.e2e.ts` | small | Created and re-validated on a copy before the dialog reports success; restore validates integrity, schema, source digest and that the stored history reproduces the saved content, then writes a new case. Restoring a backup of a case that still exists makes a second case named "… (restored)". |
| Change report (TSV) | – | – | verified | W01–W08 export tests; `docs/walkthrough.md` | small | Two commands: default (no symbols, no record names) and one that includes them. |

## What is detected and refused

| Input | Result | Evidence |
| --- | --- | --- |
| Empty file, whitespace only, no header, control byte, invalid UTF-8 in a header, file above the byte limit | **blocked** with the line and a next step | F01 |
| FASTQ (including a truncated one) | **blocked** ("not supported in this release"; `plane.md` schedules FASTQ after the core formats) | F01 |
| ABI trace (`ABIF`) and SCF (`.scf`) | **blocked**; no trace is shown and no bases are read | F01, replay of the earlier study (T-IO series) |
| GenBank, EMBL, GFF, Stockholm, Clustal, NEXUS, MSF, NBRF/PIR, PHYLIP | **blocked**, named by their first lines | F01, `replay.test.ts`, `docs/replay-results.json` |
| Gap spellings other than `-` (`.`, `~`), `*` in nucleotides | **blocked** with the location; never rewritten | `formats.test.ts` |
| Protein text opened as DNA | **blocked** (the choice is refused, not guessed) | `formats.test.ts` |
| `ACGT`/`ACGTN` text (valid DNA and valid protein) | the person chooses; a batch skips and lists such files | A01 tests, W-series |

## Not implemented, or selectable but not exercised

The alphabet choice `unknown` (any letters) can be selected by the person; only its detection result is tested
(`ops.test.ts`), so no cell is claimed for opening, editing or exporting with it.

Real ABI/SCF trace parsing and display, GenBank and other annotated formats, FASTQ, export to formats other than FASTA and
TSV, a native case file that can be exchanged between versions (the backup is versioned by schema and validated, but only
this version's backups have been exercised), and any translation or primer feature. These follow the evidence-led deferrals
in `docs/evidence.md` (EV-series) and are not claimed.

## Limits and sizes

Set in `packages/adapters/src/fasta.ts`: 1 GiB per file, 200,000 records, 16 KiB per header, 50 reported issues (the rest are
counted). The largest file exercised end to end is 48.4 MiB (1,000 × 50,000); 1 GiB and 200,000 records are limits, not
tested sizes. The window the editor requests is capped at 600 rows × 8,000 columns per request.
