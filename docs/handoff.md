# Development handoff: takeover, critical fixes and product completion

Written at the end of the takeover session. Everything below is something that was run or read in this repository; where a thing
was **not** done or **not** verified, it says so. Windows was not available: **Windows runtime validation is PENDING**.

## 1. Where the work stands

| | |
| --- | --- |
| Repository | `yamanmohanned/bioEdit` |
| Starting point | `901c85a`, the tip of `origin/main-agg9wb` (Codex's last commit: the update prompt and baseline diagnostics on top of the audited P6 commit `cd27a1f`) |
| Why that base | It is the most recent implementation, contains every earlier commit (P0–P6) and the baseline diagnostics. `origin/main` only holds the specification and research assets (`c751345`) and has no implementation. |
| Development branch | `claude/laughing-ritchie-l6nx3m`, created from `901c85a`. No history was rewritten, nothing was force-pushed, merged, published or deployed. |
| Current head | last code and documentation commit `727831b`; 14 commits since the start, all pushed. The results in section 4 were re-run on this head (build, check, end-to-end, package, verify:package) after the final code change. A later commit, if any, only records this paragraph |
| Pull request | none opened (not asked for) |

Commits, oldest first: `9296d9f` domain (span patches, literal search, bulk planner, ledger, marks) · `7b8d69e` application (schema v2,
bulk and gap preview/commit, protection, marks, unaligned copies) · `de4ed7e` application tests · `f19db62` B04/B06/B07/B09 ·
`84b8ac8` editor (B01/B02/B03/B05) · `f229c0f` editor regression tests · `5575c62` English only and aliases · `cb9bf67` fixture test ·
`a698d09` shell redesign · `6197a4e` layout checks by measurement · `124c3dc` multi-tab, drawn-letter and mark e2e ·
`dec5dd0` screenshot matrix · `be11bb5` row order, rename, export safety, command audit · the documentation commit.

## 2. Defect matrix (B01–B10)

Each row: cause found, where it was fixed, the regression test that fails on the old behaviour, and the evidence. "Mutation" means
the fix was temporarily broken and the named test was seen to fail.

| Id | Root cause | Fix (boundary) | Regression test | Evidence |
| --- | --- | --- | --- | --- |
| B01 delayed preview or draft retargets | A draft followed the live selection and a preview answer was applied to whatever was current when it arrived | `Draft.target` is fixed when the edit begins; `retargetDraft` is the only way to move it; every preview carries a fingerprint (generation, revision, target, operation) and a late answer for another fingerprint is dropped; confirm re-checks it (`apps/editor/src/store.ts`) | `apps/editor/test/store.test.ts` (B01, 3 tests, with a held `edit.preview` answer) | tests pass; the draft form states "Editing record N (name), column C" (`draft-target`) and offers "Move this edit to the selection" |
| B02 search state leaks across tabs | One global search object | Search, matches, selection, marks, protections and draft are per session | `store.test.ts` (B02) | tests pass; `tabs.e2e.ts` |
| B03 tile cache stale after a length change | Invalidation covered only the edited column range, so tiles to the right kept the old text (column 257 showed C instead of G) | `invalidateTiles` drops every tile from the first changed column to the end of the row when the length changed; dirty ranges come from the application (`end: null`) | `store.test.ts` (B03) and `e2e/cells.e2e.ts`, which reads the pixels of the drawn cell and compares the letter with the committed row at columns 255–258 | **Mutation**: invalidating only `start+1` made `cells.e2e.ts` fail with "column 257: committed T, drawn as G", 258 and 259 likewise; the original was restored |
| B04 deletion of the first A in `AAAC` attributed to column 3 | Provenance was guessed from a text diff | Evidence is derived from the committed operation log (`eventsOfNode`, `ledgerOf`, `marksOf`), never from comparing texts | `packages/application/test/defects.test.ts` (B04), `packages/domain/test/bulk.test.ts` G11 | tests pass |
| B05 Shift+Arrow has no anchor/focus; overwrite ignores the selected end | Selection stored one column and a length | `Selection {anchor, focus, col, colEnd}`; reversing direction shrinks toward the anchor; overwrite covers exactly the selected range (one symbol fills it, otherwise the lengths must agree) | `store.test.ts` (B05) | tests pass |
| B06 report leaks "C → T" with symbols and headers disabled | The report built every field and filtered some | Structured, privacy-safe report built from the selected options only; revision-bound | `packages/application/test/defects.test.ts` (B06) covers all four privacy combinations against every column | tests pass |
| B07 A→gap described as substitution; width delta 0 vs −2; no warning when deleting the final symbol; empty output | Classification by text shape | Operations are classified by what they do (a symbol turned into a gap is a removal, a gap filled by a symbol is a fill, a symbol change is a substitution), widths computed from the plan, warning when the last symbol of a record goes, a record may not be emptied and the refusal says why | `packages/domain/test/defects.test.ts` (B07) | tests pass |
| B08 search strips gaps and caps at 1000; two row patches per record rejected; Delete on a pure gap is a no-op | Display-text search; single-span patches | Exact literal search over the real rows (gap is a literal `-`; "ignoring gaps" is a separate, navigation-only mode); exact totals with paging; span patches with several edits per record; Delete on a selection that is only gaps is explained instead of silently doing nothing (`domain/test/defects.test.ts`), and removing gap cells one by one in an alignment is refused with a reason | `packages/application/test/bulk.test.ts` (exact totals above 1,000, paging), `packages/domain/test/bulk.test.ts` (G04, G07: 10,001 matches in one revision, span patches), `bulk-scale.test.ts` | 100,000 matches: find 9 ms, preview 211 ms, commit 281 ms, undo 68 ms |
| B09 pure gap differences give a boolean | `compareStates` returned true/false | `compareByLedger` reports each gap run (position, length, where it was) for history, navigation, comparison and the overview | `packages/application/test/defects.test.ts` (B09) | tests pass |
| B10 layouts overlap at 200%; fixed 44 px toast offset | Absolute positioning and constants | Grid frame with five non-overlapping bands; routine notices in the status bar, errors in an in-flow banner that pushes content down; toolbar groups collapse by measured width in text-size units; the review pane shrinks; docked panels never overlay the sequence | `e2e/layout.e2e.ts` (16 size × text-scale cases, notices, More menu, ≥ 80 columns at 1366 × 768 with the pane collapsed) and `e2e/screenshots.e2e.ts` (9 set-ups, measured after each of 3 scenes) | measured rectangles and hit tests; screenshots in `docs/screenshots/ui-*` were looked at. The "before" pictures are `docs/screenshots/strip-preview-*.png` from the earlier release |

### Further defects found and fixed while doing this

- **The Gaps and Slide forms blanked the whole window.** A caret call on a number field throws in Chromium; the window had no
  error boundary. Found by the command sweep (`e2e/commands.e2e.ts`), fixed, regression test in `e2e/organize.e2e.ts`, and a display
  error boundary (`components/Boundary.tsx`) now shows a recoverable message instead of a blank page.
- **Duplicate files in a multi-file open were ignored** (their tab neither opened nor was reused). Fixed in `openBatch`; `tabs.test.ts`.
- **A blocked bulk preview said "Replace 0 matches in 0 records"**, now "Replace 310 matches (blocked)" with the reason; the caution
  warning grammar ("1 match lies in a range") was fixed.
- **Notices used a CSS class that collided with the start page** (a 48 px gap); now `data-empty`.
- **Menu items disabled without a reason**: every disabled item now says why.
- **Export:** a file cut short is reported as truncation (bytes found of bytes expected); when an existing file is replaced the old one
  is kept under another name until the new one has been read back from its final place and is put back if that fails; a new file that
  reads back short is removed. Tests in `packages/application/test/failures.test.ts`.

## 3. What was built

- **Domain** (pure TypeScript): span patches (invert and reapply), literal search with raw and effective totals, `planBulk`
  (replace/delete, selected/current/records/file scopes, exclusions, protection, acknowledgments), `planRemoveAllGapColumns`,
  `planUngappedCopy`, change ledger and deletion marks derived from operations.
- **Application / SQLite** (schema v2): protections (lock vs caution) with path mapping, inherited events for unaligned copies,
  `request_log` idempotency (a retry returns the original receipt), previews bound to revision + plan digest + protection digest and
  re-planned at commit. Failure recovery leaves the case unchanged and the retry succeeds.
- **Editor**: Find/Replace panel (literal, next/previous, select all or individual, delete, replace one/selected/all, scopes), gap tools
  (find gaps, remove all-gap columns, unaligned copy opens in a separate linked tab), protect selection, deletion marks (toggle,
  previous/next, hover and details, persisted), tabs (single row, pin, reorder, overflow list, duplicates told apart, close with
  Keep/Discard/Cancel, restart restores the draft in the intended tab), grouped toolbar with More menu, status bar, resizable review
  pane, English-only strings with stable aliases for other-script names, remappable shortcuts, **Move row** (Alt+Shift+Up/Down or the
  form), **Rename this case…**.
- **Language**: `scripts/lint.mjs` audits every tracked text file for Arabic script (`\p{Script=Arabic}`); tests that need other
  scripts build them from code points. The original data and the exact original-copy export are preserved.

## 4. Commands that were run, with real results

All on Linux x64 in a container (4 cores, software rendering). End-to-end and package tests need a large virtual screen:
`xvfb-run -a -s "-screen 0 2560x1440x24" …`; the default Xvfb screen produces environment failures, not product failures.
`pnpm build` must be re-run before `pnpm test:e2e` because the tests drive the built application.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | "Lockfile is up to date … Already up to date" |
| `pnpm build` | Build complete |
| `pnpm check` (`pnpm lint` + `pnpm typecheck` + `vitest run`) | lint: 71 source files against 13 rules, 251 text files audited for non-English script, no violations; strict `tsc` clean; **26 files, 314 tests passed** |
| `xvfb-run … pnpm test:e2e` | **14 files, 89 tests passed** (about 250 s) |
| `pnpm package` | "Packaged 3038 program files into release/SequenceStudio-linux-x64" (unsigned, portable folder) |
| `xvfb-run … pnpm verify:package` | no test entry, no test provider, no maps, no development packages, digests match; **4 packaged tests passed** (offline and security checks run against the packaged folder) |
| `xvfb-run … pnpm bench` | 8 tests passed; `docs/benchmarks.md` regenerated |
| `SS_SHOTS=1 xvfb-run … vitest run -c vitest.e2e.config.ts e2e/screenshots.e2e.ts` | 9 passed; 27 pictures written to `docs/screenshots/ui-*` |

## 5. Performance (container, software rendering; not a statement about any other machine)

Benchmarks ran before (the committed numbers from the starting commit, measured by the previous owner) and after this work.
The two runs were on different container instances (CPU at 2.10 GHz then, 2.30 GHz now) and the container is noisy, so differences
of this size are not evidence of a speed-up or a slowdown.

| Workload | Before (`901c85a`) | After |
| --- | --- | --- |
| Cold launch, new profile, median | 569 ms | 441 ms |
| 100 × 10,000: selection to usable viewport, median | 388 ms | 347 ms |
| Key to next paint, p95 (target < 50 ms) | 30.3 ms | 31.0 ms |
| Review 20 locations, per step median | 23 ms | 14 ms |
| 1,000 × 50,000 file: preview / first paint | 3666 / 5123 ms | 3074 / 4272 ms |
| 20 save-and-reopen cycles, reopen median / max | 669 / 768 ms | 635 / **1441 ms** (one outlier; every cycle was exact) |

New, not present before (`packages/application/test/bulk-scale.test.ts`: 200 rows × 5,000 columns, 100,000 matches of a 3-letter motif):
find 9 ms, preview 211 ms, commit 281 ms (one revision), undo 68 ms; counts and rows checked exactly.

## 6. Screenshots

`docs/screenshots/ui-<window>-<variant>-<scene>.png`, scenes `tabs` (twelve cases open, two named alike, one very long name, one
unaligned), `bulk` (a replace preview that reaches a locked match and a caution range, found from real motif positions) and `marks`
(deletion marks with the details panel). Windows: 1280×720, 1366×768, 1440×900, 1920×1080 at 100%; 1366×768 at 125% and 150% display
scale; 1366×768 at 200% text; 1366×768 and 1920×1080 dark. After every scene the layout is measured (no overlap, nothing covered,
nothing clipped); the pictures are an aid, not the evidence.

Things the pictures showed that were then fixed: the active tab's pin button looked pinned; the deletion-mark icon looked like a
download icon; match rows wrapped awkwardly; "sequence length 0" was cryptic; the docked panel took 60% of the window at 200% text.
Still visible and accepted: at 200% text on 768 px height only two rows of the sequence fit with the review pane open (collapse it
with the pane toggle); at 911 × 512 (150% display scale) the grid is small when a panel is docked.

## 7. Windows

- `.github/workflows/windows-portable.yml` is **prepared and has never been run**. It is manual-only (`workflow_dispatch`), installs
  with the frozen lockfile, builds, checks, packages, verifies the packaged folder, optionally runs the end-to-end tests, zips the
  folder and records a SHA-256. It does not sign, publish or upload anywhere except the workflow's artifact store.
- No installer: producing one needs a new build dependency and a signing decision. The portable folder is the Windows deliverable.
- **No code-signing certificate exists and none was invented.** Any Windows build from the workflow is unsigned.
- **Windows runtime validation: PENDING.** Path handling (drive letters, UNC, reserved names, long paths), `fsync` and rename
  semantics, native file dialogs, the exFAT/network-share fallback in the export rollback (copy instead of hard link), and
  DPI behaviour are untested. Nothing here claims otherwise.

## 8. Self-review of the riskiest path

The reviewer was the same agent that wrote the code, so this is **not an independent review**; a human review of the diff is still
recommended. Read with fresh eyes: the bulk commit path (`bulk.service.ts commit`): idempotent replay happens before preview lookup
(correct: a retry after the preview expired still returns the receipt); the base revision, plan digest, protection digest,
locks, acknowledgments and gap-column locks are all re-checked against current state; a failed save leaves the preview in place so
the retry works. One dead `try/catch` was found and removed. Preview memory is bounded (8 entries, time limit).

## 9. Remaining defects and limits (none known to risk data, content or privacy)

1. **Bookmark anchors are mapped eagerly and `unresolved` is sticky**: undoing the edit that made an anchor unresolved does not
   bring the anchor back. Replacing this with positions mapped lazily along the revision path (as protections and marks already
   are) is the next engine step. It never changes a sequence; the anchor keeps its last column.
2. **No Cancel control while a very large file is being read** (the worker supports it); the multi-file batch can be stopped.
3. **Pinned rows are stored but not drawn.** The reference row (View menu) works.
4. Large text on a small screen (200% at 768 px) leaves little room for the sequence while the review pane is open.
5. Windows validation (above), screen-reader testing, macOS, backups across schema versions: not done.
6. Unaligned-copy and bulk operations are atomic and tested at 100,000 matches; operations above that size were not measured.

## 10. Next steps, in order

1. Run the Windows workflow by hand on a Windows runner and record the real results here and in `status.md`.
2. Lazy path-mapped bookmark anchors (item 1).
3. Cancel for single large file reads; draw pinned rows.
4. A human review of the diff `901c85a..HEAD`, starting with `packages/domain/src/bulk.ts`, `packages/application/src/bulk.service.ts`,
   `packages/application/src/edit.service.ts` and `apps/editor/src/store.ts`.
5. Decide on an installer and a signing certificate (a business decision; nothing was prepared for it).
