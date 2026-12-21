# Handoff (Update 2.1, session 1)

* Spec: `prompt_2_update_1.md`. Base `6ce74e7` (+ spec `1d87636`, assets `7f106a4`). Working branch `claude/wizardly-brahmagupta-sk11wk`.
* Commits: `d0a6c23` A01 fixes and regression tests; `822e548` branding. (`git log 7f106a4..HEAD`). The docs commit follows.
* Changed paths: `apps/editor/src/{store,App,styles}`, `components/{Brand,Dialogs,Shell}`, `apps/desktop/src/{branding,shell}`, `scripts/{package,verify-package,build-installer,ico}`, `installer/`, `.github/workflows/windows-portable.yml`, `package.json` + lockfile (`rcedit` 5.0.2, MIT, dev only, Windows packaging step), tests listed in `requirements-matrix.md`.
* Commands run: `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `xvfb-run pnpm test:e2e`, `pnpm package`, `xvfb-run pnpm verify:package`; results in `release-gates.md`.
* Branding: PNG used in the header, empty screen and About dialog; ICO used for the Windows window/taskbar icon (`BrowserWindow.icon`, `AppUserModelID`), embedded in the exe by rcedit on Windows, the shortcut script and the NSIS installer. Files are copied byte for byte into `resources/app/branding`; `verify-package` compares digests. Linux window uses the PNG. Not verified: anything that only runs on Windows.
* Not done (honestly): A03 on Windows, B–F, benchmarks re-run, real-data runs.
* Next reproducible step: `implementation-plan.md` item 1 (session on env `bioedit`).

# Handoff (Update 2.1, session 2)

* Branch `claude/wizardly-brahmagupta-sk11wk` (nothing else pushed, no pull request). Start point `7deb4bb`.
* Done and verified on Linux: KAT fixture correction (EV-U08); read-only ABIF and FASTQ readers and the trace viewer (EV-U10, EV-U11); Clustal, PHYLIP and Stockholm import (EV-U12); analysis domain library with brute-force oracle (EV-U13); Analyse dialog (composition, identity, conservation and consensus, translate, ORFs, pairwise); automatic alignment into a new derived case with the built-in centre-star or MAFFT, with provenance (EV-U14); next/previous difference navigation (F7, Shift+F7); Clustal and PHYLIP export with refusal of unusable names (EV-U16). Later milestones up to block insert (gaps put into or closed up in several rows, a pasted block of rows inserted; EV-U43) are listed one by one in `evidence.md`.
* New channels: `trace.open`, `analysis.run`, `analysis.engines`, `analysis.align`. The engine path is never sent to the page. `lint` exempts only `packages/adapters/src/mafft.ts` for `child_process` (EV-U15).
* MAFFT is not bundled. It is used when found (`SEQSTUDIO_MAFFT` or PATH). The Windows package will not contain it; the dialog then says it is not available and offers the built-in engine. Licensing for bundling has not been reviewed.
* Windows: still **BLOCKED** (no Windows host). The owner's Windows visual-update report remains **unverified**; nothing here claims it fixed.
* Not done: MSF, Stockholm export, comparison of SCF with real instrument files, bulk editing of features (annotation editing itself is done, EV-U44), recomputing a `/translation`, annotating a derived case, trees, BLAST, project workspace, reports, benchmarks re-run, signing.
* Commands: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `xvfb-run -a -s "-screen 0 2560x1440x24" pnpm test:e2e`, `pnpm package`, `xvfb-run ... pnpm verify:package`.
