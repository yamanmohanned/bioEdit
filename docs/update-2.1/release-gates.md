# Release gates (Update 2.1)

Re-run 2026-12-29 on the same Linux container class after the session-2 features (the latest: block delete and fill, EV-U46) (lint, typecheck, test, build, e2e, package, verify:package all green).
Environment of the results below: Linux x64 container, Xvfb 2560x1440, Electron 45.8.1, Node 24.24 runtime. No Windows host.

| Gate | State | Evidence |
| --- | --- | --- |
| Lint (`pnpm lint`) | PASS | 120 source files, 13 rules, 412 text files audited, no violations |
| Typecheck (`pnpm typecheck`) | PASS | clean |
| Unit / application (`pnpm test`) | PASS | 86 files, **915** tests run, 4 files / 234 tests skipped (real-data tests, offline by default; they pass when their `SEQSTUDIO_*` folders are set, see `real-data-validation.md`: with the GenBank, EMBL, GFF3 and alignment folders, 88 files, **1,198** tests run, 71 skipped, including the Biopython MSF files, the alignment oracle (57 files) and the GFF3, GenBank and EMBL export tests on real files) |
| End-to-end (`xvfb-run -s "-screen 0 2560x1440x24" pnpm test:e2e`) | PASS | 37 files, **231** tests run, 1 file / 4 tests skipped (block delete and fill: first full run, no failure; the ten new real-window tests delete and fill a block with the keyboard, the form and the menu, refuse removal of columns that other rows use, and bring a fill back after a crash; one older test was rewritten because Enter on several rows now opens the fill form instead of refusing) |
| Packaged Linux folder (`pnpm package`, `pnpm verify:package`) | PASS | 3,065 program files (3,068 in the previous run although no module was added: `pnpm package` installs the production dependencies afresh and the lockfile did not change; the small difference between runs was not traced), static checks incl. branding digests, **5** packaged tests |
| Benchmarks | NOT RE-RUN | earlier numbers only |
| A: files-to-file correctness with real KAT bytes | **PASS (Linux only)** | 53 x 4,343 real file, SHA-256 `db89dd37c9bdd7b491968298128cb9233e53a11d2b55685961d83f9dd26dae4d`; `kat-real.test.ts` 3/3 and `e2e/kat-real.e2e.ts` 4/4 with `SEQSTUDIO_KAT_FASTA` set. The owner's report is not reproduced; see EV-U04. |
| Real unaligned DNA (`anolis-raw.fst`) | PASS | `anolis-real.test.ts` 1/1 with `SEQSTUDIO_ANOLIS_FST` set |
| A: Windows validation, portable zip, installer upgrade/uninstall, DPI 100–200%, UNC/long paths | **BLOCKED** | no Windows host; `windows-portable.yml` unrun |
| Windows exe icon (rcedit) | **UNVERIFIED** | code path exists in `scripts/package.mjs`; `verify-package.mjs` will check the exe embeds all 7 images on Windows |
| Installer (NSIS) | PARTIAL | script compiled on Linux against a stub folder; not run |
| Signing | NOT DONE | owner decision; nothing is signed |
| Gates B–F | NOT STARTED | |

A Windows-ready or research-ready claim is **not** made.
