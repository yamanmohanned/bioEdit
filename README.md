# Sequence Studio

An offline desktop editor for reviewing sequence records, built for a careful second look: originals are never changed,
every edit is a previewed, reversible revision, and positions are always shown in both alignment columns and sequence positions.
It is an original product informed by a study of BioEdit; it contains no BioEdit code, icons or installers.

**Status: built and tested on Linux x64 only. Windows runtime validation is pending. No installer, not signed.**
Start with `docs/handoff.md` (what changed, the defect matrix, real test results, what is left), then `docs/status.md`.

```
pnpm install --frozen-lockfile
pnpm build
pnpm start                   # needs a display; on a headless Linux box prefix with: xvfb-run -a
pnpm package                 # portable folder under release/
pnpm check                   # lint, typecheck, unit tests
pnpm test:e2e                # Electron end-to-end tests; rebuild first (pnpm build). On a headless Linux box:
                             #   xvfb-run -a -s "-screen 0 2560x1440x24" pnpm test:e2e
pnpm verify:package          # checks the packaged folder and runs the tests against it (same Xvfb note)
pnpm bench                   # measurements; rewrites docs/benchmarks.md
```

Start here: `docs/handoff.md` · `docs/status.md` · `docs/operator-guide.md` · `docs/format-matrix.md` · `docs/shortcuts.md` · `docs/known-limits.md` ·
`docs/benchmarks.md` · `docs/evidence.md` · `docs/workflows.md` · `docs/walkthrough.md` · `docs/design-review.md`.

Governing specification: `claude.md`, `prompt.md`, `plane.md`.
