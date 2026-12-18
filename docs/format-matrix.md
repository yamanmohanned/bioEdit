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
| Clustal (`.aln`), PHYLIP (interleaved or sequential; relaxed or 10-character names), Stockholm (one alignment) | verified (read) | verified | Clustal and relaxed interleaved PHYLIP written and checked (Stockholm export not offered) | `alignment-formats.test.ts` (hand-checked cases; 55 Biopython 1.89 test files compared with Biopython AlignIO output, `oracle/alignment_oracle.json`), `replay.test.ts`, `e2e/alignment-files.e2e.ts` | small (largest: 95 sequences × 187 columns) | Names are kept whole. Clustal consensus lines and Stockholm annotation lines are reported as ignored, never silently dropped. A PHYLIP file that can be read in two ways with different results is refused. Stockholm gap dots (`.`) are refused by the usual gap check, never rewritten. Biopython's Stockholm reader converts `.` to `-`; the comparison accounts for that. Export refuses names with white space unless "first word of each name" is chosen, refuses duplicates after shortening and `( ) [ ] : ; ,` in PHYLIP names, and never shortens silently (the check lists how many); output is read back by this program and, in `alignment-export.test.ts`, by Biopython 1.89 with identical names and rows. |
| NEXUS (`#NEXUS`; one DATA or CHARACTERS matrix of DNA, RNA, nucleotide or protein; interleaved or sequential; quoted names; comments) | verified (read), against Biopython 1.89 on its 9 NEXUS test files | verified | NEXUS matrix written and checked (one `DATA` block, `FORMAT DATATYPE=… MISSING=? GAP=-`, quoted names where needed) | `packages/adapters/test/nexus.test.ts` (11), `alignment-formats.test.ts`, `e2e/alignment-files.e2e.ts` | small | Biopython accepts only 2 of its 9 files; this reader accepts the same 2 with identical names and rows and refuses the rest with a stated reason (no matrix, several matrices, STANDARD/continuous/morphological data, MATCHCHAR, transposed, TOKENS, LABELS=NO, NTAX/NCHAR mismatch). TREES, TAXA, SETS and other blocks are reported as ignored, never silently dropped. The missing-data symbol `?` and any non-sequence symbol are refused by the usual alphabet check, never rewritten. Names with characters other than letters, digits and `.` are single-quoted in output. Files written here are read back by this program and by Biopython AlignIO with identical names and rows. |
| Native case backup (`.ssbackup`) | verified | – | verified | F03 (damaged backups), fault sweep, `recovery.e2e.ts` | small | Created and re-validated on a copy before the dialog reports success; restore validates integrity, schema, source digest and that the stored history reproduces the saved content, then writes a new case. Restoring a backup of a case that still exists makes a second case named "… (restored)". |
| Change report (TSV) | – | – | verified | W01–W08 export tests; `docs/walkthrough.md` | small | Two commands: default (no symbols, no record names) and one that includes them. |

## What is detected and refused

| Input | Result | Evidence |
| --- | --- | --- |
| Empty file, whitespace only, no header, control byte, invalid UTF-8 in a header, file above the byte limit | **blocked** with the line and a next step | F01 |
| GenBank flat file (`LOCUS` … `ORIGIN` … `//`; one or several records; DNA, RNA and protein records) as **sequences only** | verified (read), against Biopython 1.89 SeqIO on 40 of its GenBank test files (6 more have no sequence in Biopython and are refused here; 2 are refused by Biopython) | verified (identifier, definition, sequence) | not applicable as a derivative: the original file is exported byte for byte; a FASTA or alignment export from the case holds sequences only | `packages/adapters/test/genbank.test.ts` (59), `packages/application/test/replay.test.ts`, `failures.test.ts`, `e2e/genbank.e2e.ts` | largest in the test set: a 154,478 bp record, 259 features in one record, 6 records in one file | Name is `VERSION` (else first accession, else locus name) plus the definition; the sequence is taken exactly as written (lower case kept) and must have the length LOCUS declares. **Annotations are not stored in the case's sequences.** Features and qualifiers are shown in a read-only *Annotated features* panel (Ctrl+Alt+G), read again from the case's own verified copy of the original file and carried through edits (see EV-U29); references, comments, organism and circular topology are only named in the import preview. The original file stays in the case unchanged. Every feature location is parsed (complement, join, order, bond, partial `<` `>`, fuzzy `(a.b)`, between-bases `a^b`, remote `ACC:a..b`, origin-spanning in circular records) and agrees with Biopython part by part on 568 exact locations; unreadable or out-of-range locations (negative, past the end, `one-of`, `gap()`, a linear range running backwards) are reported as warnings, never repaired. Records with no sequence (`CONTIG`, empty `ORIGIN`) and length mismatches are refused. No feature is edited or translated, and nothing about features is exported; the panel's positions follow edits but are never written anywhere. |
| SCF trace (`.scf`, versions 2.x and 3.x; 1- and 2-byte samples) in the read-only viewer | **hand-verified only: no independent SCF reader or real instrument file was available** | not applicable (never written) | not offered | `packages/adapters/test/scf.test.ts` (10), `packages/application/test/analysis.test.ts`, `e2e/trace.e2e.ts` | small | Built from the public format description. Checked with files made by a separate test writer, a v3 second-difference decoding computed by hand, and 400 random corruptions (only the typed error is ever raised). The quality of a base is the probability value stored for the called base; non-ACGT bases have none and are counted as 0 with a warning. Clip points are shown, never applied. **Not yet compared with real instrument files**: the v3 delta decoding and the base-record layout rest on the format description alone. |
| FASTQ and ABI trace (`ABIF`) as a *case* | **blocked** as a case (the file is opened in the read-only trace viewer instead, see below); SCF (`.scf`) is also opened in the read-only trace viewer (below) | F01, `trace.e2e.ts` |
| EMBL, GFF, MSF, NBRF/PIR | **blocked**, named by their first lines | F01, `replay.test.ts`, `docs/replay-results.json` |
| Gap spellings other than `-` (`.`, `~`), `*` in nucleotides | **blocked** with the location; never rewritten | `formats.test.ts` |
| Protein text opened as DNA | **blocked** (the choice is refused, not guessed) | `formats.test.ts` |
| `ACGT`/`ACGTN` text (valid DNA and valid protein) | the person chooses; a batch skips and lists such files | A01 tests, W-series |

## Read-only viewers (no case is created)

| Input | Viewer | Evidence |
| --- | --- | --- |
| ABIF / AB1 sequencing trace | chromatogram (four channels in the file's own FWO_1 order, base calls, per-base quality, peak positions, zoom, pan, base selection, copy bases) | `abif.test.ts`: 4 real instrument files and 3 edge files compared byte-for-byte with Biopython 1.89 (`oracle/abif_oracle.json`), 300 random corruptions only ever raise a typed error; `trace.e2e.ts` |
| FASTQ (four-line and wrapped records) | summary, per-score histogram, per-read quality; Phred+33 by default, Phred+64 only when chosen | `fastq.test.ts`: 37 valid Biopython files compared with Biopython, all 22 `error_*` files refused (`oracle/fastq_oracle.json`); `trace.e2e.ts` |

## Not implemented, or selectable but not exercised

The alphabet choice `unknown` (any letters) can be selected by the person; only its detection result is tested
(`ops.test.ts`), so no cell is claimed for opening, editing or exporting with it.

EMBL and GFF3, editing and export of GenBank annotations, export to formats other than FASTA and
TSV, a native case file that can be exchanged between versions (the backup is versioned by schema and validated, but only
this version's backups have been exercised), and any translation or primer feature. These follow the evidence-led deferrals
in `docs/evidence.md` (EV-series) and are not claimed.

## Limits and sizes

Set in `packages/adapters/src/fasta.ts`: 1 GiB per file, 200,000 records, 16 KiB per header, 50 reported issues (the rest are
counted). The largest file exercised end to end is 48.4 MiB (1,000 × 50,000); 1 GiB and 200,000 records are limits, not
tested sizes. The window the editor requests is capped at 600 rows × 8,000 columns per request.
