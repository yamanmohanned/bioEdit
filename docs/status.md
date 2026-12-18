# Project status record

Updated 2026-12-18 at the end of the takeover. Development branch `claude/laughing-ritchie-l6nx3m` of `yamanmohanned/bioEdit`,
started from `901c85a` (the tip of `main-agg9wb`). Governing files: `claude.md`, `prompt.md`, `plane.md`,
`Sequence_Studio_Update_Prompt.md`. **Read `handoff.md` first**: it has the defect matrix B01–B10, the commands that were run and
their real results, and what is left. This file is the release checklist.

> **Update 2.1 (in progress):** see `docs/update-2.1/` (`handoff.md`, `release-gates.md`). Phase A01 fixes and branding are done on Linux; Windows and Phases B–F are open.

## Where things stand

Sequence Studio is a working offline desktop editor for reviewing aligned and unaligned sequence records: Electron shell,
React/Vite editor with layered Canvas 2D, NestJS application layer, SQLite per case, original snapshot kept immutable by digest,
every edit a revision in a tree, previews before every change, exports that never overwrite a source. P0–P6 of `plane.md` are
built and checked on **Linux only**. P7 is future research and is not started. **Windows was not built or tested: runtime
validation is pending** (a manual workflow, `.github/workflows/windows-portable.yml`, is prepared and has never been run).

The takeover added: the fixes for B01–B10, exact literal Find/Replace with atomic bulk edits (no 1,000 cap), gap tools, protected
ranges, deletion marks, English-only strings with stable aliases, a redesigned shell (tabs, grouped toolbar, status bar, resizable
review pane), row reordering and case renaming, safer export (truncation detection, old destination kept until the new one verifies)
and a measured layout check at four window sizes and four text sizes.

## Release checklist (plane.md P6) item by item

| Item | State | Where |
| --- | --- | --- |
| E01 has a visible status | **PARTIAL**, stated at the top of the register | `evidence.md` |
| A01, V01–V05, W01–W08, F01–F05, R01–R06 have real results | done; see the test map below. No failing test is hidden; blocked and unsupported formats are in the matrix | `format-matrix.md`, tests |
| Strict type checks, lint, domain examples, randomized edit/undo, NestJS integration tests with disposable SQLite, Electron end-to-end | done. ESLint itself is not used (typescript-eslint does not support TypeScript 7.1); `scripts/lint.mjs` and strict compiler flags stand in | `operator-guide.md` |
| Portable build, offline launch, app restart, migration, backup restore, paths with spaces and Arabic | done on Linux x64. File associations: none provided (files named on the command line open as a preview). **Windows build: not done** | `package.pkg.ts`, `recovery.e2e.ts`, `migrate.test.ts` |
| Focus order, contrast, screen-reader output, light and dark screenshots | focus order, contrast and screenshots done; **screen reader not tested** | `design-review.md`, `walkthrough.md`, `docs/screenshots/` |
| Packaged code excludes test providers and debug endpoints; renderer lacks privileged APIs; inputs bounded; no network attempts | done and tested against the packaged folder | `verify-package.mjs`, `package.pkg.ts`, `network.e2e.ts` |
| Runnable artifact or exact commands, startup guide, format matrix, shortcut sheet, recovery steps, limitations, signing recorded | done. Signing: **none, unsigned**; no installer | `operator-guide.md`, `format-matrix.md`, `shortcuts.md`, `known-limits.md` |
| Compare equivalent tasks only | The old program could not be run here. New measurements stand alone; no comparison or preference is claimed | `benchmarks.md`, `workflows.md` |

## Last results (2026-12-18, Linux x64 container, Electron 45.8.1, Node 22.23 build / 24.24 runtime)

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | lockfile up to date |
| `pnpm lint` (`node scripts/lint.mjs`) | 71 source files, 13 rules, 251 text files audited for non-English script, no violations |
| `pnpm typecheck` | `tsc -b`, `tsc -p apps/editor --noEmit`, `tsc -p tsconfig.tests.json`: clean with `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns` |
| `pnpm check` | 26 files, **314 tests passed** |
| `xvfb-run -a -s "-screen 0 2560x1440x24" pnpm test:e2e` | 14 files, **89 tests passed** (rebuild first: `pnpm build`) |
| `pnpm package`, `pnpm verify:package` | 3,038 program files; static checks passed; **4 packaged tests passed** (Xvfb) |
| `xvfb-run … pnpm bench` | 8 tests passed; numbers in `benchmarks.md`; bulk scale in `handoff.md` |

## Test map (acceptance ids → files)

| Id | Meaning | Tests |
| --- | --- | --- |
| A01 | worked acceptance case | `packages/domain/test/a01.test.ts`, `packages/application/test/a01.test.ts`, `e2e/a01.e2e.ts` |
| V01–V05 | reading and review experience, layout at 100%, 125%, 200% text, light and dark | `e2e/v.e2e.ts`, `e2e/layout.e2e.ts`, `apps/editor/test/*`, screenshots |
| W01–W08 | repeated work | `packages/application/test/workflows.test.ts`, `e2e/w.e2e.ts` |
| F01–F05 | fidelity and recovery | `packages/application/test/failures.test.ts`, `faultsweep.test.ts`, `formats.test.ts`, `launch.test.ts`, `packages/adapters/test/*`, `e2e/recovery.e2e.ts` |
| R01–R06 | assistance | `packages/application/test/review.test.ts`, `e2e/review.e2e.ts` |
| Randomized edit/undo/redo | 10,000 seeded random operations; undoing all of them restores revision 0 byte for byte and redoing restores the head | `packages/domain/test/ops.test.ts` |
| Replay of the earlier study's synthetic files | 15 checks, results in `docs/replay-results.json` | `packages/application/test/replay.test.ts` |
| Keyboard-only walkthrough | 42 key presses, 0 pointer actions | `e2e/walkthrough.e2e.ts` → `walkthrough.md` |
| B01–B10 | the ten defects of the update prompt | `apps/editor/test/store.test.ts`, `packages/{domain,application}/test/defects.test.ts`, `e2e/cells.e2e.ts`, `e2e/layout.e2e.ts` (matrix in `handoff.md`) |
| G01–G12 | gap tools, literal match, case, overlaps, more than a page of matches, protection, failure and recovery, deletion marks | `packages/domain/test/bulk.test.ts`, `packages/application/test/bulk.test.ts`, `bulk-scale.test.ts` |
| Several cases | twelve tabs, duplicate and long names, per-tab state, close with a draft, restart | `e2e/tabs.e2e.ts`, `apps/editor/test/tabs.test.ts` |
| Populated layout | 9 window set-ups × 3 scenes, measured, with pictures in `docs/screenshots/ui-*` | `e2e/screenshots.e2e.ts`, `e2e/layout.e2e.ts` |
| Every visible command | disabled with a reason, or runs without an error | `e2e/commands.e2e.ts`, `e2e/organize.e2e.ts` |

## Study → implementation map

`evidence.md` lists 35 findings (EV-01…EV-35) with status (Reported, Documented, Unknown), decision (preserve, simplify, repair,
deliberately differ, defer, investigate) and the screen and test that carry the decision. `workflows.md` has three journeys,
the provisional workflow comparison and the compatibility table of every behaviour. Examples: immutable originals and
persistent history repair EV-style undo loss (T-UNDO-01); anchors mapped through edits repair the wrong-annotation-position finding
(B-01); one gap symbol `-` replaces the hidden `~` locking convention; unsupported formats are named and refused instead of silently converted.

## Changes made in the takeover (`901c85a` to the branch head)

See `handoff.md` for the defect matrix, the list of commits and the commands with their results. In short: B01–B10 fixed with
regression tests; schema v2 (protections, inherited events, request log); atomic, revision-bound bulk edits with a single undo and
idempotent retry; deletion marks derived from the operation log; English-only interface with stable aliases; new shell and layout
checks by measurement; row reorder and case rename; export safety; a command audit that found and fixed a window-blanking crash.

## Changes made before the takeover (since `90ddda7`)

- **Product**: backup and restore commands and a "Restore a backup…" button; Locate-original action for a missing snapshot;
  pin/unpin a case; files named at start or by a second start open as an import preview; an unfinished edit is stored beside the
  view and returns after a restart or a kill; toast notices sit above the inspector; a save that fails no longer moves focus to the grid.
- **Defects found by measurement and fixed**: the FASTA reader searched the rest of the file for a carriage return on every
  line (6 MB took 9.7 s, 50 MB did not finish); now 0.5 s and about 4 s.
- **Checks**: fault sweep, scale test, formats, launch and draft tests, migration tests, packaged-folder tests, benchmarks, lint
  rules, strict compiler flags (7 unused declarations and several placeholder `void` statements removed).
- **Tooling**: `scripts/package.mjs`, `scripts/verify-package.mjs`, `scripts/lint.mjs`, `scripts/bench-report.mjs`,
  `vitest.package.config.ts`, `vitest.bench.config.ts`, `tsconfig.tests.json`.
- **Docs**: this file, `operator-guide.md`, `format-matrix.md`, `shortcuts.md`, `known-limits.md`, `benchmarks.md`.

## Open risks

1. Nothing was run on Windows; the Windows-first goal is unproven. Path handling (drive letters, UNC paths, reserved names,
   long paths), `fsync` and rename behaviour, the hard-link fallback in export, and Electron's Windows file dialogs are untested.
   **Windows runtime validation is pending**; no certificate exists and no build is signed.
2. Performance numbers come from a container with software rendering; real GPU and real disks may differ either way.
3. Screen-reader output was not inspected.
4. The test provider is the only exercise of the "assistance can fail" path; no real model exists.
5. Backups made by a later schema version have not been restored by this version beyond the migration tests.
6. Bookmark anchors are mapped eagerly and `unresolved` is sticky (undo does not revive an anchor). No sequence is affected.
7. No Cancel control while one large file is read (the worker supports it); pinned rows are stored but not drawn.
8. The review of the riskiest code path was done by the same agent that wrote it; it is not independent.
