# Windows validation

**State: every automated gate PASSES on the hosted `windows-2022` runner (last full run `acde8d8`); real-hardware cases are NOT TESTED (no real monitor, no real DPI scaling, no owner machine).** The workflow
`.github/workflows/windows-portable.yml` has been run on a real Windows runner (eight recorded runs on this branch, table below). What it proves is
listed below, and so is what it cannot prove. Linux results are never used as Windows evidence. The owner's report "modifications are
not immediately visible" was **not reproduced** and is **not claimed fixed**: a pixel-level regression test (`e2e/repaint.e2e.ts`) passes
on the Windows runner, but the runner has no real monitor, so that is not proof about the owner's machine.

## 0. What ran on the Windows runner

Runner: GitHub-hosted `windows-2022`, Node 22, Electron 45.8.1, display set to 1920x1080 (the runner starts at 1024x768 and refuses 2560x1440).
Each gate runs even if an earlier one failed; the last step fails the job and names the failed gates.

| # | Commit | Result | What it taught |
| --- | --- | --- | --- |
| 1 | `cc839e9` | unit tests failed | CRLF checkout changed fixture bytes (`.gitattributes` now pins LF), case-colliding export names, a database handle left open |
| 2 | `fb8b798` | `pnpm check` PASS; package failed | the Electron binary was not downloaded (explicit step added) |
| 3 | `41ef9eb`, `1d3aed5` | package failed, then built | `pnpm deploy` stage on another drive than the checkout (stage now placed next to the checkout); 3,077 files |
| 4 | `b74666d` | e2e 34 failed / 208 passed | 1024x768 display (controls out of the window), CRLF in clipboard text, window size included the frame |
| 5 | `9cebe5a` | e2e 8 failed / 251 passed | window size vs content size (`useContentSize`), clipboard CRLF in 4 tests |
| 6 | `e03a1b5` | e2e 2 failed / 259 passed / 4 skipped | the two failures were the 1920x1080 view cases: the window cannot be larger than the screen |
| 7 | `6516616` | same 2 failures; installer smoke test **all 13 checks passed**; `verify:package` 5 of 6 | non-English folder-name defect found by probes (below) |
| 8 | `a4d7eeb`, `8a8b933`, `23bc48b` | unit 933 passed / 239 skipped; **e2e 261 passed / 4 skipped (51 of 52 files), 0 failed**; `verify:package` 5 of 6 | the two view cases pass with a screen-limited size check; the Arabic-folder launch is still failing in the packaged test (below) |
| 9 | `acde8d8` | **all gates PASS**: unit 933 passed / 239 conditional skips; `verify:package` **6 of 6**; e2e 261 passed / 4 skipped / 0 failed; installer smoke 13 of 13; job conclusion success | `fs.cpSync` garbled the Arabic destination name in the test (section 4) |
| 10 | `3c5eead` (after FASTQ trimming and tree drawing were added) | **all gates PASS**: unit 964 passed / 276 conditional skips; `verify:package` 6 of 6; e2e 266 passed / 4 skipped / 0 failed; installer smoke all checks passed; job conclusion success | the new FASTQ and tree windows work on Windows too |
| 11 | `753159e` (second view of the grid) | **all gates PASS**: unit 968 passed / 276 conditional skips; `verify:package` 6 of 6; e2e 273 passed / 4 skipped / 0 failed (run 50892751160); installer smoke all checks passed; job conclusion success | the split view's 7 window tests run on Windows; the owner's original rendering report is still not reproduced or claimed fixed (W3) |
| 12 | `a7034a3` (local BLAST+ search, split-view test) | **all gates PASS**: unit 974 passed / 297 conditional skips; `verify:package` 6 of 6; e2e 274 passed / 9 skipped / 0 failed (run 50897960026); installer smoke passed | the 5 BLAST+ window tests are skipped there (BLAST+ is not installed on the runner at that commit): **BLAST+ was not run on Windows at this commit** |
| 13 | `b0d4dce` (distance trees: models, bootstrap, Newick) | **FAIL, one unit test**: `apps/editor/test/tabs.test.ts` "200 rapid switches" timed out at the 30 s default (run 50899795694); gates after it ran: see the run | the same test took 18.2 s in run 11 and 8.9 s in run 14; on Linux it takes 0.23 s. Which part is slow on Windows (12 real imports into SQLite or the switches) was not isolated. Not a regression of the tree work (the test touches neither); its budget was raised to 120 s at `172fe93`, and that is a statement about runner load, not a fix of a defect found |
| 14 | `d6e6fc2` (FASTQ base editing) | **all gates PASS**: unit 1,006 passed / 303 conditional skips; `verify:package` 6 of 6; e2e 283 passed / 9 skipped / 0 failed (run 50901007453); installer smoke all checks passed; job conclusion success | trees and FASTQ editing pass the unit and window tests on Windows; BLAST+ tests still skipped (not installed). Artifacts of this run: `sequence-studio-windows-portable-UNSIGNED` (id 17482532360, 284,204,990 bytes) and `windows-ci-logs` (id 17482033232) |
| 15 | `e6c13ff` | **e2e 1 failed / 282 passed / 9 skipped** (run 50904109959); unit 1,006 passed; `verify:package` 6 of 6 | in the split-view consistency test `preview-card` never appeared after `c` and Enter; the probable cause (not proven) is that a key was sent before the draft existed. The same test passed in runs 12 and 14 and in runs 17 and 18. It now waits for the draft and repeats the key up to three times |
| 16 | `4e0ae1f` | **FAIL, one unit test** (run 50905489213): BLAST+ stop test left a working folder | real defect found by the first Windows run with BLAST+ installed: a stopped search was answered before the program had ended, so the folder it holds could not be removed; fixed at `6104a1d` (EV-U74) |
| 17 | `6c51b50` (CI installs BLAST+ 2.16.0 for the tests) | **all gates PASS**: unit 1,030 passed / 287 conditional skips; `verify:package` 6 of 6; e2e **288 passed / 4 skipped / 0 failed** (run 50905269693); installer smoke all checks passed | BLAST+ adapter (11), service (10) and window (5) tests ran on Windows and passed; the stop test of run 16 passed here by timing, so it was a race, now removed |
| 18 | `2365d5c` (final code of this session) | **all gates PASS**: unit 1,030 passed / 288 conditional skips; `verify:package` 6 of 6; e2e **288 passed / 4 skipped / 0 failed**; installer smoke all checks passed (run 50907341987, `windows-2022`, BLAST+ 2.16.0) | artifacts: `sequence-studio-windows-portable-UNSIGNED` (id 17483864894, 284,183,224 bytes, sha256 `22fe1b2de12d713c4f44dd47dbe20e2a6460610981e5244ef78bb421b259ce59`; holds the portable zip, its `.sha256` and the unsigned `*-Setup.exe`) and `windows-ci-logs` (id 17485547811) |
| 19 | `9eeda35` (Milestone 3 B1: FASTQ reads as a case, schema 5, export; before the guards and tests of the following commits) | **all gates PASS**: unit 1,057 passed / 297 conditional skips; `verify:package` 6 of 6; e2e **292 passed / 4 skipped / 0 failed** (includes the 4 new FASTQ-case window tests); installer smoke all checks passed (run 50978244363, `windows-2022`) | first Windows run of the case quality table, the schema 4 → 5 upgrade and the FASTQ export; W14 (real hardware) is still the owner's. Runs 20 and 21 follow |
| 20 | `1954239` (tests for derived cases and gaps; documentation) | **all gates PASS** (run 50979912485) | |
| 21 | `4db211b` (final code of B1: gap characters refused, duplicate-case check compares the quality's file and scale) | **all gates PASS**: unit 1,060 passed / 297 conditional skips; `verify:package` 6 of 6; e2e **292 passed / 4 skipped / 0 failed**; installer smoke all checks passed (run 50981338927, `windows-2022`) | the code of B1 is Windows-runner verified; hardware case W14 is the owner's. Later commits change documentation and benchmark records only |


Skipped on Windows, all conditional: 5 unit files / 276 tests (239 before Milestone 2 added oracle tests) need the Biopython, BCBio-GFF, scipy or MAFFT oracles and the real-data folders (`SEQSTUDIO_*`), none of which exist on the runner; `db-handle.test.ts` reads `/proc` (Linux only); 4 e2e tests need the real KAT file.

### Defects found only because a real Windows host was used

1. CRLF checkout changed bytes of fixtures and the clipboard returns CRLF: tests now compare normalised text; fixtures are pinned to LF.
2. Case-colliding names in an export test (NTFS is case-insensitive): fixed in the test data.
3. A database handle was not released before a folder was removed: fixed.
4. Packaging stage on another drive: fixed in `scripts/package.mjs`.
5. **A packaged program placed in a folder with non-English letters showed "Sequence Studio could not start its storage"** (the check that a request comes from the application's own page compared two address strings). Probes (run 7) showed that a copy made with `Copy-Item` into an Arabic-named folder failed while ASCII copies in every place worked. The check is now a path comparison (`apps/desktop/src/trust.ts`, tests `apps/desktop/test/trust.test.ts`); in run 8 the probe `I-temp-arabic-copy-item` launches and draws in 813 ms. Before this change the same probe showed the error screen.

### Open on Windows after run 9: nothing automated; only the hardware cases below

`e2e/package/package.pkg.ts` "runs from a copy in a folder with spaces and Arabic letters" failed in runs 7 and 8 because of `fs.cpSync` (section 4). With the corrected copy it passes (run 9, `acde8d8`, 7.4 s).

### Installer (NSIS, unsigned) on the runner

`scripts/win-installer-smoke.ps1`: silent per-user install exits 0; installed files equal the portable folder (3,152 files, `SequenceStudio.exe` byte-identical); the uninstall registry entry exists; the installed program starts and draws; installing the next build over it keeps user data and starts; silent uninstall removes the files and the registry entry and keeps the user data. All 13 checks passed (runs 7 and 8). SmartScreen behaviour and signing are not tested (unsigned).

## 1. What was prepared on Linux (and what it does and does not prove)
| Item | Where | Proves | Does not prove |
| --- | --- | --- | --- |
| Workflow `Windows portable build` (`windows-2022`, unsigned, artifact only) | `.github/workflows/windows-portable.yml` | see section 0 | anything about real monitors, DPI scaling, UNC paths, FAT/exFAT, antivirus locks |
| Transient-lock retry (EPERM/EBUSY/EACCES, win32 only), no-hard-link fallback (exFAT, FAT, some shares), case-insensitive protected-path comparison on win32/darwin, `bigint` file ids | `packages/adapters/src/atomic-write.ts`, tests `packages/adapters/test/atomic-windows.test.ts` (12) | the logic is correct when the platform and the file-system calls are *simulated* (injected `platform`, `rename`, `link`) | that real Windows antivirus/indexer locks, real FAT/exFAT or real network shares behave as simulated |
| Display-ratio hook (`useDevicePixelRatio`) and resize-before-paint (`flushSync` in `ResizeObserver`) | `apps/editor/src/hooks.ts`, `e2e/display.e2e.ts` | the canvas ratio follows CDP-emulated ratios 1.25 / 1.5 / 2 / 1 on Linux | that a real Windows monitor change, DPI scaling or per-monitor DPI move produces the same events |
| Packaged folder checks (`pnpm verify:package`), including worker files and branding digests | `scripts/verify-package.mjs`, `e2e/package/package.pkg.ts` | the **Linux** folder is complete | the Windows folder, the exe icon resource, the installer |

## 2. Procedure for the owner (or any Windows machine) — still required: W1 to W9 need real hardware

1. GitHub: *Actions → Windows portable build → Run workflow* on branch `claude/kind-ritchie-hcpm0s` (or the integration branch). Leave *Run the Electron end-to-end tests* on.
2. Record: runner image, run URL, each step's result, the artifact SHA-256 files. A red step is a finding, not something to retry until green.
3. Download the zip artifact; check its SHA-256 against the recorded file.
4. On a real Windows 10/11 machine, run `SequenceStudio.exe` from the unzipped folder, then each case below. Write the result next to the case in `release-gates.md`. W8 (installer) is covered on the runner by the smoke test; W1, W2 (real monitors), W4 (UNC, long path), W5 (read-only, FAT, share), W6 and W9 are not.

| # | Case | Expected |
| --- | --- | --- |
| W1 | Display scaling 100 %, 125 %, 150 %, 200 %: open a case, change scaling in Settings → System → Display while the program runs, then drag the window between a 100 % and a 150 % monitor | the grid, ruler, trace viewer text stay sharp and are re-drawn at once; no stale or blank band; no covered control |
| W2 | Resize and maximize/restore with the Find panel and the Inspector open | no covered or overlapping control, no stale frame after the resize stops |
| W3 | Quick edit: go to a column, press a letter, Delete then Enter, Ctrl+G then a number then Enter | the same results as `e2e/key-order.e2e.ts`; no lost key |
| W4 | Open a FASTA from a UNC path, a path above 260 characters, a path with Arabic letters and spaces, a name such as `CON.fasta` | refused or opened with a clear message; the original file is never changed |
| W5 | Export to a read-only folder, to a file open in another program, to a FAT/exFAT USB drive, to a network share | the failure is reported in plain words and the previous file is unchanged; on exFAT the export succeeds through the copy fallback |
| W6 | Kill the process (Task Manager) during a long alignment and during an edit; reopen | the case opens at its last saved revision; nothing is half-written; no case was created by the cancelled alignment |
| W7 | Restore a backup | the restored case equals the backup |
| W8 | Installer (`SequenceStudio-Setup.exe`, unsigned): install, start from the Start menu, install the next build over it, uninstall | the user data is kept on upgrade; the uninstaller removes the program, not the cases (unless chosen) |
| W9 | SmartScreen: the unsigned installer shows a warning | expected; signing is an owner decision and is not done |
| W10 | Split view: open a case, split the grid, edit in one pane, undo and redo, scroll, filter, change display scaling and switch case | both panes always show the same revision and the same cells; each pane scrolls on its own; the other case never shows this case's edit |
| W11 | BLAST+ (install the NCBI Windows build yourself; it is not shipped): Analyse → BLAST+, search the records against a FASTA file, then against a database built with `makeblastdb`; try a database path with spaces and one with non-English letters | the hit table matches `blastn -outfmt 6` run by hand; *Go to this hit* selects the same ungapped range; Stop leaves no `sstudio-blast-` folder in `%TEMP%`; **a path with non-English letters is untested on Windows and may be refused by BLAST+ itself, which is a limit of BLAST+ not of this program** |
| W12 | Trees: build NJ with Kimura and 100 bootstrap replicates, save as Newick, open the file in a second program (for example FigTree or Biopython), compare topology and support; import the file back | same topology; the support label is the percentage of replicates, never a probability; Stop during the bootstrap returns nothing |
| W13 | FASTQ editing: open a FASTQ, edit a base, save the edited reads as a new file; compare with the original in a text editor | the file is new (the original is unchanged); untouched bases keep their measured quality exactly; an edited or inserted base has no measured quality, so the save is refused unless you declare one quality value for all of them, and the declaration is written in the report |
| W14 | FASTQ reads as a case (Milestone 3 B1): in the trace viewer open a small FASTQ file, choose *Open trimmed reads as a case…* (cut-offs 0, shortest read 1), confirm; click a base and read the Inspector; change one base with Quick edit; close the program completely; start it again and open the case from the list; then *Export → FASTQ reads, with quality* | before the edit the Inspector says the base's quality was measured (a Q value) and counts 0 unknown; after the edit that base says *unknown* and the others keep their Q values, also after the restart and after Undo/Redo; the export refuses with a count until you give a quality (0 to 93) and then writes a new file whose edited base has exactly that quality and every other base its original one; the FASTQ file you opened is byte-identical to before |

## 3. What a failure should record

Windows version and build, scaling and monitor layout, the program version from *About*, the exact steps, a screenshot at the
actual scaling, and the file `…/user data/logs` if present. Do not report a fix from the Linux tests.

## 4. The Arabic-folder packaged test: cause found (test harness, not the program)

Probes `L1` to `L4` (`scripts/win-copy-probe.mjs`) on the runner: a copy of the packaged folder made by Node's `fs.cpSync` into an ASCII folder is complete (3,153 files, 386,892,435 bytes, 0 missing) and starts, also when its longest path is over 260 characters. The same call with a destination named with Arabic letters created **no folder with those letters**; the parent folder instead held a folder with garbled letters (code points `d8 b9 d9 ...`). So `fs.cpSync` on this Node version mishandles non-ASCII destination names on Windows, the test looked for the copy where it was not, and the launch failed with "The system cannot find the path specified". The program was never run from a copy in that case. The packaged test now copies file by file (`copyTree` with `mkdirSync` and `copyFileSync`, which keep the letters). `Copy-Item` and `robocopy` copies into Arabic-named folders always worked, and since `trust.ts` the program draws from them. No product code calls `fs.cpSync`; `scripts/build.mjs` and `scripts/package.mjs` do, so building from a checkout whose path has non-English letters on Windows is **not verified** (recorded in `known-limits.md`).
