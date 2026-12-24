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

Project workspace; guided pipeline; reports with deterministic output; BioEdit command map; screen-reader testing (NVDA and Narrator) on Windows; colour-blind palettes check by the owner; persistent edit sessions. Each needs its own acceptance test before work starts; none is a prerequisite for A.

## Order proposed

A (owner side, in parallel with everything), then B1 (data safety), C1, D1, F1, then the rest. B1 changes the case schema and so needs the backup/restore tests of the existing release gates re-run first.
