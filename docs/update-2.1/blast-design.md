# BLAST workflow: design and what was built

Status: **implemented, validated on Linux (BLAST+ 2.12.0) and run on a hosted Windows runner (BLAST+ 2.16.0, EV-U69, EV-U74); the non-ASCII database path and a real Windows machine are not covered.** The first version follows the scope below. **Milestone 3 section C added (EV-U81 to EV-U83):** hits that follow edits and open as a case (`analysis.blastLocate`, `analysis.blastHitCase`), databases built and managed in the program (`analysis.blastDbList/Build/Remove`, subject kind `built`), and the XML of a search run elsewhere (`analysis.blastImport`); the "not decided" items below that they settle are said in each EV row.
Where the build differs from the plan, it says so here:

* **Output format.** Only `-outfmt 5` (XML) is requested, not a second tabular run. The XML carries every number the table needs
  (coordinates, identity, gaps, E-value, bit score, alignment text); mismatches and gap openings are counted from the aligned text.
  The reader is strict: it refuses attributes, unknown elements and any length that disagrees with the query, instead of guessing.
  Tabular output was used only by the test oracle, as a second reading of the same search.
* **Batches.** Queries go to BLAST+ at most 25 per process, under synthetic ids (`q1`, `q2`, …), so a long list shows progress and Stop
  takes effect between batches; a test proves the hits do not depend on the batch size.
* **Fail-closed checks.** For `blastn` on the plus strand, `blastp` and `tblastn` the aligned query text must equal the query at the
  reported coordinates; a hit outside its query is refused. A test replaces `blastn` with a program that damages its output and shows the refusal.
* **Damaged databases.** BLAST+ searched a truncated database without any error and returned wrong hits, and `blastdbcheck` was unreliable.
  The program therefore compares the size of the sequence file with the letters the index claims and refuses a shorter file
  (`integrity: size-checked`). This catches cut-off files; it is not a full verification, and alias/multi-volume databases are reported `not-checked`.
* **Windows.** BLAST+ takes arguments in the system code page, so a database path with non-ASCII letters is refused on Windows with the
  reason; temporary files are always addressed by relative names from a private folder. The adapter, service and window tests ran on a hosted Windows runner with BLAST+ 2.16.0 (all passed); the non-ASCII path refusal itself has no test on Windows.
* **Not built:** "Open hit region as a new case", hits kept as ranges that follow later edits (a result belongs to one revision and is marked
  stale when the case changes), remote BLAST.

The text below is the original plan.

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
