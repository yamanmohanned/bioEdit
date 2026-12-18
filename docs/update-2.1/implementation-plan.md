# Implementation plan (remaining work, in priority order)

1. **DONE (2026-12-18, see `real-data-validation.md`)** Re-run A01 on the real bytes. Start a session on the `bioedit` environment (zenodo.org allowed), fetch `KAT-alignment.fasta` into an empty untracked directory, record SHA-256 in `real-data-validation.md`, check 53 x 4,343, then replay `kat-shape.test.ts` against it by pointing the fixture path at the downloaded file.
2. **A01 visible commit state.** Add Pending / Confirming / Applied / Saved locally / Failed to the status bar and the inspector, reveal and mark the changed cell, label the source row "Original" in comparison. Test with `e2e/kat.e2e.ts` extended.
3. **A02.** Revision-aware bookmark anchors (map along the revision path, restore on undo, mark unmappable), then fault injection (disk full, locked destination, interrupted write, corrupt snapshot), each with a test that fails when the safeguard is removed.
4. **A03.** Run `windows-portable.yml` on `windows-2022`; record the environment; then installer upgrade/uninstall and DPI matrix.
5. **B** (quick-edit modes, rectangular selection, mini-map), **C** (one format at a time, FASTQ first, read-only before edit), **D** (read-only analysis with independent oracles), **E**, **F**: unchanged from `prompt_2_update_1.md`; each needs its own milestone and evidence.
