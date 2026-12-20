# Release gates (Update 2.1)

Re-run 2026-12-18 on the same Linux container class after the session-2 features (lint, typecheck, test, build, e2e, package, verify:package all green).
Environment of the results below: Linux x64 container, Xvfb 2560x1440, Electron 45.8.1, Node 24.24 runtime. No Windows host.

| Gate | State | Evidence |
| --- | --- | --- |
| Lint (`pnpm lint`) | PASS | 114 source files, 13 rules, 387 text files audited, no violations |
| Typecheck (`pnpm typecheck`) | PASS | clean |
| Unit / application (`pnpm test`) | PASS | 71 files, **722** tests run, 4 files / 231 tests skipped (real-data tests, offline by default; they pass when their `SEQSTUDIO_*` folders are set, see `real-data-validation.md`) |
| End-to-end (`xvfb-run -s "-screen 0 2560x1440x24" pnpm test:e2e`) | PASS | 34 files, **205** tests run, 1 file / 4 tests skipped (**Row filtering run:** one full run failed on `feature-track.e2e.ts` and an earlier one on `flat-export.e2e.ts`; both pressed Enter immediately after Delete in Quick edit, before the confirming chip had appeared, and the key was lost. The same loss reproduces on the previous commit with a test that presses Enter at once (9 to 17 of 30 trials lost there, 15 to 18 of 30 now), so it is not caused by row filtering; both tests now wait for the confirming chip, the same way the other Quick edit tests do. A person who types Delete and Enter faster than the preview arrives can still lose the Enter; the status shows the pending edit, so nothing is applied silently. Last full run: 201 passed (residue groups added 10 real-window tests). Earlier note: one scene failed once during this session when the mode switch lengthened the status bar; fixed, EV-U25). **Intermittent, now captured:** the `layout.e2e.ts` case that opens the Find panel at 1440x900 and 150% text failed in 1 of about 17 full runs (and in 2 earlier runs right after a rebuild), with `button[pane-toggle] "Collapse the review pane" is covered by div` measured at the moment the search box took focus. It passed alone 3 of 3 and in the next full runs. The cause is **not proven**; the working explanation is a short re-layout of the toolbar after a panel docks, caught by a measurement that was taken immediately. The check now polls for up to 3 s and still fails if the overlap does not go away, so a persistent overlap would be caught; a transient one is not reported. **Second intermittent, Go to dialog:** in 3 of about 20 runs of `goto.e2e.ts` (right after a rebuild, and once in a full run) a Ctrl+G was ignored or Escape did not close the dialog; it did not reproduce in 16 further runs, also under CPU load. Cause not proven (working explanation: focus had not yet returned to the grid when the next key was sent). Two changes: the test now waits for the dialog to close and for focus to be back in the grid, and every dialog now also closes on Escape when focus has strayed outside it (`Modal`). The last full run, 155/155, was made with both. With xvfb-run's default 640x480 screen 8 layout tests fail (screen too small), not a product change. |
| Packaged Linux folder (`pnpm package`, `pnpm verify:package`) | PASS | 3,068 program files, static checks incl. branding digests, **5** packaged tests |
| Benchmarks | NOT RE-RUN | earlier numbers only |
| A: files-to-file correctness with real KAT bytes | **PASS (Linux only)** | 53 x 4,343 real file, SHA-256 `db89dd37c9bdd7b491968298128cb9233e53a11d2b55685961d83f9dd26dae4d`; `kat-real.test.ts` 3/3 and `e2e/kat-real.e2e.ts` 4/4 with `SEQSTUDIO_KAT_FASTA` set. The owner's report is not reproduced; see EV-U04. |
| Real unaligned DNA (`anolis-raw.fst`) | PASS | `anolis-real.test.ts` 1/1 with `SEQSTUDIO_ANOLIS_FST` set |
| A: Windows validation, portable zip, installer upgrade/uninstall, DPI 100–200%, UNC/long paths | **BLOCKED** | no Windows host; `windows-portable.yml` unrun |
| Windows exe icon (rcedit) | **UNVERIFIED** | code path exists in `scripts/package.mjs`; `verify-package.mjs` will check the exe embeds all 7 images on Windows |
| Installer (NSIS) | PARTIAL | script compiled on Linux against a stub folder; not run |
| Signing | NOT DONE | owner decision; nothing is signed |
| Gates B–F | NOT STARTED | |

A Windows-ready or research-ready claim is **not** made.
