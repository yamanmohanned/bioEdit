# BLAST workflow: design (not implemented)

Status: **design only**. Nothing in the program runs BLAST today, and no code for it was written. This page records the decisions
needed before anyone starts, so that the first implementation stays inside the product's rules (offline, original never changed,
every result reproducible, no silent loss of information).

## Scope of a first version

* **Local BLAST+ only.** The program looks for `blastn`, `blastp`, `blastx`, `tblastn` and `makeblastdb` the way it already looks for
  MAFFT (`packages/adapters/src/mafft.ts`): an explicit setting, then the program's own folder, then `PATH`, each checked with `-version`.
  If none is found the command is disabled and says why. **No remote BLAST** (NCBI web service): the program makes no network
  request, and a request would need its own consent screen, outside this milestone.
* **Query:** the selected records (ungapped residues, gaps removed with the count shown) or the selected columns of one record.
* **Subject:** a BLAST database the person chooses (a folder with the `.nin`/`.pin` family of files), or a FASTA file that the program
  turns into a temporary database with `makeblastdb` inside the case's work folder.
* **Parameters shown before the run:** program, E-value cut-off, maximum hits per query, word size, filter on or off, genetic code for
  `blastx`/`tblastn`. The exact command line (arguments only, no paths of private folders) is stored with the result.

## Run, progress and Stop

The run is a `JobService` job (like MAFFT): progress by query, the child process is killed on Stop, and its temporary files are
removed. A stop writes nothing: no result case, no stored hit list. Output is `-outfmt 6` with a fixed column list (query id, subject
id, identity, alignment length, mismatches, gap opens, query start/end, subject start/end, E-value, bit score) plus `-outfmt 5`
(XML) for the alignment text; the program parses what it asked for and refuses output it does not recognise rather than guessing.

## Result

A read-only *hit table* attached to the case (not a new revision of the sequences): one row per hit, sortable, with the query
coordinates converted back to **alignment columns** of the case when the query came from an alignment (using the same coordinate
mapping as every other feature, so a hit survives later edits as a bookmark-like range that reports `unresolved` when it cannot be
mapped). *Open hit region as a new case* creates an ordinary unaligned case from the subject region, linked to the parent, without
touching the parent. The hit list is stored with the BLAST+ version, the parameters, the database name and its date, and a digest of the
query, so the same run can be repeated and compared.

## Validation plan (before the feature may be called verified)

1. Compare hit coordinates, identity and E-value for 30 generated query/subject pairs with BLAST+ run by hand, and with Biopython's
   `NCBIXML` reader on the XML output (independent parser).
2. Edge cases: a query shorter than the word size (no hits, no error), lower-case and ambiguity codes, a gapped alignment row, a protein
   query on a nucleotide database (refused with the reason), a database that is missing or damaged.
3. Real window: Stop during a run on a larger database leaves no result and no temporary file; the same request can be repeated.
4. Windows: spaces and non-ASCII letters in the database path, and the executable found in the program's folder.

## Not decided here

Remote search, taxonomy filters, building the result into a tree, and the licence/redistribution of BLAST+ binaries inside the package
(the first version asks the person to install BLAST+ themselves; the package contains no BLAST+ code).
