# Project status record

Updated 2026-12-18. Branch `main-agg9wb` of `yamanmohanned/bioEdit`. Governing files: `claude.md`, `prompt.md`, `plane.md`.
This is the file to read first when resuming.

## Where things stand

Sequence Studio is a working offline desktop editor for reviewing aligned and unaligned sequence records: Electron shell,
React/Vite editor with layered Canvas 2D, NestJS application layer, SQLite per case, original snapshot kept immutable by digest,
every edit a revision in a tree, previews before every change, exports that never overwrite a source. P0–P6 of `plane.md` are
built and checked on **Linux only**. P7 is future research and is not started. **Windows was not built or tested.**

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
| `node scripts/lint.mjs` | 58 files, 12 rules, no violations (a planted violation was shown to fail) |
| `tsc -b`, `tsc -p apps/editor --noEmit`, `tsc -p tsconfig.tests.json` | clean with `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns` |
| `npx vitest run` | 16 files, **193 tests passed** |
| `npx vitest run -c vitest.e2e.config.ts` (Xvfb) | 8 files, **51 tests passed** |
| `node scripts/package.mjs`, `node scripts/verify-package.mjs` | 3,031 program files; static checks passed |
| `npx vitest run -c vitest.package.config.ts` (Xvfb) | **4 tests passed** against the packaged folder |
| `npx vitest run -c vitest.bench.config.ts` (Xvfb) | 8 tests passed; numbers in `benchmarks.md` |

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

## Study → implementation map

`evidence.md` lists 35 findings (EV-01…EV-35) with status (Reported, Documented, Unknown), decision (preserve, simplify, repair,
deliberately differ, defer, investigate) and the screen and test that carry the decision. `workflows.md` has three journeys,
the provisional workflow comparison and the compatibility table of every behaviour. Examples: immutable originals and
persistent history repair EV-style undo loss (T-UNDO-01); anchors mapped through edits repair the wrong-annotation-position finding
(B-01); one gap symbol `-` replaces the hidden `~` locking convention; unsupported formats are named and refused instead of silently converted.

## Changes made since the last recorded commit (`90ddda7`)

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
   long paths), `fsync` behaviour, and Electron's Windows file dialogs are untested.
2. Performance targets were met in a container with software rendering; real GPU and real disks may differ either way.
3. Screen-reader output was not inspected.
4. The test provider is the only exercise of the "assistance can fail" path; no real model exists.
5. Backups made by a later schema version have not been restored by this version beyond the migration tests.
6. No Cancel control while a large file is read (the worker supports it).

## Next step

1. Build and run the portable folder on Windows 10/11 (`pnpm install`, `pnpm package`, `pnpm verify:package`, run the e2e
   suites), record every difference, then decide on an installer and signing.
2. Add the Cancel control for file reading and a row-reorder control.
3. Run the short usability study from `plane.md` with real reviewers before any claim of preference over BioEdit.
