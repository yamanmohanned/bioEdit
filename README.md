# Sequence Studio

An offline desktop editor for reviewing sequence records, built for a careful second look: originals are never changed,
every edit is a previewed, reversible revision, and positions are always shown in both alignment columns and sequence positions.
It is an original product informed by a study of BioEdit; it contains no BioEdit code, icons or installers.

**Status: built and tested on Linux x64 only. Not tested on Windows. No installer, not signed.** See `docs/status.md`.

```
pnpm install
pnpm build
pnpm start                   # needs a display; on a headless Linux box prefix with: xvfb-run -a
pnpm package                 # portable folder under release/
pnpm check                   # lint, typecheck, unit tests
```

Start here: `docs/status.md` · `docs/operator-guide.md` · `docs/format-matrix.md` · `docs/shortcuts.md` · `docs/known-limits.md` ·
`docs/benchmarks.md` · `docs/evidence.md` · `docs/workflows.md` · `docs/walkthrough.md` · `docs/design-review.md`.

Governing specification: `claude.md`, `prompt.md`, `plane.md`.
