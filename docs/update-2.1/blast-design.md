# BLAST workflow: design and what was built

Status: **implemented, validated on Linux (BLAST+ 2.12.0) and run on a hosted Windows runner (BLAST+ 2.16.0, EV-U69, EV-U74); what BLAST+ does with folders that have spaces or non-ASCII letters was measured there (EV-U107, "Folder names on Windows" below); a real Windows machine is not covered.** The first version follows the scope below. **Milestone 3 section C added (EV-U81 to EV-U83):** hits that follow edits and open as a case (`analysis.blastLocate`, `analysis.blastHitCase`), databases built and managed in the program (`analysis.blastDbList/Build/Remove`, subject kind `built`), and the XML of a search run elsewhere (`analysis.blastImport`); the "not decided" items below that they settle are said in each EV row.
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
* **Windows.** Temporary files are addressed by relative names from a private working folder. The adapter, service and window tests ran on a hosted Windows runner with BLAST+ 2.16.0 (all passed, counts in `windows-validation.md`). What BLAST+ does with a space or with non-ASCII letters in a folder name was measured on that runner (next section); the earlier assumption that it "takes arguments in the system code page" was **not** what the measurement showed, and the rules built on it were replaced.
* **Not built:** "Open hit region as a new case", hits kept as ranges that follow later edits (a result belongs to one revision and is marked
  stale when the case changes), remote BLAST.

## Folder names on Windows (measured, Milestone 3 A5, EV-U107)

`scripts/win-blast-path-probe.mjs` ran BLAST+ 2.16.0 on the hosted `windows-2022` runner (job `blast-paths` of the workflow
`windows-non-ascii.yml`, run 51724145388; the folder names are built from code points). It tries `makeblastdb`, `blastn` and
`blastdbcmd` with the file names given as absolute paths or as relative names from the working folder, in a folder that is plain, has
a space, has accented letters (three letters of the Western European code page), has four Arabic letters, or is plain but under the
Public folder. What it printed, and what the adapter now does about each result:

| Folder the database or the working folder is in | What BLAST+ 2.16.0 did | What the adapter does |
| --- | --- | --- |
| plain (ASCII, no space) | every command works, with absolute or relative names | nothing special |
| **a space in the database path** | `-db "C:\a b\db"` (inside double quotes) works for `blastn` and `blastdbcmd`; the same path without quotes fails ("Database memory map file error"). Node quotes an argument that has a space, and BLAST+ still splits it, so the quotes have to be part of the argument | `dbArgument` puts the prefix in double quotes when it holds a space; a prefix with a double quote is refused with the reason |
| **`makeblastdb` run in, or told to write to, a folder with a space** | exit 3 ("Database memory map file error") and no `.njs` file; an absolute `-out` with a space fails to parse even inside double quotes ("Please provide a database name using -out"). `blastn` run in such a folder works | `makeblastdb` always runs in a working folder with a plain path (`blastWorkRoot`), and its files are copied into the final folder, which may have spaces |
| **accented or Arabic letters in the folder** | `makeblastdb` cannot create its index there ("LMDB runtime error: mdb_env_open", also for the three accented letters of the Western European code page); a database in such a folder cannot be opened (`blastn` and `blastdbcmd` fail), and a query file given by an absolute path in such a folder is "not accessible". But `blastn` and `blastdbcmd` **run with their working folder in such a folder work**, with a relative query name and a plain database path | a database path with such letters is refused with the reason (`pathProblem`, now saying that both kinds of letters were refused); a search of a plain-path database is not affected by the working folder, so it is not refused |
| plain folder under the Public folder | works as the plain one | not used (see below) |
| the short (8.3) form of a folder with a space | **not measured**: the runner's volume has 8.3 names off, so there was no short form to try | `blastWorkRoot` tests the path as it is |

What this means for a person:

* The folder the program keeps its built databases in is `blast-databases` under the profile folder, which is `studio` inside Electron's
  `userData` (the installer smoke test treats it as `%APPDATA%\Sequence Studio`; the real path was not printed on the runner). The
  product name has a space, so that path **has a space** on an installed program, and before this change a database built in the program could not be built (exit 3) and, if it
  had been, could not have been searched. The window tests of the program's databases use a profile folder with spaces
  (`e2e/blast.e2e.ts`), and the adapter test builds and searches a database in `Jane  Smith/blast dbs`; on the runner the unit step
  failed with exit 3 from `makeblastdb` before the working-folder change (run 51723424317) and passes after it (run 51724145388, 54
  passed, 3 skipped).
* **A Windows user name with letters that are not plain ASCII** (so that `%APPDATA%` has them) cannot use the databases the program
  builds: BLAST+ cannot open them. The program says so instead of failing inside BLAST+. Searching a FASTA file or the other records
  works, **if** the temporary folder is plain: when it is not (a space, or such letters), a search of sequences and a database build
  stop with a message naming the cause and asking for a `TEMP` with a plain name, such as `C:\Temp`. Windows often gives `TEMP` in its
  short form, which is plain; whether that holds on a machine with such a user name was not seen. A search of a database with a plain
  path works whatever the temporary folder is called (tested on the runner with a `TEMP` that has a space and one with Arabic letters).
* What was **not** done, deliberately: writing the working files into a shared folder such as the Public folder when the temporary
  folder is not plain (sequences would be readable by other users of the computer for the length of the run); copying a database to a
  plain folder for each search (a database can be large); asking Windows for short names with a command line. Each is a decision for
  the owner if a user with such a name is a use case (`known-limits.md`).
* IQ-TREE was **not** probed; its adapter also runs in a working folder under the temporary folder.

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
4. Windows: spaces and non-ASCII letters in the database path (measured, see "Folder names on Windows"), and the executable found in the program's folder.

## Not decided here

Remote search, taxonomy filters, building the result into a tree, and the licence/redistribution of BLAST+ binaries inside the package
(the first version asks the person to install BLAST+ themselves; the package contains no BLAST+ code).
