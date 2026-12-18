# Sequence Studio | Product and engineering plan

**Working title** Sequence Studio · **Required stack** Node.js, NestJS, TypeScript · **Proposed first platform** Windows desktop, local and offline

A reviewer opens yesterday's case. The same record, zoom, and unresolved location are already in view. A small mark on the ruler takes them to an issue. They see the source and working copy aligned, inspect the supporting information, make a decision, and move on without losing their place. Before export they can answer three questions. What changed? Why? Can I recover the original?

That is the experience to build. The previous Claude study is the source for decisions about existing workflows. This plan does not assert that the study has been supplied, that a specific behavior was tested, or that any improvement has already been measured.

Use [claude.md](./claude.md) for standing rules and [prompt.md](./prompt.md) for the build request. Keep this filename as supplied.

## Release map

| Phase | Outcome the user can verify | Exit evidence |
| --- | --- | --- |
| P0 | Decisions reflect the previous study | Source register, disputed findings, workflow comparison |
| P1 | A manual change survives restart and export | The worked example below passes end to end |
| P2 | A crowded alignment remains easy to navigate | Populated screens, keyboard test, stable selection |
| P3 | Common tasks take fewer repeated actions | Case switching, manual alignment, search, comparison and history tests |
| P4 | Every supported file has an honest fidelity contract | Import, failure, recovery and round-trip fixtures |
| P5 | A reviewer can inspect and control every suggestion | Off, accept, modify, reject, defer, conflict and undo tests |
| P6 | A new user can install, verify, and recover work | Tested artifact, benchmarks, support matrix and operator guide |
| P7 | A future model can be evaluated responsibly | Design only in this release. No training or data collection |

P0 through P6 are the current build request. Deliver P1 early, then keep going. Prioritize confirmed needs over speculative breadth. If evidence is missing, proceed with labeled defaults and keep the corresponding compatibility checks open.

## P0 | Reconstruct the earlier study

### Build an evidence register

Search within the authorized project and the owner's supplied evidence directories. Include relevant Markdown, PDF, local reports, test code, logs, screenshots, recordings, and output pairs. Skip unrelated private folders, generated dependencies, and caches. Identify the BioEdit build and OS where possible. Read tables, images, and output files in context. Mark unreadable sources explicitly.

Use a compact register such as `docs/evidence.md`. Keep raw evidence private. Use a stable ID and a safe relative locator for each finding. Document page, heading, timestamp, test name, or line range precisely enough to revisit it.

| Field | What to enter |
| --- | --- |
| Evidence and provenance | ID, source locator, build, input type, conditions and limitations |
| Workflow | User goal, starting state, steps, expected behavior and actual result |
| Evidence status | Reported, reproduced, documented, contradicted, or unknown |
| Product decision | Preserve, simplify, repair, deliberately differ, defer, or investigate |
| Verification | Requirement ID, test ID, comparable baseline, new result and remaining uncertainty |

A public feature description does not verify a particular installed build. An inaccessible recording is an evidence gap. An old suggestion is a proposal until tested. Where independent sources disagree, record both results with their conditions and link the smallest discriminating test. Never replace a missing timing with zero.

### Turn findings into product choices

1. Reconstruct the user's real work sequence. Count repeated selections, dialog transitions, lost positions, restarts, and opportunities to damage a record. Include behaviors that already work well.
2. Address possible corruption, wrong coordinates, or lost history before convenience features. Then rank by observed frequency, effort saved, severity, and confidence. Avoid invented scoring weights.
3. For each important workflow, assign a new test. Run equivalent tasks with the same fixture, start state, and finish condition when both programs are available. Separate recorded action counts from estimates and timings from user preference.
4. Keep a compatibility table for **all** behaviors encountered, including unimplemented ones. An unavailable feature needs an explicit scope decision. If the study reveals a different dominant file type, move its adapter earlier without weakening the edit and recovery tests.

For example, if a report says reviewers repeatedly reopen a file to compare changes, verify that observation first. Test a pinned source row on the same task and count reopen actions. This example is hypothetical.

**Exit gate E01.** Every prioritized item links to evidence or is labeled as an owner requirement or design hypothesis. If the study is unavailable, record P0 as provisional and revisit before making parity claims.

## P1 | Deliver a real editor from file to file

### Worked acceptance case A01

Create this tiny synthetic aligned FASTA fixture locally. It contains no patient or sample information.

```text
>row-a
AC-GTNA
>row-b
ACTGTCA
```

| Step | Observable result |
| --- | --- |
| Open as an alignment | Two distinct records, seven columns, original order and headers preserved. Capture a source digest. |
| Select row A, column 3 | The readout says “Alignment 3 · Gap · between sequence 2 and 3”. No fabricated sequence position. |
| Select row A, column 6 | The readout says “Alignment 6 · Sequence 5 · N”. Row B at the same column is sequence position 6. |
| Manually enter C in row A | Preview one substitution, N → C, at row A sequence position 5. The operator supplies C solely for this test. A matching neighbor does not establish correctness. |
| Confirm | The working row becomes `AC-GTCA`. The original remains `AC-GTNA`. Row B stays `ACTGTCA`. A change mark links to the recorded decision. |
| Undo, redo, close and reopen | Undo restores the original content. Redo restores the edit. Restart preserves the selected record, working revision, and recoverable history. |
| Export aligned FASTA to a new path | Reopen with a fresh reader. Verify both rows, order, headers and gap columns against the expected values. Check the source digest again. |
| Restore the original revision | A new reversible restoration preserves the earlier exported revision and history. |

Also test the first and last columns, consecutive gaps, an entirely gapped row under the declared profile, identical display names, a canceled edit, and a pasted block with an invalid character. Verify restart with the operating system network disabled.

### Architecture for a fresh repository

Use a small modular desktop application. Default to a pnpm workspace with strict TypeScript and one lockfile. Use compatible supported Node.js and Electron releases. Record the development Node version and the Node runtime embedded in the packaged application. Verify native bindings in both environments before adopting them.

| Component | Implementation and responsibility |
| --- | --- |
| `apps/desktop` | Electron main process starts a NestJS standalone application context, owns native dialogs and application lifecycle, and shuts down workers and storage cleanly. No listening port is required. |
| `apps/editor` | React and Vite. Semantic controls, virtualized record names, layered Canvas 2D sequence rendering, keyboard interaction and an accessible text representation. |
| `packages/domain` | Pure operations for records, projections, selection, edit validation, history, diffs, and review transitions. Use independent unit tests. |
| `packages/contracts` | Shared runtime schemas and TypeScript types for bounded requests, results, errors, and progress. Version contracts and reject malformed requests. |
| `packages/application` | NestJS modules for cases, import, editing, review, export, and jobs. Providers coordinate domain logic and storage transactions. Exercise the actual modules in integration tests. |
| `packages/adapters` | SQLite, immutable source storage, format readers and writers, and the optional suggestion provider. Keep native dependencies replaceable. |
| `packages/workers` | Node worker threads for long parsing, indexing, large diffs and export preparation. Use cancellation, bounded buffers and revision-tagged results. |

Adapt names to an existing repository. Keep the domain usable without Electron. Use a thin preload bridge with an allowlist of operations, isolation, sandboxing, restrictive content policy, and sender validation. Deny unexpected navigation. No renderer Node access, arbitrary file paths, generic IPC calls, or exposed shell execution. A native dialog returns a scoped file handle. Revalidate each request in trusted code. Treat file contents, case labels, and returned provider text as untrusted.

**Request path.** The renderer requests a preview using a case ID, record ID, base revision and typed operation. NestJS loads the relevant snapshot, validates the request, and returns a diff plus a preview identifier bound to those inputs. On confirmation it validates again, commits once, and returns the new revision with affected ranges. The renderer refreshes only those ranges. Duplicate submissions with the same request ID and payload return the original result. Reusing that ID with a changed payload must fail.

Use a local SQLite transaction for the revision, operation, review decision when applicable, and case head. Keep large immutable source bytes in a private case store with a digest and verified reference. Stage and verify source bytes before making them reachable. Recover orphaned staged files safely after interruption. Keep UI preferences separate. Use explicit schema migrations, backups before upgrades, and a tested restore path. Never put the payload of an edit in diagnostic logs.

### Data model and invariants

| Entity | Essential information |
| --- | --- |
| Case | Opaque ID, local display name, source references, ordered record IDs, active working revision |
| Source | Exact bytes, digest, format profile, parser version, import warnings |
| Record | Stable ID independent of header, full original header, explicit alphabet, symbol sequence, optional quality and trace links |
| Alignment | Member record IDs, per-row gap mapping, column count, revision and validity |
| Revision | ID, parent, operation group, author type, time, content digest and optional checkpoint |
| Review item | Target snapshot, typed range, observed content, supporting evidence, optional proposal, status, provider identity |
| Decision | Review ID, decision, final operation if any, resulting revision, reason and provenance |
| View state | Case, selected record and anchor, viewport, zoom, filters, pinned rows and comparison state |

Use an explicit mapping across alignment columns, ungapped record positions, and immutable source positions. A gap maps to a boundary. An inserted symbol has no measured source position. A deletion remains visible at an anchor in the history. Store both sides of a change. For A01, the internal alignment interval is `[5, 6)` and the row A sequence interval is `[4, 5)`.

Keep annotation anchors and the selected position stable through edits when the mapping is unambiguous. Otherwise mark the affected anchors unresolved and ask the reviewer to relocate them. A stale background result can never replace a later revision. Reject mismatches visibly and offer a fresh preview.

## P2 | Design the reading and review experience

### Give the document the space

Start at 1440 × 900. Use a compact top strip about 44 px high for case tabs, Open, Undo, Redo, Compare, and Export. Show save status in words. Below it, a thin full-width overview conveys the viewport and marks. The ruler, row names, and sequence cells share one coordinate layout. Keep record names pinned during horizontal movement and the ruler pinned during vertical movement.

Start with a resizable name gutter around 184 px. A second, collapsible case browser appears only when requested. Anchor the inspector to the active selection, outside the text area. Compare a 320 px side inspector with a bottom review strip. Choose the arrangement that leaves enough visible context and avoids covering the selected bases. At smaller widths, collapse secondary controls before shrinking glyphs. Keep a single active inspector.

Use a warm neutral paper surface, dark ink, restrained teal for focus, and amber for pending review. A starting light palette uses `#F7F8F6`, `#172625`, `#00685F`, and `#895100`. Validate actual foreground and background combinations in both themes. Use a local system UI font and an embedded or system monospace font with distinct glyphs, disabled ligatures, and measured cell widths. Begin at 16 px for symbols. Allow size, density, theme, and contrast adjustments. Keep selection, status, and sequence coloring independently distinguishable.

### Make cases recognizable without opening them

Use a compact document switcher instead of a wall of cards. Each row has a local alias, a short horizontal preview of record lengths and review marks, the last visited position, and one plain-language state such as “3 places to review” or “Saved locally”. Label the preview as relative within the case. It must never imply that two cases share an alignment. Keep raw sequence text out of recent-file previews. A privacy switch hides names and previews when sharing a screen.

Let the reviewer pin active cases, type to narrow the list, and press Enter to resume. A temporary preview must leave the open document and its draft untouched. Give every state an explicit recovery action. For example, if a source snapshot is unavailable, offer Locate or Restore and check its digest before reconnecting it. Never silently substitute another file with the same name.

### Three interactions that should define the product

1. **Click a mark, stay in context.** The overview compresses long records into bins. Each bin has a count and accessible label. Clicking a cluster reveals a short ordered list or zooms to it. Selecting a mark keeps the previous location in navigation history. A Back action returns to the exact earlier viewport.
2. **Compare in place.** Pin the immutable source directly above the working row. When a change is selected, center both on a shared anchor. Show unchanged context on either side. Mark insertions with a cap and deletions with a boundary tick. Let the reviewer expand collapsed unchanged spans. Never imply an exact correspondence where the mapping is uncertain.
3. **Review without reopening dialogs.** A single inspector shows record, both coordinates, original, working value, proposed value if available, reason, and source of the evidence. Offer Accept, Modify, Reject, and Later where valid. A mark-only finding offers Inspect, Resolve, and Later. After a decision, move to the next unresolved item only if the user enabled that preference. Keep Undo in reach.

| View | What the reviewer sees | What must remain true |
| --- | --- | --- |
| Overview | Density of issues and edits, labels and viewport | Aggregate bins never pretend to show individual symbols |
| Reading | Clear letters, faint column grouping, ruler and pinned labels | Zoom preserves the selected symbol and row |
| Detail | Source and working row, evidence, optional real trace | No invented scores or placeholder peaks |
| Focus | Current row, relevant neighbors and one active issue | Escape restores the prior layout and position |

Use a hollow diamond for a pending concern, a solid underline for a committed change, a boundary mark for a deletion, and an outlined focus ring for selection. Provide a text legend and selectable lists for the same information. Avoid a full grid of saturated background tiles. Use subtle grouping every ten columns without changing the data. Distinguish lowercase symbols, gap characters, and ambiguous symbols even in monochrome.

### Interaction and accessibility tests

- **V01** Arrow keys move by cell, Shift plus arrows expands selection, and Enter opens deliberate editing. Escape cancels a draft before leaving the editor. Tab reaches other controls. Never trap keyboard focus. Provide a documented command search and remappable shortcuts.
- **V02** Ctrl+G opens Go to with an explicit coordinate selector. F8 and Shift+F8 visit next and previous review locations. Ctrl+Z undoes the active draft first, then the last committed operation when focus returns to the editor. Prevent double handling by the shell and renderer.
- **V03** Use one geometry function for drawing, pointer hit testing, scrolling, zoom, and keyboard focus. Test fractional scaling, a scrolled viewport, row reordering, font fallback and a resized window. A pointer at a cell center must select the drawn cell.
- **V04** Expose the active row, column, ungapped position, value, selection and review state through semantic controls or a synchronized, bounded accessible grid. Provide a plain-text selection view. Verify with keyboard and a screen reader where available. Avoid creating one DOM node per symbol in the full document.
- **V05** Inspect populated views at 1366 × 768 and 1920 × 1080, light and dark, including 125% display scaling and 200% text zoom. Test long names and mixed Arabic and English labels. Keep sequence cells and rulers left to right. Provide reduced motion and visible focus.

Target at least 80 fully readable columns in the default reading view at 1366 × 768 with the inspector closed. Measure the actual font and row gutter. When enlarged text reduces that count, prefer horizontal navigation to shrinking text.

## P3 | Shorten repeated work

| Workflow | Proposed behavior | Acceptance test |
| --- | --- | --- |
| Resume work | Reopen several cases as tabs, preserving each case's selection, zoom, pins, filters and next unresolved issue | W01. Switch A → B → A after independent edits. No state leaks between cases. |
| Find a record | Search headers and exact symbol text, choose case sensitivity and scope, and preview hits with both coordinates | W02. Duplicate names remain distinct. A hit spanning a visible group separator still works. |
| Inspect differences | Pin a reference row, dim matching columns on demand, and jump between differences | W03. Filtering changes only the view. A difference from a reference never becomes a correction automatically. |
| Edit safely | Default to navigation. Make overwrite, insertion and alignment editing explicit. Support keyboard input, bounded paste, deletion and replace with preview | W04. Escape leaves the revision unchanged. An invalid paste creates no partial edit. |
| Adjust manual alignment | Allow gap placement and movement into available gap space with a live row preview. Offer keyboard equivalents | W05. Gap-only operations preserve every ungapped row and the rectangular alignment. A move that would discard a symbol is refused. |
| Revisit a finding | Bookmark an anchored region with a note. Filter by unresolved, deferred, changed, or reviewed | W06. After a length change the note follows a verified mapping or becomes visibly unresolved. |
| Process a folder | Select several inputs, preview names, duplicates and failures, then open valid cases or stage separate exports | W07. One damaged file cannot corrupt another case. Cancellation leaves a list of completed and skipped items. |
| Share a review | Export a local change report listing record alias, coordinates, old and new values, decision, reason and revision | W08. Report rows match committed changes. Raw symbols and identifying headers require explicit inclusion in the report. |

Save durable edits automatically after confirmation. Show “Saving”, “Saved locally”, or “Save failed” based on the storage result. Keep unfinished drafts separate and offer recovery without committing them. A single Save As command exports a new copy and never changes the source association.

Use a document-level history with named checkpoints and a timeline that opens a selected difference directly. Preserve redo until a new edit creates a branch. Keep the former branch recoverable as a checkpoint. Test inserting a symbol before an earlier edit, then comparing with the original. A fixed index comparison that marks the entire suffix as changed fails this test.

For an aligned record, a length-changing sequence edit must preview how the alignment will be preserved or explicitly detached into a separate working copy. Never silently shift unrelated rows. Allow no destructive multi-case command without an exact scope preview and confirmation.

## P4 | Prove file fidelity and recovery

Treat formats as separate contracts. Publish a matrix with profile, read, display, edit, export, known losses, maximum tested size, and fixture IDs. Mark each cell as verified, partial, blocked, or unsupported. Avoid a single “supports” checkmark.

| Priority | Format or view | Delivery contract |
| --- | --- | --- |
| Required | Single and multi-record FASTA | Preserve full headers, order, case and approved alphabet. Handle wrapped lines and LF or CRLF. Preserve original bytes separately from normalized display. |
| Required | Aligned FASTA | Require an explicit aligned profile. Preserve gap columns, width, row order and stable IDs. Flag ragged input without auto-padding. |
| Required | Native case | Restore original snapshots, working state, source mappings, review notes, history and view state. Version the schema. Validate backups before restore. |
| Current release after core formats | FASTQ with a declared quality encoding | Validate symbol and quality lengths and supported encoding. Keep imported scores tied to source positions. Disable unsupported edited FASTQ export when fidelity cannot be guaranteed. |
| Evidence-led | ABI or AB1 chromatograms | Prioritize if the earlier study shows trace-based review. Start with a validated read-only source trace and synchronized cursor. Keep edits in a derived record. |
| Evidence-led | Other alignment, annotation or legacy formats | Add the highest-value confirmed formats one at a time using independently checked fixtures. State every field omitted by a conversion. |

For aligned data distinguish DNA, RNA, protein and unknown alphabets. Allow explicit user choice where detection is ambiguous. Display uncertain input in a safe preview. Do not guess its type from a short prefix. Apply format-specific validation, including distinct rules for gapped and ungapped files. Preserve unsupported source content for recovery.

For trace review, render actual sampled channels with an accessible legend, independent amplitude and horizontal zoom, and unchanged source calls above the working row. Link a reviewed symbol to the source only when a reliable mapping exists. If trace data is unavailable, explain why and keep ordinary editing usable. An adapter that reads only called symbols must not advertise trace visualization.

### Failure tests

- **F01** Empty input, missing header, unexpected byte, duplicate display names, mixed case, wrapped lines, truncated quality or trace data, oversized declared length, and unsupported encoding. Give a useful file or record location and a safe next action.
- **F02** Export to a new path using a verified temporary file in the destination directory. Check the expected revision and destination identity before finalization. Protect originals even when addressed through aliases. Do not overwrite an existing destination without explicit confirmation.
- **F03** Simulate cancellation, an unwritable destination, insufficient disk space, interruption during save and a damaged backup. A failed export leaves the prior destination intact. A failed save keeps unsaved work visible. Restart offers the last intact revision without discarding recovery evidence.
- **F04** Open the same case twice. Reject a stale writer and preserve its draft. Simulate worker failure and out-of-order messages after a case switch. Never paint results onto another document.
- **F05** Use independent expected outputs or a second validated reader for round trips. Compare semantics for normalized export and byte equality for an explicit original-copy export. A reader and writer sharing the same defect must not certify each other.

## P5 | Make assistance optional and reviewable

### What to ship now

The manual editor runs with no provider. An optional local checker can flag inconsistent formatting, unresolved mappings, duplicate labels, or a reviewer-requested category such as ambiguous symbols. Explain the observation without asserting a biological error. Offer a reversible proposal only for a well-defined action, such as trimming trailing whitespace from a display label after preview. Keep the original header intact.

Use a single provider contract for deterministic checks and future model adapters. A provider receives the minimum authorized read-only snapshot plus a cancellation signal. It returns findings, never executable code, SQL, direct writes, or arbitrary commands. Validate results against a versioned runtime schema and a small allowlist of supported actions.

| Finding field | Rule |
| --- | --- |
| Identity | Unique finding ID, analysis run, provider kind, provider version and schema version |
| Scope | Case, record, exact base revision, coordinate space, half-open range or metadata field, and expected prior content fingerprint |
| Explanation | Plain-language reason, supporting observation, limitations and optional evidence link within the case |
| Action | Flag only, abstain, or a typed proposed change with an exact before and after |
| Uncertainty | Optional calibrated score with defined meaning and calibration version. Otherwise omit the number. |
| Decision | Recorded separately by the application, including original proposal, final human choice and resulting revision when applicable |

### Two demonstrations for the same interface

**A production check.** On row A in A01, enable a user-requested review of ambiguous positions. The inspector can say “N is recorded here. The source file has no quality scores. Keep it or inspect the original.” Show a hollow mark at column 6. Do not recommend C from row B. Choosing “Keep as recorded” resolves the item without changing the sequence.

**A contract test.** A test-only provider returns the scripted A01 substitution. Label it “Test fixture” in the test build. Exercise Accept, Modify, Reject and Later on separate clean copies. The production build excludes this provider and its fixture. A successful test establishes the review mechanism only.

### Decision rules

- **R01** Pending or deferred items can be inspected. A user may accept an actionable preview, modify it and confirm a new preview, reject it, or defer it. Flags have no Accept action. Abstention never creates an edit.
- **R02** Commit accepted or modified content and its linked decision in one transaction. Preserve the original suggestion and final human change separately. A rejected or deferred item never mutates the sequence.
- **R03** If the base revision changed, mark the result stale. Revalidate against the latest snapshot and present a refreshed preview before any decision that writes content. Group overlapping proposals as conflicts. Never use a silent last-write-wins rule.
- **R04** Clicking a history mark opens the old and new spans, evidence, author type and current disposition. Undo records the reversal and updates the active marks. A reversed edit remains discoverable in history.
- **R05** On timeout, invalid provider output, cancellation, or provider absence, leave the document unchanged and editing available. A late result after switching cases cannot modify the current review queue.
- **R06** Filter the overview by pending, accepted, modified, deferred and reversed changes. Keep committed history distinct from reference differences. A reviewer must be able to locate every applied edit without reading a log file.

## P6 | Verify the release

### Measure what matters

The following are proposed targets for development. Record the actual CPU, RAM, storage, OS, build, runtime, display scaling, dataset shape and run count. Use a packaged production build. Measure at least five cold launches and at least 100 interactions per latency workload. Report medians for launch and p95 for interactions. Record peak memory and failures. Keep raw measurements separate from targets.

| Workload | Proposed target or invariant |
| --- | --- |
| Cold launch with no case | Median time to an interactive Open action at most 3 seconds on the declared test machine |
| 100 aligned rows × 10,000 columns | First usable viewport within 2 seconds after file selection. Keyboard movement to next paint p95 under 50 ms |
| 1,000 aligned rows × 50,000 columns | Stress test with bounded rendering and cancellation. Record load time and peak memory. No crash, stale paint or silent truncation |
| Review 20 prepared locations | Each next-location action requires one shortcut from the focused editor. No reopening a case. Measure wrong-position decisions separately |
| Save and reopen across 20 edit cycles | Exact expected content, mappings and history after every cycle. Investigate sustained memory growth |
| Recovery and fault suite | Zero silent source changes, unexpected partial commits or unexplained export differences across supported fixtures |

Profile before tuning. Begin with visible row and column windows, bounded tile caches, and separate layers for text, selection and evidence. Invalidate only affected tiles. Keep long jobs off the interaction thread. If measurements justify a different renderer or storage representation, reproduce the gain on the same fixture and rerun hit-testing and accessibility tests.

### Release checklist

- [ ] E01 has a visible status. Every claim about the old program has a source and a stated verification level.
- [ ] A01, V01–V05, W01–W08, F01–F05 and R01–R06 have real results. Record failures, blocked tests and unsupported formats prominently.
- [ ] Run strict type checks, lint, domain examples, randomized edit and undo tests, NestJS integration tests with disposable SQLite stores, and an end-to-end desktop suite using Playwright or an equivalent verified harness.
- [ ] Validate a clean install or portable build, offline launch, file associations if provided, app restart, migration and backup restore. Check paths with spaces and Arabic characters. Test the actual Windows build before calling it Windows-verified.
- [ ] Inspect focus order, readable contrast, screen-reader output where available, and light and dark screenshots populated with synthetic data. Record observations and changes made after inspection.
- [ ] Check that packaged code excludes test providers and debug endpoints, the renderer lacks privileged APIs, inputs are bounded, and network monitoring during offline workflows shows no attempted case uploads.
- [ ] Provide the runnable artifact or exact reproducible build commands, startup guide, format matrix, shortcut sheet, recovery steps, and known limitations. Record signing status accurately.
- [ ] Compare equivalent tasks only. If the old app cannot be run, publish new measurements alone. Claim preference only after actual users have tried both workflows.

### A short usability study for later validation

Ask reviewers to open a case, find a marked gap, explain its position, change one symbol, reject another suggestion, recover an earlier version, and export a copy. Counterbalance which application is tried first when comparison is possible. Capture completion, time, mistakes, need for help, and confidence in what was saved. Ask what felt confusing and what they would keep. Treat a faster task with more incorrect edits as a failed improvement.

## P7 | Future model for case cleanup

**Design boundary.** Prepare the review interface in P5. Future model development starts only with a defined task, approved data and a separate decision to proceed. The first useful question is “Which locations deserve a human look, and why?” A later question is “Can the system propose a specific reversible cleanup that a reviewer can verify?” Keep those evaluations separate.

### Data and evaluation plan

1. **Define the target.** Have reviewers agree on the meaning of a correct flag, an acceptable cleanup, an ambiguous case and a case that must stay unchanged. Distinguish file-format cleanup from interpretation of measured evidence. Keep uncertain examples explicitly unresolved.
2. **Separate history from training.** Retain ordinary history for recovery. Default to no training export. A future opt-in collection must have documented permissions, purpose, access controls, retention and deletion procedures. Removing a case name alone does not establish anonymity.
3. **Curate labels.** For authorized examples, distinguish the initial observation, proposed action, human modification, rejection, subsequent reversal and independently reviewed outcome. Do not treat every acceptance as truth or every rejection as an error. Keep unchanged controls and disagreements.
4. **Prevent leakage.** Keep related cases, repeat exports, duplicates and revisions of the same source in the same data partition. Reserve an untouched evaluation set before comparing approaches. Document which file types, quality conditions and sources are represented.
5. **Evaluate in stages.** Compare against no assistance and the deterministic checker. Measure correct localization, missed issues, false flags per case, unwanted change proposals on unchanged controls, abstention, calibration when applicable, and human review time. Report uncertainty and results for relevant subgroups.
6. **Set release criteria before evaluation.** Domain reviewers must define acceptable error limits and minimum benefit. Block deployment when unsupported inputs appear, evidence is inadequate, or the model fails a required subgroup. A high acceptance rate alone is insufficient.
7. **Introduce cautiously.** Begin with offline evaluation on approved records, then a separate opt-in review pilot. Keep the model local where practical, versioned, replaceable and easy to disable. Preserve a deterministic fallback and test rollback. Never silently apply a prediction or retrain from live activity.

The future model handoff should include its intended use, excluded use, data provenance, known failure modes, measured performance, abstention behavior, version compatibility, and rollback instructions. A trained model is outside the current release.

## Reference notes

The owner's study and test artifacts establish what happened on the owner's system. Use these public references for the narrower purposes listed below. Check current documentation before selecting versions.

- [Tom Hall's BioEdit feature overview](https://thalljiscience.github.io/page2.html) provides a checklist for manual editing, color display and trace review. Verify the installed build independently.
- [NestJS standalone applications](https://docs.nestjs.com/standalone-applications) describes the application context used by the proposed offline architecture.
- [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security) covers isolation, trusted content and sender validation.
- [NCBI nucleotide FASTA guidance](https://www.ncbi.nlm.nih.gov/genbank/fastaformat/) and [SRA file guidance](https://www.ncbi.nlm.nih.gov/sra/docs/submitformats/) describe specific submission profiles. Keep aligned FASTA and internal editing rules distinct from submission requirements.
- [Biopython ABI reader documentation](https://biopython.org/docs/latest/api/Bio.SeqIO.AbiIO.html) provides an independent reference for adapter evaluation. The desktop app should not require a Python installation.
- [W3C grid interaction patterns](https://www.w3.org/WAI/ARIA/apg/patterns/grid/) and [WCAG 2.2](https://www.w3.org/TR/WCAG22/) guide keyboard and visual accessibility checks.
