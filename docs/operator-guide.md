# Sequence Studio: setup, launch, test, package, recover

Tested on **Linux x64 (kernel 6.18, container), Node 22.23 for the build tools, Electron 45.8.1 (Chromium 156, Node 24.24 inside),
pnpm 10.28.0, TypeScript 7.1.2, under Xvfb with software rendering**. Nothing was run on Windows or macOS. The commands below
use only Node and pnpm and contain no Linux-only steps except the display wrapper noted for headless machines.

## Setup

```
pnpm install            # also downloads the Electron runtime for this platform
pnpm build              # tsc -b, editor bundle, renderer folder (node scripts/build.mjs)
```

Requirements: Node 22.12 or newer, pnpm 10 (the repository pins `packageManager`), a display (on a headless Linux
machine prefix commands with `xvfb-run -a -s "-screen 0 2560x1440x24"`).

## Launch

```
pnpm start                                        # from the built tree (needs pnpm build first)
pnpm package                                      # builds a portable folder under release/
release/SequenceStudio-<platform>-<arch>/SequenceStudio [file.fasta ...]
```

Files named on the command line (or handed over by a second start of the program) open as an **import preview**, never
silently. Paths with spaces and Arabic letters are covered by tests (`recovery.e2e.ts`, `package.pkg.ts`).
Every run documented here used `--no-sandbox` (root inside a container). Running as an unprivileged Linux user with
Chromium's sandbox, and running on Windows, were not tried.

## Data folder

Everything the program stores is in one folder: `~/.config/Sequence Studio/studio` on Linux (verified),
`%APPDATA%\Sequence Studio\studio` on Windows (expected from Electron's rules, **not verified**). It holds `index.db`, one
folder per case under `cases/` (SQLite database plus the original snapshot named by its SHA-256) and `backups/`
(automatic copies made before a schema change). The program never writes next to the files you open, and never writes to
a file you open: export and backup always ask for a new destination and refuse to replace the original.

## Checks

| Command | What it runs | Last result (2026-12-18) |
| --- | --- | --- |
| `pnpm lint` | `scripts/lint.mjs`: project rules (no network APIs, no Node in the page, no test provider in shipped code, no logging that can carry sequence text) | 58 files, no violations |
| `pnpm typecheck` | `tsc -b` (strict, noUnused*, noImplicitReturns), editor `tsc --noEmit`, `tsconfig.tests.json` for every test | clean |
| `pnpm test` | unit and application tests (Vitest) | 16 files, 193 tests passed |
| `pnpm test:e2e` | the real Electron window with scripted dialogs (needs `pnpm build`) | 8 files, 51 tests passed |
| `pnpm package` then `pnpm verify:package` | portable folder; static checks and 4 tests against that folder | 3,031 program files; checks passed; 4 tests passed |
| `pnpm bench` | five benchmark files; writes `docs/benchmarks/raw.json` and `docs/benchmarks.md` | 8 tests passed; see `docs/benchmarks.md` |

ESLint is not part of the checks: `typescript-eslint` 8.76 refuses TypeScript 7.x. The compiler flags and `scripts/lint.mjs`
stand in for it; add ESLint when it supports the compiler.

## Packaging and what is and is not verified

`node scripts/package.mjs` copies this platform's Electron runtime, the built shell and editor, and the production
dependencies (resolved by `pnpm deploy --prod`) into `release/SequenceStudio-<platform>-<arch>/`, writes
`resources/app/BUILD-INFO.json` and `SHA256SUMS.txt`, and strips source maps, declaration files and third-party tests.
It does **not** produce an installer, does not sign anything, and does not cross-build: run it on the platform you need.

| Item | Status |
| --- | --- |
| Linux x64 portable folder starts, opens a file, restarts, runs from a copy in a path with spaces and Arabic letters | verified (`e2e/package/package.pkg.ts`) |
| Packaged folder has no test entry, no test provider, no source maps, no development packages; digests match | verified (`scripts/verify-package.mjs`, with a planted violation shown to fail) |
| Page has no `require`, `process`, `Buffer`; only `invoke`, `onEvent`, `onFlush`, `grantDroppedFile` | verified in the packaged folder |
| Channels outside the contract (`debug.eval`, `app.exit`, `files.read`, …) and a forged grant | refused (verified in the packaged folder) |
| No network attempt over a full session (Chromium net log) | verified, development build and packaged folder |
| Windows folder, Windows installer, code signing, SmartScreen, file association registry entries | **not built, not verified** |
| macOS | not attempted |
| Offline launch on a machine with no network at all | not separately tested; the program makes no network attempt (above) and needs none |

## Recovery

| Situation | What to do |
| --- | --- |
| A save, export or backup failed | The error says what failed and the next step. The previous destination is intact; unsaved work stays on screen. Press Enter in the inspector to retry. |
| The program closed or was killed in the middle of work | Start it again and open the case. Every committed revision is stored and the case opens at the last intact revision. The edit you were typing is not a revision: it comes back as a draft in the inspector ("Unfinished edit recovered"), saved about a third of a second after you stopped typing, and nothing is applied until you review and confirm it. Verified by killing the program with SIGKILL (`recovery.e2e.ts`). |
| A case shows "Needs recovery" | Use **Restore a backup…** on the first screen, or Ctrl+K → "Restore a case from a backup…", and choose a `.ssbackup` file. Nothing is replaced: a restored case is added. |
| The original file moved or was deleted | The case still has its stored snapshot. Use Locate to reconnect a file; its digest is checked before it is accepted. |
| The original file changed on disk | The case says so and keeps its own snapshot; "Export a copy of the original" returns the snapshot, byte for byte. |
| Make a backup | Ctrl+K → "Save a backup of this case…". The file is written, read back and validated before the program says it is saved. |
| A backup is refused | The reason is shown (not a case backup, damaged, digest mismatch, history does not reproduce the content). Nothing was restored; choose another file. |
| Go back to an earlier revision | History (Ctrl+H) → restore. This makes a new revision; nothing is deleted. |
