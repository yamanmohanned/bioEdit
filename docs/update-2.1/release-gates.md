# Release gates (Update 2.1)

Environment of the results below: Linux x64 container, Xvfb 2560x1440, Electron 45.8.1, Node 24.24 runtime. No Windows host.

| Gate | State | Evidence |
| --- | --- | --- |
| Lint (`pnpm lint`) | PASS | 73 source files, 13 rules, no violations |
| Typecheck (`pnpm typecheck`) | PASS | clean |
| Unit / application (`pnpm test`) | PASS | 29 files, **326** tests (314 baseline + 12 new) |
| End-to-end (`xvfb-run pnpm test:e2e`) | PASS | 16 files, **96** tests (89 baseline + 7 new) |
| Packaged Linux folder (`pnpm package`, `pnpm verify:package`) | PASS | 3,042 program files, static checks incl. branding digests, **5** packaged tests (4 baseline + 1 new) |
| Benchmarks | NOT RE-RUN | earlier numbers only |
| A: files-to-file correctness with real KAT bytes | BLOCKED | zenodo.org not reachable |
| A: Windows validation, portable zip, installer upgrade/uninstall, DPI 100–200%, UNC/long paths | **BLOCKED** | no Windows host; `windows-portable.yml` unrun |
| Windows exe icon (rcedit) | **UNVERIFIED** | code path exists in `scripts/package.mjs`; `verify-package.mjs` will check the exe embeds all 7 images on Windows |
| Installer (NSIS) | PARTIAL | script compiled on Linux against a stub folder; not run |
| Signing | NOT DONE | owner decision; nothing is signed |
| Gates B–F | NOT STARTED | |

A Windows-ready or research-ready claim is **not** made.
