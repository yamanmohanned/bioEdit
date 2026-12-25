# Release gates (Update 2.1, Milestone 1 checkpoint)

Branch `claude/kind-ritchie-hcpm0s`; the milestone started at `fa1346a79a05b795d688b7d74562e34bb1befcbd`. Results below were produced at commit `3c5eead` (Linux and Windows, every gate) after Milestone 2's FASTQ trimming and tree drawing were added; benchmarks were re-run on the same code. Linux: x64 container, Xvfb 2560x1440, Electron 45.8.1, Node 22. Windows: GitHub-hosted `windows-2022`, display 1920x1080.

| Gate | Linux | Windows (hosted runner) | Evidence |
| --- | --- | --- | --- |
| Lint (`pnpm lint`) | PASS | PASS (inside `pnpm check`) | 129 source files, 13 rules, 450 text files audited, no violations |
| Typecheck (`pnpm typecheck`) | PASS | PASS (inside `pnpm check`) | clean |
| Unit / application (`pnpm test`) | PASS: 103 files, **1,360 passed, 0 skipped** with all oracles and real-data folders | PASS: 98 files passed and 5 skipped, **964 passed**, 276 skipped | see "Skipped tests" |
| End-to-end, real Electron window (`pnpm test:e2e`) | PASS: 53 files, **270 passed, 0 skipped** (KAT file set) | PASS: 52 files passed and 1 skipped, **266 passed**, 4 skipped, 0 failed | `windows-validation.md` |
| Production build (`pnpm build`) | PASS | PASS | |
| Package folder (`pnpm package`, `pnpm verify:package`) | PASS: 3,080 files, static checks, **6** packaged tests | **PASS: 6 of 6** (`3c5eead`; the Arabic-folder test passes after two fixes: the page check in `trust.ts` and a test copy that keeps the letters) | `windows-validation.md` section 4 |
| Benchmarks (`pnpm bench`) | PASS 8 of 8, no regression against the baseline (table below) | not run (software rendering; not comparable) | `docs/benchmarks.md` |
| Installer (NSIS, unsigned) | script compiled against a stub folder | **PASS**: silent install, same files as the portable folder, starts and draws, upgrade keeps user data, uninstall removes program and registry entry and keeps user data (13 of 13 checks) | `scripts/win-installer-smoke.ps1` |
| Real-data and oracle validation | PASS | not applicable (no oracles on the runner) | `real-data-validation.md`, `scientific-validation.md` |
| Real monitors, per-monitor DPI, UNC and long paths, FAT/exFAT, antivirus locks, SmartScreen | not applicable | **NOT TESTED** (no such host) | `windows-validation.md` W1 to W9; the owner's worksheet is `owner-checklist.md` |
| Build and package from a checkout with Arabic letters and a space in its path | not applicable | **PASS on the runner** (run 51724503856: install, build, package, `verify:package` 6 of 6) after two defects of the build scripts were fixed | EV-U106, `windows-validation.md` §4 |
| BLAST+ with a space or non-ASCII letters in a folder name | database in a folder with spaces searched and built (Linux, BLAST+ 2.12.0) | **MEASURED and PASS on the runner** (BLAST+ 2.16.0): spaces work, accented and Arabic letters are refused with the measured reason; 54 BLAST+ tests passed, 3 skipped by design | EV-U107, `blast-design.md` |
| Owner's Windows "changes not immediately visible" | not reproduced | **NOT REPRODUCED, NOT CLAIMED FIXED** (the pixel regression test passes on the runner) | EV-U47, EV-U65 |
| Signing | NOT DONE | NOT DONE | owner decision |

**Release candidate: NOT declared.** Mandatory gates that are not green: the Windows hardware cases (W1 to W7, W9), B02 items still open (screen-reader and user testing), the B01 remainder (see `requirements-matrix.md`). A Windows-ready or research-ready claim is not made. (The numbers above are those of the end of Milestone 1; Milestone 2 additions are tested in their own files and listed in `milestone-checklist.md`.)

## Performance against the baseline (`docs/benchmarks.md`, Linux, software rendering)

| Measure | Baseline (session 3) | Now |
| --- | --- | --- |
| key-to-paint p95 | 31.3 ms | 31.5 ms (noise) |
| 100 x 10,000 first paint, median | 334 ms | 322 ms |
| 1,000 x 50,000 stress preview | 3,052 ms | 3,066 ms (noise); 903 ms after Milestone 3 F3 (EV-U96; 3,920 ms before it on the same machine that day) |
| cold launch, median | not recorded | 440 ms |

## Skipped tests: classification

Every skip is conditional. None is obsolete, none hides a failing assertion, none was added to get a run green.

| Skipped when | Files / tests | Kind |
| --- | --- | --- |
| `SEQSTUDIO_ABIF_DIR`, `_FASTQ_DIR`, `_ALIGNMENT_DIR`, `_GENBANK_DIR`, `_EMBL_DIR`, `_GFF3_DIR`, `_KAT_FASTA`, `_ANOLIS_FST` are unset | real-data tests | conditional: third-party files, offline by default |
| Python with Biopython 1.89, BCBio-GFF 0.7.1, scipy 1.18.1 not on PATH; MAFFT absent | oracle tests | conditional: independent oracles are not installed (on the Windows runner too) |
| `db-handle.test.ts` | 1 file | platform-specific: reads `/proc/self/fd` (Linux only) |
| not Windows | 1 test in `blast.test.ts` (Milestone 3 A5: a temporary folder with a space or Arabic letters) | platform-specific: Windows only; it ran on the runner (EV-U107). It is the one unit test skipped on Linux; three BLAST+ tests that use a POSIX shell wrapper are skipped on Windows (`skipIf(win32)`) |
| e2e: real KAT file absent | 4 tests, 1 file | conditional, as the real-data rows |

On Linux with every variable set and every oracle installed nothing is skipped (1,360 of 1,360 unit tests, 270 of 270 e2e tests; the unit runs need `PATH` with the Biopython virtual environment and `SEQSTUDIO_ABIF_DIR=<Tests>/Abi`, `SEQSTUDIO_FASTQ_DIR=<Tests>/Quality`, and the Biopython `Tests` folder itself for the alignment, GenBank and EMBL variables). Without them the Linux default is about 4 files / 232 tests skipped.

## Intermittents (history)

**Intermittent, now captured:** the `layout.e2e.ts` case that opens the Find panel at 1440x900 and 150% text failed in 1 of about 17 full runs (and in 2 earlier runs right after a rebuild), with `button[pane-toggle] "Collapse the review pane" is covered by div` measured at the moment the search box took focus. It passed alone 3 of 3 and in the next full runs. The cause is **not proven**; the working explanation is a short re-layout of the toolbar after a panel docks, caught by a measurement that was taken immediately. The check now polls for up to 3 s and still fails if the overlap does not go away, so a persistent overlap would be caught; a transient one is not reported. **Second intermittent, Go to dialog:** in 3 of about 20 runs of `goto.e2e.ts` (right after a rebuild, and once in a full run) a Ctrl+G was ignored or Escape did not close the dialog; it did not reproduce in 16 further runs, also under CPU load. Cause not proven (working explanation: focus had not yet returned to the grid when the next key was sent). Two changes: the test now waits for the dialog to close and for focus to be back in the grid, and every dialog now also closes on Escape when focus has strayed outside it (`Modal`). The last full run, 155/155, was made with both. With xvfb-run's default 640x480 screen 8 layout tests fail (screen too small), not a product change.

Milestone 1 note: on the Windows runner `layout.e2e.ts` passed in the last two runs; the overlap still has no proven root cause.
