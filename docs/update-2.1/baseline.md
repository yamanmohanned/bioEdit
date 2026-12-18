# Update 2.1 baseline

Recorded 2026-12-18 in a Linux x64 container (kernel 6.18, Node 22.23 build, Electron 45.8.1 runtime for the Electron tests, Xvfb 2560x1440).

| Item | Value |
| --- | --- |
| Specification | `prompt_2_update_1.md` at `origin/claude/laughing-ritchie-l6nx3m` (`1d87636`); branding assets `7f106a4` |
| Implementation base (verified, not assumed) | `6ce74e7` on `origin/claude/laughing-ritchie-l6nx3m`: contains the tested editor (`727831b` code head of the earlier handoff) |
| Working branch | `claude/wizardly-brahmagupta-sk11wk`, fast-forwarded to `7f106a4` before any edit |
| `pnpm install --frozen-lockfile` | lockfile up to date |
| `pnpm lint` | 71 source files, 13 rules, no violations |
| `pnpm typecheck` | clean (strict, `noUncheckedIndexedAccess`) |
| `pnpm test` | **314 passed**, 26 files (matches the earlier handoff) |
| `pnpm test:e2e` | not run before the first edit; first full run after A01/branding work is in `release-gates.md` |
| Benchmarks | **not re-run in this session**; the numbers in `docs/benchmarks.md` remain the earlier, same-machine record and make no claim about this build |
| Windows | not available: **BLOCKED** (see `release-gates.md`) |
| Network | `zenodo.org` is refused by the session's network policy; the public KAT/anolis files could not be fetched (see `real-data-validation.md`) |

The earlier reports in `docs/status.md` (314 unit, 89 end-to-end, 4 packaged, 8 benchmarks) were reproduced for the unit tests only
at the start of this session. They are history, not new evidence for the other suites.

## Stale or unverified documentation noted

* `docs/status.md` says "Windows was not built or tested": still true. `.github/workflows/windows-portable.yml` has never run.
* Packaging recorded `installer: none`. This is still the BUILD-INFO value of the portable folder; an NSIS script now exists but has only been compiled against a stub folder on Linux.
* The original owner report (53 x 4,343 `KAT-alignment.fasta`) cannot be replayed on its real bytes here.
