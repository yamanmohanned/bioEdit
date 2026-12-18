# Sequence Studio | Correctness review, bulk editing and desktop redesign

You are the lead engineer and reviewer for an existing offline sequence editor. Implement this update in the working repository. Start with the failures below, then deliver a working, English-only editor with reliable multi-case tabs, a professional toolbar, literal Find, Select All Matches, Delete All, Replace All, and persistent visual marks for deletions. Finish with actual tests and a runnable build. Do not stop at an audit, a plan, screenshots, or a UI mockup.

## 1. Start from the implementation

- Repository [yamanmohanned/bioEdit](https://github.com/yamanmohanned/bioEdit). Audited implementation [cd27a1f677](https://github.com/yamanmohanned/bioEdit/tree/cd27a1f6776d2a6f17afdabe657b410ce82a4f51) on `main-agg9wb`. At review time, `main` contained the study and brief. Check the current branches, working tree and HEAD. Use the newest implementation containing the editor. Preserve later work. Do not reset to the audited SHA or scaffold a second app.
- Read `claude.md`, `prompt.md`, `plane.md`, `docs/status.md`, `docs/known-limits.md`, `docs/format-matrix.md` and applicable project instructions. This update supersedes earlier mixed-language demo requirements and layout preferences. Preserve the offline architecture, existing Node.js and NestJS application layer, TypeScript domain, Electron security boundary, React editor, SQLite history, original snapshots and supported file profiles.
- Inspect actual UI and saved output before editing. Use disposable synthetic fixtures only. Do not run legacy binaries in the sandbox, change research assets, upload cases, add remote services, train models, or push changes without separate authorization.
- If supplied, run `node Sequence_Studio_Baseline.mjs` from the checkout root with Node 24. It reads verified source from the audited revision, uses synthetic data and a simulated IPC bridge, and prints observations. It does not test your updated checkout. Turn each relevant observation into an independent failing test against the current implementation, then make it pass. If the script or old revision is unavailable, use the examples below directly.
- Report your starting SHA, baseline commands and first reproduced failure briefly. Continue building autonomously. Work in small reviewable changes. Use English for code, UI, product documentation, screenshots, fixtures, test names and reports. The private conversation with the owner may be in Arabic.

## 2. Fix the defects before enabling bulk writes

The baseline evidence combines source review, existing screenshots and isolated Node tests. These observations do not establish that a particular user's saved case was damaged. Reproduce on the actual desktop whenever possible. Record each finding with its severity, reproducer, test, correction, and result.

| ID | Evidence at the audited revision | Required outcome |
| --- | --- | --- |
| B01 | In `apps/editor/src/store.ts`, a delayed preview for C was accepted into state after the draft became T. Moving from r1 to r2 retained the draft and sent it against r2. | Bind draft, selection, preview and confirmation to one immutable target. Changing targets must never move an unfinished edit silently. |
| B02 | Search state is global. A delayed result from A appeared under active case B. `Panels.tsx` navigates using the active case. | Keep each tab's query, hits, preview and async status independent. Reused record IDs across cases must be harmless. |
| B03 | With an unaligned 300-character row and a 340-character neighbor, deleting the first character left a cached C at column 257 where the revised row held G. Reproduced through `applyResult` and `TileCache` with simulated IPC. | Invalidate the entire shifted suffix on any length change, even when the case width stays constant. Test apply, undo, redo, restore and stale worker replies. |
| B04 | In `diff.ts`, deleting the first A of `AAAC` yields `AAC`. The value-based comparison attributes the deletion to column 3. | Use recorded operation coordinates for history and marks. A current-text comparison may show equivalent content differences but cannot establish exactly which repeated symbol was removed. |
| B05 | Starting at column 3, Shift+Right then Shift+Left leaves columns 2–4 selected. The overwrite draft sends its start and text without the selected end. | Use a fixed anchor and moving focus. Reverse to shrink. Define the range for overwrite and replacement explicitly. Never edit an unselected neighbor silently. |
| B06 | The report formatter in `export.service.ts` includes “C → T” in its summary even when symbols and headers are both disabled. | Construct redacted fields from structured counts and safe labels. Test every column, including summary, reason, aliases and free text, for all four privacy combinations. |
| B07 | `ops.ts` describes A → gap as a substitution. Deleting positions 2–3 from the longest unaligned row in `ACGT`, `GA` reports width delta 0 instead of −2. Deleting the final symbol has no warning. | Classify actions accurately, compute actual resulting dimensions, and prevent empty or unsupported output without an explicit supported policy. |
| B08 | `search.ts` strips gaps, matches across them, and caps results at 1,000. `patch.ts` rejects two row patches for the same ID. Normal Delete returns NOOP for a pure gap selection. | Provide literal aligned search, a complete match plan and one atomic reversible operation for disjoint edits. Keep the existing ungapped search as a distinct navigation option. |
| B09 | `compareStates` returns only a boolean for pure gap differences, and the overlay and comparison list consume sequence edits. | Render precise per-run gap removals and expose them in history, navigation, comparison and the overview. Never invent a position from the boolean. |
| B10 | The earlier UI screenshots show overlapping review text and buttons at 200% and notifications over the overview or toolbar. `styles.css` wraps the header but positions popups against a fixed 44 px offset. | Replace fixed offsets and competing scrollers. Prove every critical action is visible, readable and clickable with a populated case. |

### Enforce correctness at the point of use

1. Tag every asynchronous request with case ID, session generation, revision and request generation. Add record, selection, query, draft, reference and scope fingerprints as applicable. Discard stale successes and errors. A closed and reopened tab gets a fresh generation. Revalidate search hits before navigation, including after undo and redo.
2. Use the same case and revision guards in NestJS as in the renderer. Expire a preview at commit time even if no newer preview has been requested. Recompute and verify its plan hash and relevant warning state. If protected regions, bookmarks or review state changed, refresh the preview before allowing commitment. Use one request ID per logical confirmation across retries.
3. Disable confirmation during pending work. Ignore key repeat and composition events for destructive shortcuts. Enter in a search field navigates. Enter held down during preview cannot also confirm. Escape cancels without writing. If persistence succeeded but the refresh failed, reconcile the durable head before offering a retry. Distinguish save failure from display refresh failure.
4. Keep original and working row identities separate. A pinned source row must resolve by immutable ID against source order and source bounds. Map the active coordinate through edits. Label unmatched boundaries and unresolved mappings. Never imply that equal horizontal offsets prove correspondence.
5. Verify bookmark state through deletion, undo, redo, restart, branching and later manual relocation. Inspect `case-manager.service.ts` for sticky unresolved status. Restore known prior mappings exactly where valid. If evidence is incomplete, say so visibly.
6. Verify a staged export before replacing its destination. Use the selected revision for every report field, including historical exports. Preserve the old destination on failure. Detect truncation explicitly. A report must distinguish zero-width boundaries, gap counts, symbol counts and coordinates. Never present an empty interval as a reversed one-based range.

## 3. Deliver a coherent English-only desktop workspace

Study `docs/screenshots/v05-1366x768-text200.png`, `v05-1366x768-light.png` and `strip-preview-100.png` in the same folder. Recreate these states in the running application before changing the layout. Treat the old screenshots as comparison evidence only.

### Language and identity

- English only throughout app-owned UI, menus, titles, hints, notifications, validation, setup, tutorial, accessibility names, status text, placeholders, shortcuts, generated captions, example names and screenshots. Use LTR layout and English-formatted UI numbers. Set the app locale explicitly where supported. Record any OS-owned file picker language separately.
- The visible Arabic labels in the old screenshots originate in `packages/test-support/src/synthetic.ts` and `fixtures/synthetic-24x600.fasta`. Replace bundled example names with English, regenerate demonstrations and screenshots, and update the old expectation in `e2e/v.e2e.ts`. Keep Unicode fidelity tests in isolated, non-distributed tests using generated strings.
- Never translate, delete or corrupt imported headers, source bytes, filenames or private notes to meet the language requirement. Render stable distinct English aliases for non-English identifiers in the interface, including tabs, tooltips, recent items, history, accessibility text and errors. Preserve the underlying data and exact original-copy export. Test alias collisions and identical filenames. Use a visible English indicator when an alias is in use.
- Scan production strings and sample assets for Arabic-script text. Also inspect live states, canvas labels and screenshots under a non-English OS locale. Keep tests that prove Unicode paths and original headers survive unchanged.

### Layout and interaction

Build a document editor with a restrained visual hierarchy. No dashboard home, permanent analytics sidebar, decorative cards, giant banners, emoji icons or unrelated charts.

| Area | Behavior |
| --- | --- |
| Document tabs | A dedicated single row for open cases. Active border and focus ring, compact draft/saving/failed states, close control, reorder, pin, scroll-to-active and a searchable overflow menu. Distinguish duplicate names. |
| Toolbar | Group Open and Export, Undo and Redo, Find and Replace, Gap tools, Compare and Review, then Zoom and View. Use one SVG family, consistent weight, 16–18 px icons and labeled primary actions. Collapse lower-priority commands into More with keyboard access. |
| Sequence canvas | Pinned row identities, resizable name gutter, aligned ruler, clear monospace cells, subtle groups of ten and a low-contrast active-row band. Keep selection, query matches, deletions, changed symbols and review flags visually distinct in grayscale. |
| Review area | A contextual, resizable pane with one scrolling content area and fixed decision controls. Show only the relevant task. At narrow widths use a stacked or expanded layout. Keep warnings, old/new values, scope and confirmation readable together. |
| Status | Reserve space for case, row, column or boundary, sequence position, match count, zoom and save state. Route routine notices here. Errors remain available until resolved. Never cover the ruler, selection or controls. |

Use shared typography and spacing tokens. Start with system UI at 14 px, secondary text 12–13 px, section titles 15–16 px, sequence text 16 px in a measured monospace face, and 400/500/600 weights. Start with spacing of 4, 8, 12, 16 and 24 px, controls 32–36 px high, and consistent radii. Scale all values together. Centralize the current scattered inline layout rules. Preserve legibility at 200% by reflowing controls instead of shrinking labels. Keep text, hit-testing, selection, evidence and ruler on one geometry model. Use strong contrast, keyboard focus and non-color cues in both themes.

### Multi-case behavior

Extend the existing `TopStrip`, `tabs`, `sessions` and batch import. After multi-file selection or drag and drop, each successfully created case opens in its own tab. The current `openBatch` refreshes the case list without opening each successful case. Reuse an already open case by ID and explain duplicates or failed imports individually. Preserve each tab's viewport, zoom, selected range, search, draft, comparison and undo history.

Support Ctrl+O, Ctrl+Tab, Ctrl+Shift+Tab, Ctrl+W and keyboard tab navigation. Guard changes to remappable shortcuts. Before closing a tab with work in progress, offer Keep Draft, Discard Draft or Cancel. Await persistence and keep the tab open on failure. Reopen the intended tab with its original draft target after restart. Test at least 12 cases, including duplicate labels and short and long filenames.

## 4. Build Find, Select All Matches, Delete All and Replace All

**The expected workflow.** A reviewer selects a dash in the grid, opens Find, sees the selected character already entered, chooses Entire current file, and sees every literal occurrence highlighted. They choose a gap policy and apply the complete reviewed operation once. A reviewer can also type a valid symbol or literal string, supply replacement text and apply it to one match, checked matches or all eligible matches in the chosen scope.

### Interaction contract

- Ctrl+F opens Find. Provide a discoverable Replace command. Ctrl+H currently opens History, so either preserve it and assign a non-conflicting binding or provide a tested migration that respects custom mappings. Display effective bindings in tooltips and help.
- Keep three independent choices visible. **Where** offers Selection, Current record, Selected records and Entire current file. **Match mode** offers Literal displayed columns, Ungapped sequence and Headers. **Action** offers Find next/previous, Select all matches, Replace one, Replace selected, Replace all, Delete selected and Delete all. Never include another case implicitly. Default to Current record unless the user explicitly chose another scope.
- If a range seeds the query, allow the reviewer to widen scope without losing the query. A query is literal by default. No implicit regex, wildcard, case folding, alphabet conversion, dash conversion or whitespace stripping. Provide a visible case-sensitive toggle. Respect lowercase data. Reject empty searches and unsupported replacement symbols. A blank replacement must not silently become a deletion.
- Match only inside individual records. No cross-record matches, no header, note or metadata changes in sequence mode, and no modification of sequence data in header mode. Keep header editing an explicit, separate operation. A sequence match that crosses a gap can be navigated in ungapped mode. Disallow turning its enclosing span into a range deletion. Require literal mode for bulk edits unless a precise alternative mapping has been separately implemented and tested.
- Give each result a stable identity in the original snapshot. Highlight all matches without constructing one DOM node per hit. Show exact total occurrences, selected count, affected records, protected and excluded hits, per-row counts and length changes. Navigate between matches and toggle individual hits. Clearly distinguish filtering the result list from changing the edit scope.
- For overlapping literal matches, show the raw count and the effective count. Default to leftmost non-overlapping matches in the original snapshot. Explain exclusions. Never rescan inserted text as part of the same operation. Treat no-op replacements as unchanged. A change to query, target, case sensitivity, selection, exclusions or policy invalidates the previous preview.
- Provide a single final action such as “Delete 18 matches in 3 records” or “Replace 42 matches”. Generate the preview automatically when practical. A single activation applies the entire reviewed set without a dialog per hit. Show additional acknowledgment only for sensitive changes. Never bind a bare keystroke to unreviewed file-wide deletion.

### Gap policy is part of the command

A hyphen in an alignment occupies a column. A gap removal and a symbol deletion have different consequences. Give each operation a distinct English label and preview.

| Command | Meaning and invariant |
| --- | --- |
| Select All Gaps | Find literal ASCII hyphens, including leading, trailing and consecutive runs. Selection alone changes no data. |
| Remove All-Gap Columns | Remove only selected columns containing a gap in every alignment member, including hidden or filtered rows. Count columns and cells separately. Show mixed columns as excluded with reasons. Applying the eligible subset requires an explicitly scoped preview. Every ungapped record remains identical. |
| Remove All Gaps in a Copy | Remove all hyphens from the requested records in a new, explicitly unaligned working copy. For the whole file include all records in original order. Open the copy in a separate tab linked to its parent revision. Never silently destroy the aligned layout. Do not treat equal post-removal widths as proof of alignment. |
| Delete Symbols | In unaligned records remove the selected symbols. In an alignment offer width-preserving gap replacement or a clearly described unaligned copy. Never discard symbols in neighboring records. |
| Replace | Apply literal replacements within the selected scope. Use a width-preserving strategy for aligned data. For length changes require an explicit alignment policy or an unaligned copy. Distinguish changes in gap placement from actual symbol additions or removals. |

If a selected subset cannot remove all requested gaps while preserving alignment, say exactly how many remain and offer the copy action. Do not move all gaps to the end and call that deletion. An all-gap input, empty output or unsupported mapping requires explicit handling. Reject an operation that cannot produce a valid output under the declared file profile.

### Sensitive regions and warnings

Before enabling Apply, intersect the planned edits and any coordinate shifts with bookmarks, user-protected ranges, pinned or designated reference records, unresolved review findings, existing annotations if supported, and source mapping boundaries. Add a simple Protect Selection action for user-defined regions, stored by stable ID and revision. Distinguish a read-only lock from a caution. Recheck these conditions in the application layer.

- **Block** invalid symbols, stale revisions, ambiguous edit mappings, hard locks, invalid output, or any operation that would remove unintended symbols. Offer a new preview with explicit exclusions. Never silently skip blocked matches.
- **Require acknowledgment** for edits to flagged or bookmarked locations, ambiguity symbols, loss of alignment, removal of symbols, large length changes, and whole-file operations affecting multiple records. Combine related warnings in one review. Show affected IDs, exact positions and old/new values with jump links.
- **Explain limits.** An unannotated position has unknown biological significance. Use “No configured warnings found” rather than a safety guarantee. Never infer that an edit is biologically correct or that a nearby record determines the correct symbol.

### Deletion shadows that tell the truth

Create a view-only evidence layer using the committed operation log. Store immutable case, record, parent revision, resulting revision, operation ID, removed span, local before/after values, kind, count, and a mapped boundary in the new view. Keep internal coordinates zero-based and half-open. Display user positions as one-based and describe boundaries in words.

Render a narrow, subtle translucent shadow with a small notch at the boundary, approximately 12–18% opacity as a starting point. Adjust for light and dark themes. Add an accessible high-contrast indicator and a count for runs. At the first or last edge, draw inward. When several removals collapse onto one boundary, group the mark and retain each source event. Do not place a placeholder character in the row, allocate layout width, or hide the neighboring symbol.

Hover, keyboard focus or click reveals the original columns, deleted count, operation, and before/after context. Provide Show deletion marks, Previous change, Next change and an accessible history entry. Do not change grid hit targets. Hide or restore marks with undo or redo. Persist through reopen. Map later operations through prior boundaries. If an anchor cannot be resolved, keep the event in history and label it unresolved. A fresh comparison alone is insufficient. Never serialize shadows, spacing or placeholder symbols into clipboard sequence text or FASTA. A separate change report may describe the event under the user's privacy settings.

## 5. Implement one trusted bulk operation

1. Trace the real route through `components/Panels.tsx`, `Inspector.tsx`, `store.ts`, `packages/contracts/src/schema.ts`, NestJS RPC and edit services, domain planning, SQLite commit, rendering, reporting and recovery. Share one validated command path across menu, toolbar and keyboard. Preserve existing single-edit behavior where correct.
2. Plan on a revision-bound snapshot in trusted code. Do not loop over renderer hits or dispatch one ordinary commit per match. The 1,000 search hit cap and the 5,000 comparison cap are presentation limits. Use cancellable, paged or streamed enumeration with full counts and bounded memory. Keep preview, selection and application consistent across pages.
3. Respect the existing one-row-patch-per-record invariant. One option is to construct each changed row once from ordered disjoint spans, preserve fine-grained event ranges, and generate a validated reversible patch for that row. Keep ordered sequence edits consistent with the old and new coordinate spaces. Avoid quadratic repeated string copying. A broad patch must not invalidate untouched bookmarks or falsely mark unchanged text.
4. On confirmation, verify case, record IDs, revision, expected text, match set, exclusions, policy, protection state and digest again. Commit content, provenance, affected mappings, decision, history and idempotency record atomically. A failure or cancellation before commit leaves all records and the head untouched. A derived copy must become visible only once complete. Preserve the original case and source bytes.
5. One undo reverses the full batch. One redo restores the exact result and marks. For a derived copy, keep the parent unchanged and provide a clearly defined undo or discard path in the copy. Neither action overwrites a source or removes other work.
6. Keep the UI responsive. Profile the current `diff.ts` path before using it for large batches. The Myers trace copies its vector at each distance step. Bound memory and time before allocation. Base exact deletion provenance on actual edits even when the general comparison falls back to a coarse result.

## 6. Prove each requirement

Build regression tests for B01–B10, plus the following independent fixtures. All displayed coordinates in this table are one-based. Compute the expected answers separately from production search and editing code.

| ID | Action | Required result |
| --- | --- | --- |
| G01 | Aligned rows `A--C-G` and `AT-C-G`. Find `-` in the entire file. | Five gap cells. Only columns 3 and 5 are all-gap. Removing those two columns produces `A-CG` and `ATCG`. Four cells removed. Column 2 in the first row retains its gap. |
| G02 | From the same original, choose Remove All Gaps in a Copy. | New unaligned rows `ACG` and `ATCG`. Five gap cells removed. Same headers and order. Parent rows unchanged. The first row has a two-gap mark between A and C and a one-gap mark between C and G. |
| G03 | Use `--AC---` and inspect its gap-free copy. | Output `AC`. Counts 2 before A and 3 after C. No extra width. Copy and export contain exactly two symbols. |
| G04 | Find `AC` in `A--C`. | Literal mode returns zero. Ungapped mode finds one non-contiguous hit. A destructive contiguous edit cannot silently consume the two gaps. |
| G05 | Two identical headers with unaligned rows `AcAc` and `ACAC`. Match lowercase `c`, replace with `T`, case sensitive. | Two edits to the first record only. Results `ATAT` and `ACAC`. Undo restores exact case. |
| G06 | In unaligned `AAAAA`, replace `AA` with `T`. Separately replace `A` with `AA` in `AAA`. | Four raw and two non-overlapping matches give `TTA`. The independent expansion produces six As and stops. |
| G07 | Single record `A` repeated 10,001 times followed by `C`. Delete all As. | Exact count 10,001. One atomic change leaves `C`. One undo restores every byte of the working row. Never stop at a visible page. |
| G08 | Lock position 3 in `ACACA` and select all As for replacement with G. | Three matches, one blocked. No partial write. Only after explicitly excluding the lock and refreshing the preview may positions 1 and 5 change to give `GCACG`. |
| G09 | Submit an old preview after a newer edit, change a protection after preview, deliver older search results last, close and reopen a tab, and double-click Apply. | Reject stale work. No cross-case navigation, duplicate revisions or extra undo steps. A retry of the identical committed request returns the original receipt. |
| G10 | Inject a failed write mid-batch, cancel planning, interrupt export, restart, then run successful undo and redo. | No partial edits or lost history, no changed source digest and no damaged destination. Valid output reopens correctly. |
| G11 | Delete the first A in `AAAC`, insert before the affected area, undo, redo, branch and reopen. | Exact original column 1 remains in the audit record. Current marks follow verified anchors only. Abandoned-branch marks never appear on the active branch. |
| G12 | Dirty draft in A, search in B, preview in C, same record IDs across cases. Switch rapidly among 12 tabs. | Stable per-tab content, selection, draft, results, history and focus. Save failure prevents silent closure. |

### Visual and release gates

- Test populated windows at 1280 × 720, 1366 × 768, 1440 × 900 and 1920 × 1080. Include 100%, 125%, 150% display scaling, 200% text, dark and light themes, long aliases, keyboard navigation and narrow widths. Inspect the actual images.
- Assert visible focus, no text/button overlap or unreachable controls, no hidden active tab, no clipped counts, and no notices covering content. Use bounding-box intersections and hit testing at the action center, not only DOM visibility. At 1366 × 768 and default zoom target at least 80 complete columns with the optional pane collapsed.
- Verify the letter drawn at a given coordinate against the committed row after scrolling across tiles, especially columns 255–258. Test before and after horizontal shifts, switching cases, failed writes, undo and redo. Include a keyboard-only run and a scale-change run.
- Run the repository's actual commands. At the audited revision they include `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm check`, `pnpm test:e2e`, `pnpm package`, and `pnpm verify:package`. Run relevant benchmarks with the same inputs before and after. Test a real Windows build when available. State the tested platform and any unavailable checks accurately.
- Perform a final independent review of the changed paths, particularly coordinates, data loss, state isolation, undo, privacy, stale display and destination safety. Add regressions for every new defect, including small visual errors. Never weaken a test merely to obtain green results. Replace obsolete expectations with stronger checks matching this brief.
- Deliver a concise issue ledger with before/after evidence, reproducible commands, real test counts and failures, screenshots of populated tabs, bulk preview, protected matches and deletion shadows, plus known limits and the runnable build location. Mark unresolved correctness, data-loss or privacy issues as release blockers. Do not claim clinical suitability or a zero-error guarantee.

Begin with B01–B06. Demonstrate the corrected failure cases, then complete the full update and verification without waiting for another instruction.
