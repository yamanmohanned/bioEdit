# Known limits and unverified claims

Each item is a limit of this release or something that was **not tested**. Nothing here is hidden elsewhere.

## Not verified

- **Windows.** The product is designed Windows-first, but every build, test and benchmark ran on Linux x64 in a container under
  Xvfb with software rendering. No Windows build, no Windows installer, no code signing, no file-association registry entries.
  Do not call it Windows-verified. `node scripts/package.mjs` on Windows is expected to produce a portable folder; untried.
- **Performance on a real workstation.** All numbers in `benchmarks.md` come from the container. They are not a statement about
  any other machine, and not a comparison with BioEdit: no equivalent baseline run exists (the study's BioEdit numbers come from
  a different machine and operating system and are quoted only for reference).
- **BioEdit findings.** None was re-run (BioEdit is a 32-bit Windows program). Study findings are *Reported* or *Documented*,
  never *Reproduced*; the study kept no screenshots; only 7.2.5.0 was studied. Evidence gate E01 is **PARTIAL** (`evidence.md`).
- **Screen readers** and other assistive technology were not tested. Keyboard operation, contrast in both themes, 200% text and
  125% scaling were (V01–V05, `design-review.md`, `walkthrough.md`).
- **Unprivileged Linux users** with Chromium's sandbox, macOS, and installation on a clean machine other than the container.
- **Real trace files.** The ABI/SCF parser does not exist; the files are recognised and refused. No real trace was tested.
- **AI assistance.** There is no trained model. "Review places in this case" runs deterministic checks (ambiguous symbols,
  repeated names, names with edge spaces, bookmarks that lost their place). A scripted test provider exists only in the test
  build to exercise failure handling (R05); it is not part of the packaged program and is never a model.
- **Backups across versions.** Only backups made by this version were restored.

## Behaviour limits

- **No Cancel control while a file is being read.** The parsing worker can be cancelled and is tested; the window does not
  offer the button. A 48 MiB, 1,000 × 50,000 alignment takes about 4 s to preview and about 6 s to first paint here.
- **No control to reorder rows.** The `moveRecord` operation exists, is tested, and is reachable from the application layer;
  the interface has no drag handle or command for it.
- **A case cannot be renamed** from the interface (the alias comes from the file name; records can be renamed).
- **Pinned rows** are stored and restored but there is no interface control that pins a row (pinning a *case* is a command).
- **The bottom strip at 200% text size** leaves four rows and the change preview needs scrolling inside it.
- **Draft recovery** keeps one draft per case: the text typed, the mode and the target selection. A draft with nothing typed is
  not kept. A draft saved against a selection that no longer exists is dropped.
- **Export** always writes one line per sequence with LF line endings; the exact original bytes are available only through
  "Export a copy of the original".
- **Restoring a backup** adds a case; it never replaces an existing one. A backup of a case that still exists is restored as a
  second case named "… (restored)".
- **Single profile, no network, no updates.** There is no auto-update, telemetry, crash upload or sync, by design.
- **One FASTA dialect.** A single gap symbol `-`; other gap spellings are refused, not converted.
- **Lint.** ESLint is not used because `typescript-eslint` does not support TypeScript 7.1; the compiler's strict flags and
  `scripts/lint.mjs` replace it.
- **Packaging.** The program runs from `resources/app` as plain files (no asar archive). The Linux folder is 302 MB, almost all
  of it the Electron runtime.

## Why these are acceptable for this release

None of them can change the content of an original, lose a committed revision, or make a change without a preview and a
confirmation. The ones that affect a person's work (Cancel while reading a very large file, reordering rows) are the first
items in the next step list in `status.md`.
