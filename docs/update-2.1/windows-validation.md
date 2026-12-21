# Windows validation (owner-side procedure)

**State: BLOCKED.** No Windows host was available to any session of Update 2.1. Nothing below has been run. No statement that the
program is "Windows-verified", "Windows-ready" or that the owner's Windows visual-update report is fixed is made anywhere in
this repository. This file is the exact procedure that turns BLOCKED into PASS or into a recorded failure.

## 1. What was prepared on Linux (and what it does and does not prove)

| Item | Where | Proves | Does not prove |
| --- | --- | --- | --- |
| Manual workflow `Windows portable build` (`windows-2022`, unsigned, no upload except the run's own artifact store) | `.github/workflows/windows-portable.yml` | nothing yet: never run | that the build, package, installer or e2e pass on Windows |
| Transient-lock retry (EPERM/EBUSY/EACCES, win32 only), no-hard-link fallback (exFAT, FAT, some shares), case-insensitive protected-path comparison on win32/darwin, `bigint` file ids | `packages/adapters/src/atomic-write.ts`, tests `packages/adapters/test/atomic-windows.test.ts` (12) | the logic is correct when the platform and the file-system calls are *simulated* (injected `platform`, `rename`, `link`) | that real Windows antivirus/indexer locks, real FAT/exFAT or real network shares behave as simulated |
| Display-ratio hook (`useDevicePixelRatio`) and resize-before-paint (`flushSync` in `ResizeObserver`) | `apps/editor/src/hooks.ts`, `e2e/display.e2e.ts` | the canvas ratio follows CDP-emulated ratios 1.25 / 1.5 / 2 / 1 on Linux | that a real Windows monitor change, DPI scaling or per-monitor DPI move produces the same events |
| Packaged folder checks (`pnpm verify:package`), including worker files and branding digests | `scripts/verify-package.mjs`, `e2e/package/package.pkg.ts` | the **Linux** folder is complete | the Windows folder, the exe icon resource, the installer |

## 2. Procedure for the owner (or any Windows machine)

1. GitHub: *Actions → Windows portable build → Run workflow* on branch `claude/kind-ritchie-hcpm0s` (or the integration branch). Leave *Run the Electron end-to-end tests* on.
2. Record: runner image, run URL, each step's result, the artifact SHA-256 files. A red step is a finding, not something to retry until green.
3. Download the zip artifact; check its SHA-256 against the recorded file.
4. On a real Windows 10/11 machine, run `SequenceStudio.exe` from the unzipped folder, then each case below. Write the result next to the case in `release-gates.md`.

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

## 3. What a failure should record

Windows version and build, scaling and monitor layout, the program version from *About*, the exact steps, a screenshot at the
actual scaling, and the file `…/user data/logs` if present. Do not report a fix from the Linux tests.
