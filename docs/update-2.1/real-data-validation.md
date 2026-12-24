# Real-data validation

Retrieved 2026-12-18 (UTC) from `zenodo.org` (record API, files downloaded to an empty directory outside the repository; **not committed**). Zenodo's own MD5 equals the MD5 of the downloaded bytes in both cases.

| | KAT-alignment.fasta | anolis-raw.fst |
| --- | --- | --- |
| Source | https://zenodo.org/records/15411382 | https://zenodo.org/records/11089653 |
| Record title | High-temporal resolution of microbial food web dynamics and structure during phytoplankton blooms in the Baltic Sea (published 2025-05-14) | Phylogenetics: back to basics dataset (published 2024-04-30) |
| License / terms | CC-BY-4.0, open access (Zenodo metadata). Attribution required; not redistributed here. | CC-BY-4.0, open access (Zenodo metadata). Same. |
| Size | 232,269 bytes | 78,554 bytes |
| SHA-256 | `db89dd37c9bdd7b491968298128cb9233e53a11d2b55685961d83f9dd26dae4d` | `c5e87e5c519d869fdb36586dfd583c4f09fd305ab73caab3c96518db3e143f3a` |
| MD5 (matches Zenodo) | `65d163c6726ebf55735969955587cccd` | `ad7459a8334b601dd2427bb5e9ea072b` |
| Format | FASTA, LF, no final newline, one unwrapped line per record | FASTA, LF, no final newline, wrapped sequence lines |
| Records | **53** | **55** |
| Width | **4,343** columns, every row | not rectangular: lengths 1,329 to 1,441 (preview width = longest, 1,441) |
| Aligned | yes (gaps `-`: 24,943 cells) | no |
| Alphabet seen | `a c g t -` (**all lower-case**: 205,236 residues, no upper-case letter in the file) | `A C G T N` (N: 398), upper-case |

## KAT: what the bytes contain (nothing assumed)

* Row 12 is `ASV05781; Kathablepharidida` (rows 1 to 3 are GenBank references, rows 4 to 12 are `ASV...; Kathablepharidida`).
* Column 1325 is lower-case **`g`**, ungapped position **1308**. Confirmed. Neighbours: columns 1321 to 1326 are `c g g c g a`; the 20 cells at columns 1316 to 1335 read `gtcttcgccgatgggacggg`.
* Column 1321 is **`c`, not a gap** (ungapped position 1304). The task text (and the synthetic fixture) expected a gap at 1321; the real file has none there. Row 12 has 145 gaps; the nearest are at columns 1301 and 1340 (the first ones are at 79, 122, 202, 203, 777, 778, 818, 1106 to 1114, 1301).
* The synthetic fixtures were corrected (EV-U08) and now match the real file in shape, case, the gap columns of row 12, the window around column 1325 and the lower-case `g`. Other rows are generated.

## Replay of `kat-shape.test.ts` and `e2e/kat.e2e.ts` on the real bytes

Enabled only when `SEQSTUDIO_KAT_FASTA=<path>` is set (default repo runs stay offline and skip them; they report as skipped):

* `packages/application/test/kat-real.test.ts` (3 tests): **pass**. Copy to a working directory, import (53 x 4,343, aligned DNA), loaded rows equal the bytes (case included), readout `Alignment 1325 · Sequence 1308 · g`, overwrite of a real gap rejected, preview shows `g` to `a` at sequence 1307 to 1308, cancel changes nothing, one commit (revision 1, `saved-locally`), duplicate request replayed, stale preview refused, original revision still shows `g`, undo, redo, **restart**, committed rows equal the original with only row 12 column 1325 changed, export verified and read back by an independent parser, SHA-256 of the original and of the working copy unchanged. Typed upper-case `A` is stored as given; neighbours and the rest of the row are untouched.
* `e2e/kat-real.e2e.ts` (4 tests): **pass** through the real Electron window. Go to row 12 sequence 1308, read-out `g`, press `a`, preview, real click on Confirm, read-out `a`, status `Saved locally`, **the rendered grid image differs before and after** (compared as PNG bytes), only row 12 changes, Ctrl+Z / Ctrl+Shift+Z, keyboard-only edit, original file unchanged.
* Every edit is a synthetic test operation on a working copy, not a scientific correction.

## anolis-raw.fst imported as unaligned DNA (`packages/application/test/anolis-real.test.ts`, `SEQSTUDIO_ANOLIS_FST`)

Result: **pass**.
* Preview: FASTA, LF, 55 records, `rectangular: false`, no issues, suggested `aligned: false`, alphabet `dna`, `canOpen: true`. Detection is ambiguous between dna and protein (`unambiguous: false`; nucleotide share 1). The preview lists only the first 20 of 55 records.
* Opening as an alignment is **refused** and no case is created. Opening as unaligned DNA works: 55 records, headers and per-record symbol counts equal the independent parse; the 398 `N` are accepted as ambiguity codes.
* Export: the records read back are identical (headers and sequences). The file is not byte-identical (78,555 vs 78,554 bytes): the exporter adds a final newline. Not verified: whether wrapping is preserved on export.

## Not covered

SCF: four real files from the BioPerl repository (`t/data/13-pilE-F.scf`, `chad100.scf`, `version2.scf`, `version3.scf`; BioPerl licence; not stored here, `SEQSTUDIO_SCF_DIR`) compared with Staden io_lib 1.15 `scf_dump` (EV-U72). EMBL public samples: covered through the Biopython test files (EV-U30). GenBank: the 48 GenBank test files of the Biopython 1.89 source distribution (real NCBI records and deliberately damaged files; Biopython License) are compared with Biopython in `genbank.test.ts` (see EV-U28). ABIF, FASTQ and alignment-format files are covered by the Biopython section below. No MAST alignment was used.

## Public test files from Biopython 1.89 (added in session 2)

Source: the Biopython 1.89 source distribution from PyPI, SHA-256 `d1cbe2136e14cab678ae89d4765893dd155a0250dc3bb0b42dda5a3214182820`, Biopython License.
`Tests/Abi`, `Tests/Quality`, `Tests/Clustalw`, `Tests/Phylip`, `Tests/Stockholm`, `Tests/GenBank` were extracted into a scratch folder; none of them is committed. The oracle JSON files hold
file SHA-256 values and Biopython's digests; each test checks the file's SHA-256 first, so a different file fails loudly.

```
SEQSTUDIO_ABIF_DIR=<Tests/Abi> SEQSTUDIO_FASTQ_DIR=<Tests/Quality> SEQSTUDIO_ALIGNMENT_DIR=<Tests> SEQSTUDIO_GENBANK_DIR=<Tests> SEQSTUDIO_EMBL_DIR=<Tests> \
  pnpm vitest run packages/adapters packages/application/test/features.test.ts
```

Result recorded 2026-12-18 (Linux): 4 files, **200 tests passed** (ABIF 13, FASTQ 64, alignment formats 64, GenBank 59 including 10 hand-written and location cases that run without the folder; earlier recorded without GenBank and NEXUS: 132). With MAFFT 7.505 installed, `analysis.test.ts` runs its MAFFT case (8 passed); without MAFFT that case is skipped.
Added later (attaching GFF3, EV-U36): with the same `SEQSTUDIO_GFF3_DIR`, `annotation.test.ts` runs 21 tests (9 more): each real file with at most 5,000 features is split at `##FASTA`, the sequences are opened as a case and the annotation lines attached as a separate file, and the feature list is compared with BCBio-GFF's parts.

Added later (GFF3, EV-U35): `SEQSTUDIO_GFF3_DIR=<folder made by packages/adapters/test/oracle/gff3_prepare.py from the annotation-only GFF3 files of the gffutils 0.14 sdist, MIT licence>`; the annotation lines are real, the sequences are generated (deterministic ACGT) because those files have none. `gff3.test.ts` then runs 32 tests (13 more than without), 10 of which compare BCBio-GFF 0.7.1's parts on the real files. Run the oracle with `python3 -I gff3_oracle.py <dir> <out.json>` in an environment where `BCBio.GFF` imports (BCBio-GFF installed from its wheel with `--no-deps` over Biopython 1.89).

Added later (EMBL, EV-U30): with `SEQSTUDIO_EMBL_DIR` also set, `packages/adapters` and `features.test.ts` run **273 tests, all passed** (11 files; `embl.test.ts` 25, of which 17 compare Biopython's results on its EMBL test files).
The 9 Nexus test files in the same sdist are compared with Biopython AlignIO in `alignment-formats.test.ts` (see EV-U26).

Added later (GenBank and EMBL export, EV-U39): with `SEQSTUDIO_GENBANK_DIR` and `SEQSTUDIO_EMBL_DIR` set to the Biopython 1.89 `Tests` folder, `packages/application/test/flat-export-real.test.ts` runs 56 tests: every GenBank file the program opens (40) is exported unedited to GenBank and to EMBL (protein records to GenBank only), every EMBL file it opens (14) to EMBL and to GenBank, and each export is read by Biopython (`packages/adapters/test/oracle/flat_dump.py`, `python3 -I`) and compared with Biopython's reading of the original: sequence, topology, identity and every feature (type, location parts with end kinds, operator, qualifiers). The run covers 93 exports and 1,194 feature comparisons; 13 feature occurrences are left out because their location is unreadable here; 3 EMBL protein files are refused at import. With both folders set, `flat-export-real.test.ts`, `genbank.test.ts` and `embl.test.ts` together run 140 tests, all passed.

Added later (GFF3 export, EV-U42): with `SEQSTUDIO_GENBANK_DIR` and `SEQSTUDIO_EMBL_DIR` set to the Biopython 1.89 `Tests` folder and `SEQSTUDIO_GFF3_DIR` set as above, `packages/application/test/gff3-export-real.test.ts` runs 68 tests (python3 with Biopython 1.89 and BCBio-GFF 0.7.1 installed from its wheel; `python3 -I`): each of the 42 nucleotide GenBank and EMBL files the program opens is exported unedited to GFF3 (the 3 EMBL protein-patent files are refused at import, protein GenBank files are refused for GFF3) and read by BCBio-GFF and by `oracle/gff3_dump.py`. Over 47 records and 567 features the sequences, the 553 features the export can carry (14 are left out and named), 539 base extractions (7 features whose parts are not in the order GFF3 can carry are not compared), 170 CDS proteins (translated from the written phase, against Biopython's translation of the original feature) and 2,370 qualifiers equal Biopython's reading of the original. Eleven annotation files of the gffutils data (106 features) are opened and written again and read identically in both readers. The test prints its totals (`console.info`).

Added later (FASTQ as a case, Milestone 3 B1, EV-U75): with `SEQSTUDIO_FASTQ_DIR=<Tests/Quality>` set and python3 with Biopython 1.89, `packages/application/test/fastq-case.test.ts` runs 9 more tests, one per file (`example.fastq`, `sanger_full_range_original_sanger.fastq`, `longreads_original_sanger.fastq`, `misc_dna_original_sanger.fastq`, `misc_rna_original_sanger.fastq`, `wrapping_original_sanger.fastq`, `tricky.fastq`, `illumina_full_range_original_illumina.fastq`, `solexa_example.fastq`): the reads are opened as a case, the quality of every base is compared with `FastqGeneralIterator` of Biopython, the untouched case is written back and compared byte for byte with the FASTQ viewer's save, three edits are made to the first read and the exported file is compared byte for byte with the viewer's file for the same edits and read back with `SeqIO` (the other reads unchanged, the first read as computed in Python). 37 reads, 4,939 bases in all; the 9 tests passed on 2026-12-22 (Linux). Without the folder or Biopython they are skipped.

Added later (compressed and paired FASTQ, Milestone 3 B2, EV-U76 and EV-U77): `packages/application/test/fastq-gz.test.ts` runs 9 more tests with `SEQSTUDIO_FASTQ_DIR=<Tests/Quality>` set and python3 with Biopython 1.89, one per file of the list above: the file is compressed with Python's `gzip` (not by this program, and with the file name in the header), opened as a case and in the viewer, the reads are saved compressed, and the `.gz` written by the program is read with `SeqIO.parse`; names, sequences and quality equal the original (37 reads in all). They passed on 2026-12-22 (Linux) and are skipped without the folder or Biopython. The paired-end tests need no download: `packages/adapters/test/oracle/fastq_pair_oracle.json` was made with cutadapt 5.2 (`python3 fastq_pair_oracle.py`, random pairs from a fixed seed) and is stored with the tests; the file is test data written by this project, not a third-party download.

Added later (quality-aware changes on a case, Milestone 3 B3, EV-U79): `packages/application/test/quality-ops.test.ts` runs 9 more tests with `SEQSTUDIO_FASTQ_DIR=<Tests/Quality>` set, python3 with Biopython 1.89 and cutadapt 5.2 on the path, one per file of the same list (wrapped files are first rewritten to four-line FASTQ by Biopython, because cutadapt does not read them): each file is opened as a case, trimmed with 5,10, 20,20 and 40,0, written back as FASTQ and compared read for read, sequence and quality, with cutadapt's output (a read that cutadapt would empty is left as it was in the case). Between 0 and 10 reads per file and setting are cut. Two more tests need no download: 1,500 and 1,200 reads from a fixed seed are generated by the test, trimmed and filtered, and compared with cutadapt (trim, `-m`, `--max-n`) and with Biopython (mean quality, length, N). They passed on 2026-12-22 (Linux) and are skipped without the folder, Biopython or cutadapt.

## Re-run in Milestone 1 (Linux, 2026-12-21)

All downloaded files were checked again against the recorded SHA-256 values: Biopython 1.89 source distribution `d1cbe213...`, `KAT-alignment.fasta` `db89dd37c9bdd7b491968298128cb9233e53a11d2b55685961d83f9dd26dae4d`, `anolis-raw.fst` `c5e87e5c...`, gffutils 0.14 source distribution `0246a163...` (GFF3 files). With every `SEQSTUDIO_*` folder set, Biopython 1.89, BCBio-GFF 0.7.1, scipy 1.18.1 and MAFFT 7.505 available: 100 files, **1,292 tests passed, 0 skipped**; real-window e2e 52 files, **265 passed, 0 skipped**. The folders to give: `SEQSTUDIO_ABIF_DIR=<Tests>/Abi`, `SEQSTUDIO_FASTQ_DIR=<Tests>/Quality`, and `<Tests>` itself for the alignment, GenBank and EMBL variables.

Not covered: SCF 1-byte samples, version 3.10 and non-zero clip points on a real file (none found), SCF instrument provenance (not documented by the source), real Windows data paths (the runner has none of these files).

## Real Illumina reads (Milestone 3, B4, EV-U80; Linux, 2026-12-22)

Retrieved 2026-12-22 (UTC) into an empty folder outside the repository; **not committed**. The tests read the folder given by `SEQSTUDIO_ILLUMINA_DIR` and check the SHA-256 of each file first (the values are pinned in `packages/application/test/fastq-readback.test.ts`), so a result is about these bytes only.

| | R1 | R2 |
| --- | --- | --- |
| Source | https://zenodo.org/records/8303276 (DOI 10.5281/zenodo.8303276) | the same record |
| Record | "MURI Metabarcoding Sample Dataset", published 2023-08-30, creator as listed on the record: Alexandria Im | |
| Licence | **CC-BY-4.0**, open access (Zenodo metadata). Attribution required; not redistributed here. | |
| What the record says it is | eDNA metabarcoding reads "sequenced on the Illumina Miseq platform" | |
| File | `MFU-52193-1445-d1_S200_L001_R1_001.fastq.gz` | `MFU-52193-1445-d1_S200_L001_R2_001.fastq.gz` |
| Size | 21,014,221 bytes | 21,757,106 bytes |
| SHA-256 | `4333cc8606125a0c32b05ed9427c205213aacecbd9f5c8a54dd2301280c43918` | `628be89098b9a3bd4f92cc2ef1fa42354eeb67d7bae8f79f0ba899adb6930db5` |
| MD5 (equals Zenodo's) | `6db2c72c24ddd452211da5b78d811964` | `653212f55f6892fbc340849df7b63ee8` |
| Reads (Biopython 1.89) | **96,255** | **96,255** |
| Bases | 26,381,007 | 26,514,515 |
| Read length | 43 to 301 | 43 to 301 |
| N | 2,209 | 5,136 |
| Quality (Phred+33) | 2 to 38 | 2 to 38 |
| Names | `@M08469:14:000000000-KY2CN:1:1101:17886:1029 1:N:0:200` (Casava 1.8: instrument, run, flowcell, lane, tile, x, y, then the read number, filter flag, control bits and index) | the same names with `2:N:0:200` |

| | test_1 | test_2 |
| --- | --- | --- |
| Source | https://raw.githubusercontent.com/nf-core/test-datasets/modules/data/genomics/sarscov2/illumina/fastq/test_1.fastq.gz | `.../test_2.fastq.gz` |
| Licence | the repository's own file `LICENSE`: **MIT, Copyright (c) 2018 nf-core** (fetched 2026-12-22 from the `master` branch). The licence covers the repository; the reads come from a public sequencing run whose accession is in their names (`ERR5069949`), and **that run's record was not looked up** (its host is not reachable from the build machine), so the origin of the reads is the file's own claim. | |
| What the file says it is | names such as `@ERR5069949.2151832 NS500628:121:HK3MMAFX2:2:21208:10793:15304/1`: an Illumina NextSeq 500 style name with `/1` and `/2` | |
| Stored as (test folder) | `sarscov2_illumina_test_1.fastq.gz` | `sarscov2_illumina_test_2.fastq.gz` |
| Size | 9,413 bytes | 9,395 bytes |
| SHA-256 | `0515ba304cb1bf7abcdd9c156b6affad7e580273f983dfed2e8fe2d918e800ff` | `0080f40cab58c7e7b85443e37de22775e3ed6b7afdef9a3271ac3147576f3027` |
| Reads / bases | 100 / 13,897 | 100 / 13,748 |
| Read length / quality | 72 to 151 / Q14 to Q36 | 53 to 151 / Q14 to Q36 |

What was done with them (`packages/application/test/fastq-readback.test.ts`, 8 tests, about 2 minutes; `fastq_readback.py` beside it): the viewer's numbers equal Biopython's; each writer's output (trimming save, paired save, case export, after a quality trim) is read back by Biopython and by the byte-level check and compared with the source or with cutadapt 5.2 (single and paired mode); the files that were read are unchanged. The nine files of Biopython's `Tests/Quality` go through the same four writers in the same test file (72 written files). One more file was fetched and not used: a 16 MB human FASTQ of the same repository (266,736 reads, `homo_sapiens/illumina/fastq/test_1.fastq.gz`) whose origin the repository does not state; it is not part of the evidence.

Not covered: Nanopore and PacBio reads; Illumina reads of other kits; Phred+64 Illumina reads of the same kind (the Phred+64 files are Biopython's own).

## Real SCF, GCG MSF and Stockholm files (Milestone 3, E1 to E3, EV-U88, EV-U90, EV-U91; Linux, 2026-12-23)

Retrieved 2026-12-23 (UTC) into empty folders outside the repository; **not committed**. The tests read the folders named by `SEQSTUDIO_SCF_DIR` (the five SCF files) and `SEQSTUDIO_BIOPERL_DIR` (the BioPerl `t/data` folder) and skip when they are not set.

| File | Source | SHA-256 |
| --- | --- | --- |
| `13-pilE-F.scf` (v3.00; probabilities up to 253, so it is not a Phred file) | BioPerl `t/data`, https://codeload.github.com/bioperl/bioperl-live/tar.gz/refs/heads/master (branch `master` on 2026-12-23) | `3a79487c5064d787249ffd7c233ff9e87935a4238f2e0367e991bb8137bdce1d` |
| `chad100.scf` (v2.00) | the same | `87cb12ba34079fa9bdaa6a94dc53e682f8cb56c89cdd9d5ee539407c8f5780fb` |
| `version2.scf` | the same | `47d6458e9056fe72d5631b152f4863f6f0cf7de304cebf5ecb9683e0d97ad0f3` |
| `version3.scf` | the same | `f802a19b32b0ff66b5b72962c4724fd504694481d71b0a9d207ce2ec5e66cd36` |
| `test.scf` (v2.00) | Bio-SCF 1.03, https://www.cpan.org/modules/by-module/Bio/Bio-SCF-1.03.tar.gz (Artistic licence) | `6a1fc98ba099052ad447feb17566588015641c99a1e774c19ae066f9afb17a24` |
| `cysprot.msf`, `cysprot1a.msf`, `cysprot1b.msf` (GCG PileUp output) | BioPerl `t/data`, as above | `64452777f406c091d5cf512f40b28f1bc0baa9f77f614911cb3468e68742c8cc`, `ae973119cfb067abef6da094803ad0dee0f650c4225cf76ebc64e7967aa35842`, `b8ef877b7f6b233e0b2d98f0a8f1cba158c86b66bb882200280f4f51f99c251b` |
| `testaln.msf` (an MSF file whose header gives the number of sequences; refused) | the same | `9d443495836febc02562d01f9c8970ea59dd616e84bb145295d8223ee5344b8c` |
| `testaln.stockholm` (3 alignments, Pfam markup) | the same | `76aeb2427fc5376250aadc0e1479dbdab2fe261b8fb76214758ddcb4787ee35e` |

What the files show is written in the evidence rows. What they do not show: the BioPerl project does not say which program or instrument wrote the SCF files; `master` is a moving branch, so the hashes above, not the branch, identify the data. No real SCF instrument file with 1-byte samples, version 2.02 or 3.10, or clip points was found in these or in earlier searches. The Stockholm check also uses the 22 files of `Tests/Stockholm` of the Biopython 1.89 source distribution (21 opened as alignments; `globins45.ali` is another format) and the GenBank, EMBL and GFF3 files already listed above (annotation snapshots, EV-U92; part order, EV-U93).


## Real alignments for the speed changes (Milestone 3, F1 and F3, EV-U94, EV-U96; Linux, 2026-12-24)

No new data was fetched. The two speed changes (identity matrix, alphabet check) are compared with the code they replace on the 55 alignment files of the Biopython 1.89 test set that the alignment oracle lists (`SEQSTUDIO_ALIGNMENT_DIR`; 45 of them have two or more rows of equal length and were used for the identity matrix, 48 were used for the alphabet check, 72,162 symbols) and on the real KAT alignment (`SEQSTUDIO_KAT_FASTA`, 53 × 4,343, mixed case, gaps; Zenodo 15411382, CC-BY-4.0). The 55 files and their SHA-256 are listed in `packages/adapters/test/oracle/alignment_oracle.json`. The timings of F1 to F3 use seeded random DNA and the synthetic 1,000 × 50,000 alignment of the benchmark, **not** real data: no real alignment of that size was available, so the times say what the program does on a file of that size, not on a real one.
