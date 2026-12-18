# Release gates (Update 2.1)

Re-run 2026-12-18 on the same Linux container class after the session-2 features (lint, typecheck, test, build, e2e, package, verify:package all green).
Environment of the results below: Linux x64 container, Xvfb 2560x1440, Electron 45.8.1, Node 24.24 runtime. No Windows host.

| Gate | State | Evidence |
| --- | --- | --- |
| Lint (`pnpm lint`) | PASS | 88 source files, 13 rules, no violations |
| Typecheck (`pnpm typecheck`) | PASS | clean |
| Unit / application (`pnpm test`) | PASS | 47 files, **474** tests run, 2 files / 205 tests skipped (real-data tests, offline by default; they pass when their `SEQSTUDIO_*` folders are set, see `real-data-validation.md`) |
| End-to-end (`xvfb-run -s "-screen 0 2560x1440x24" pnpm test:e2e`) | PASS | 24 files, **139** tests run, 1 file / 4 tests skipped (one scene failed once during this session when the mode switch lengthened the status bar; fixed, EV-U25). **Intermittent:** one `layout.e2e.ts` case (a different size each time) failed in 2 of about 14 runs right after a rebuild and then passed in 13 consecutive runs and in the full run; the failing output was not captured and the cause is not established (no layout code was changed in that milestone, and the case measures 250 ms after load). With xvfb-run's default 640x480 screen 8 layout tests fail (screen too small), not a product change. |
| Packaged Linux folder (`pnpm package`, `pnpm verify:package`) | PASS | 3,052 program files, static checks incl. branding digests, **5** packaged tests |
| Benchmarks | NOT RE-RUN | earlier numbers only |
| A: files-to-file correctness with real KAT bytes | **PASS (Linux only)** | 53 x 4,343 real file, SHA-256 `db89dd37c9bdd7b491968298128cb9233e53a11d2b55685961d83f9dd26dae4d`; `kat-real.test.ts` 3/3 and `e2e/kat-real.e2e.ts` 4/4 with `SEQSTUDIO_KAT_FASTA` set. The owner's report is not reproduced; see EV-U04. |
| Real unaligned DNA (`anolis-raw.fst`) | PASS | `anolis-real.test.ts` 1/1 with `SEQSTUDIO_ANOLIS_FST` set |
| A: Windows validation, portable zip, installer upgrade/uninstall, DPI 100–200%, UNC/long paths | **BLOCKED** | no Windows host; `windows-portable.yml` unrun |
| Windows exe icon (rcedit) | **UNVERIFIED** | code path exists in `scripts/package.mjs`; `verify-package.mjs` will check the exe embeds all 7 images on Windows |
| Installer (NSIS) | PARTIAL | script compiled on Linux against a stub folder; not run |
| Signing | NOT DONE | owner decision; nothing is signed |
| Gates B–F | NOT STARTED | |

A Windows-ready or research-ready claim is **not** made.
