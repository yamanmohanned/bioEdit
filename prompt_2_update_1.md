# Sequence Studio — Update 2.1: Research-Grade Bioinformatics Workbench

**File:** prompt_2_update_1.md  
**Repository:** yamanmohanned/bioEdit  
**Implementation starting branch:** claude/laughing-ritchie-l6nx3m (verify the current remote HEAD before starting)  
**Audience:** Claude Code and subsequent engineering reviewers  
**Owner objective:** Transform the existing safe sequence editor into an original, reliable, integrated bioinformatics workbench that substantially reduces repetitive laboratory-analysis work and unnecessary switching among applications.

## 0. Mission, execution rules, and scope

Act as a senior bioinformatics software engineer, scientific QA lead, desktop UX architect and release engineer. Implement the work, not merely a proposal, report, mockup, or superficial redesign. Preserve the working application and its existing safety guarantees. Use incremental, independently testable milestones; implement the highest-risk gates first.

The target is a professional, Windows-first, local/offline research application for inspecting, editing, comparing, aligning and analyzing **existing** biological sequences and laboratory measurements. Make it meaningfully easier than traditional workflows, while retaining scientific correctness and human decision authority. This is a research-use tool; it is not a clinically validated diagnostic device. Do not claim universal superiority, invented accuracy, or unsupported platform compatibility. Do not design novel biological sequences or optimize biological function; stay within existing-record review and analysis. Do not automatically change measured data based on consensus, statistical anomalies, or AI.

**Hard constraints:**

- Keep the existing Node.js / NestJS / TypeScript / React / Electron architecture, pure domain boundaries, SQLite revision store and scoped IPC unless a measured, documented need justifies a compatible incremental change.
- All application UI, menus, settings, errors, tooltips, documentation, comments in new code, reports, screenshots and fixtures authored for this project must be in English. Preserve imported headers, original bytes and user data regardless of language; never alter scientific data for localization.
- Maintain an original, visually distinct design. Do not copy BioEdit code, icons, installers, proprietary UI artwork or other third-party assets.
- Preserve immutable source snapshots (exact bytes, digest), stable record IDs, explicit coordinate systems, transactionality, revision history and restoration, safe export, protection policies, draft recovery and offline operation. Never regress tested features.
- No hidden network requests, telemetry, automatic upload, remote inference, or transmission of case data. Optional network tools require explicit per-job consent and clearly identify the recipient and data being sent. Keep non-network workflows fully operational.
- Use real, pinned, licensed scientific engines where appropriate. No fake scientific results, dummy chromatograms, placeholder buttons presented as implemented, or hardcoded benchmark results.
- Do not use unverified real laboratory/patient data, publish private data to GitHub, or include raw sequences in diagnostic logs. Use public non-sensitive research data, licensed fixtures and synthetic edge cases. Real laboratory inputs require explicit authorization and local-only handling.
- Work on an integration/update branch created from the newest verified implementation, not the specification-only main branch. Preserve all user changes, record baseline SHA and destination SHA, avoid force pushes, and use reviewable commits. Do not merge, publish, sign or release without separate owner authorization. Do not commit generated binaries, Electron runtime directories, credentials, original BioEdit installers, or private sample data.
- Respect existing repository instructions; reconcile conflicts explicitly. Complete each phase with evidence and a handoff before moving to the next. If context or resources run short, checkpoint and resume from the written status, not from assumptions.

## 1. Mandatory repository audit and baseline

Before any edits, read the entire applicable repository instruction set and inspect the actual code and tests. At minimum read:

- claude.md, plane.md, prompt.md, Sequence_Studio_Update_Prompt.md (if present), and this document.
- README.md, docs/handoff.md, docs/status.md, docs/known-limits.md, docs/format-matrix.md, docs/operator-guide.md, docs/workflows.md, docs/evidence.md, docs/design-review.md, docs/benchmarks.md.
- The domain edit/coordinate/bulk logic, application services, adapters and persistence, Electron main/preload/IPC, editor store and rendering, tests, CI and packaging scripts.

Use the newest actual implementation; the previous documentation reports main as specification-only, main-agg9wb at the earlier Codex implementation, and claude/laughing-ritchie-l6nx3m as the later implementation. Verify that this remains true rather than trusting the report. The earlier handoff records code head 727831b and reports 314 unit/application, 89 end-to-end and 4 packaged tests on Linux, plus 8 benchmarks. These are historical reported results, not new evidence.

Run the existing build, strict typecheck, lint, unit/integration, end-to-end and package checks where the environment permits. Record actual numbers, environment, dependencies, failure logs without sequence content, and baseline benchmark results. Identify stale documentation, existing features, known defects, partial features and deliberately deferred scope. Build a requirements matrix with IDs, dependencies, current state, priority, test IDs, evidence and remaining limitations.

Review public BioEdit documentation (https://thalljiscience.github.io/ and https://thalljiscience.github.io/page2.html) and the prior in-repo study. Compare against real workflows rather than blindly copying menus. Consult current official specifications and documentation for adopted formats and algorithms, record versions, limitations and licenses. Do not assume legacy integrations still function. Separate reference claims, previous observations and independently reproduced results.

**Deliver first:** docs/update-2.1/baseline.md, requirements-matrix.md, implementation-plan.md, and a short evidence register. No duplicate work: extend existing modules and tests where possible.

## 2. Phase A — Critical correctness and Windows validation (release blocker)

### A01. Reproduce and fix the owner-reported edit problem

The owner opened KAT-alignment.fasta as aligned DNA. The import preview detected 53 records and 4,343 aligned columns. On record ASV05781; Kathablepharidida, row 12, alignment column 1325 / ungapped position 1308, a lower-case g to a substitution was previewed. The UI reported one substitution and valid aligned FASTA width, but the owner saw no visible change. At column 1321 a gap replacement was correctly rejected with a suggestion to insert symbols.

Treat the substitution problem as a reproducible user report, not a confirmed engine defect. Establish whether the edit was only previewed, confirmation was inaccessible, commit failed, the wrong tab/record was active, the source row was inspected, or the renderer/cache remained stale. Reproduce on a public fixture when the exact bytes are available and verify identifiers/coordinates; use a minimal synthetic equivalent otherwise. Do not invent expected real-data bases.

Trace selection target, preview fingerprint, revision, command request ID, commit receipt, authoritative working row, renderer tile invalidation, comparison row and export separately. Preserve the original saved snapshot. Fix the smallest root cause, not merely the success message. Establish a visible, unambiguous Pending preview → Confirming → Applied → Saved locally or Failed state; never report success before a durable commit. A successful commit must bring the changed position into view and mark it, update the status/inspector, record an audit event, and keep the source row visibly labeled as original.

**Acceptance:** cancel leaves the head and bytes unchanged; confirmation applies exactly once to the intended record and position; original remains g, working row becomes a, unaffected rows remain byte-equivalent at the sequence level, aligned width remains 4343 for the exact KAT case; Undo/Redo, tab switching, close/reopen, export and independent readback agree. Verify lowercase and uppercase behavior, stale preview after selection or revision change, duplicate submission, failure/retry and rendered glyph correctness. Test clicking the actual UI and keyboard confirmation. Add regression tests that demonstrably fail when the defect is reintroduced.

### A02. Preserve coordinate and transaction integrity

- Internal intervals remain zero-based half-open; UI uses labeled one-based alignment, ungapped, source and trace coordinates. Gaps map to explicit boundaries, not imaginary bases. Inserted bases do not acquire invented source/trace positions.
- Repair sticky unresolved bookmark anchors: derive mappings along revision paths, restore anchors on undo/restore when valid, handle branch divergence and mark unmappable ranges explicitly. Test deletion, insertion, gaps, slide, sorting, bulk operations and duplicate headers.
- Audit and harden preview/commit, edit/render, bulk, export, protection, revision, backup and recovery paths, including independent review of bulk.service.ts, edit.service.ts, bulk.ts and store.ts. Do not weaken validation in Quick Edit.
- Test atomic write, disk full, destination collision, file locks, stale revisions, duplicated request IDs, interrupted writes, crash recovery, corrupt snapshots, schema migration and rollback. Retain old destinations until verified replacement succeeds.
- Preserve locks/caution ranges, annotations, evidence and stable record IDs through edits and undo/redo. Fail closed on unknown mappings. Record the intended operation, not a guessed textual diff alone.
- Verify that gap-only operations never change ungapped sequences; every aligned export must remain rectangular, or explicitly produce a separate unaligned artifact. Do not silently pad ragged records or truncate names/data.

### A03. First-class Windows release engineering

Run the existing Windows portable workflow, or add a properly scoped Windows CI job if it is missing. Record Win10/Win11 environment, DPI, CPU, memory, filesystem, runtime version and results. Test real Electron windows, install/launch, file dialogs, Unicode/spaces/long paths, drive letters, UNC paths, reserved names, read-only files, exFAT or network-share export fallbacks when available, crash/reopen and backup restore. Test DPI 100/125/150/200%, small and full HD windows, light/dark, multi-monitor behavior if possible. If Windows execution is not available, mark it BLOCKED, not passed, prepare reproducible commands and continue non-release-blocking work.

Prepare reproducible x64 portable artifact, checksum, build metadata, dependency notices, clean-machine smoke instructions and installer architecture (e.g. appropriate Electron packager). No fake signature: signing certificate is an owner decision. Test installer upgrade/uninstall and data-directory preservation once packaging is authorized. Never ship private fixtures or debug APIs.

**Gate A:** verified file-to-file correctness, no unexplained test regressions, named unresolved risks, source protection intact. Windows verification is required for a Windows-ready declaration.

## 3. Phase B — Fast professional editor, accessibility and workflow reduction

Build an editor that reduces repeated clicks and tool changes without sacrificing correctness.

### B01. Editing interaction

- Explicit Navigation, Quick Edit and Review modes. Default to safe navigation. In Quick Edit, a typed valid symbol or bounded paste stages/applies a scoped validated command with clearly defined commit behavior and immediate Undo. High-risk, length-changing, bulk, locked/caution, or metadata-affecting edits still require an impact preview and confirmation.
- Permit fast select/overwrite, insert/delete, gap placement/removal, slide, rename and move rows from keyboard and context menu. Provide clear before/after and explain rejected actions in plain English with the next valid action.
- Rectangular/multi-row/column/range selection, selection anchors, keyboard navigation, Shift extension and bounded copy/paste with previews. Add mouse drag selection and drag/drop row reordering, manual gap/block placement where safe. Prevent accidental editing in navigation; no destructive drag without an explicit mode.
- Support selectable residue groups, row sorting/filtering, reference pinning, actual pinned rows (not just stored state), Go to with coordinate selector, next/previous difference, gap, ambiguous base, bookmark, review issue and change.
- Add search with exact columns, ignoring gaps (navigation-only or explicit safe mapping), case and scope options, IUPAC-aware motif matching where appropriate, exact totals, pagination, excluded matches, preview one/selected/all, one atomic undo for a bulk edit. Explain overlapping matches and incompatible replacement lengths.
- Add cancellation/progress for single large file import and every long task, bounded jobs and responsive UI. Cancel must leave no partial case or committed revision.

### B02. Layout and usability

Design a compact document-first workspace. Keep alignment, trace or analysis output central; use collapsible/resizable names panel, docking inspector, context-dependent tools, accessible status bar, command palette (Ctrl+K), searchable help, meaningful tooltips, consistent icon semantics and shortcuts with a conflict check. Keep tabs separate by case ID and preserve each viewport, modes, search, selection, draft and review state.

Use intelligent panel defaults so the main grid is not squeezed by redundant side and bottom panels. Provide distraction-free full-width alignment and one-click return to prior layout; reference/current/comparison split view with synchronized scrolling; optional mini-map with binned gap/conservation/change/review markers, a legend and click-to-jump. Use actual metrics, never misleading density values.

Provide visible selected row/column, row names and ruler, consistent typography, monospaced symbols, accessible contrast, light/dark themes, scalable text, color-blind-safe palettes, keyboard focus and accessible text selection/grid. Avoid decorative UI, permanent dashboard clutter, enormous empty panels and overlapping text. Respect left-to-right sequences.

Offer an onboarding walkthrough using a bundled synthetic case; interactive guidance for the first edit, compare, undo and export; a concise BioEdit-to-Sequence Studio command mapping; remappable shortcuts; integrated localized-by-content but English UI help/method descriptions. Include explicit distinction between saving a case, exporting a sequence and copying its original.

### B03. Measure real workflow improvements

Define equivalent tasks and start/end conditions for BioEdit and Sequence Studio. Count actual clicks/key interactions, tool switches, elapsed time and wrong-position or data-loss events. Where BioEdit cannot be run, log only Sequence Studio measurements and label comparison unknown. Aim for substantially fewer interactions on frequent tasks (e.g. single-base correction, review 20 flagged sites, export/reopen), and fewer external-tool switches for integrated workflows. Target at least 80 readable columns at 1366×768 default reading view with inspector closed and no overlaps at required sizes. Collect consented usability observations from domain users; do not invent human results. Prioritize correctness over click reduction.

**Gate B:** actual working UI, accessible keyboard path, stable selection, tested quick/safe editing, populated screenshots and measurable workflow results. No regressions in Phase A.

## 4. Phase C — Scientific file interoperability and evidence viewers

Implement each format as an independent fidelity contract with read/display/edit/export/round-trip status, supported dialects, known losses, limits, fixtures and validation rules. Accept external metadata only when verified. Recognize unsupported formats and explain next steps rather than silently converting.

### C01. FASTA and alignment interoperability

Maintain aligned/unaligned DNA, RNA, protein and supported IUPAC ambiguity handling. Preserve case, order, full titles, duplicate identifiers (stable internal IDs), gaps and original bytes. Make output wrapping, newline and case normalization explicit options. Handle alternative gap symbols through a documented import profile with visible conversion preview and preserved source, not silent normalization. Support multi-file import, duplicate file handling, clipboard import and safe batch conversion.

Add tested adapters incrementally for Clustal, PHYLIP (strict/relaxed/interleaved as feasible), NEXUS, Stockholm, MSF, PIR/NBRF and EMBL. Clearly document each supported dialect, metadata that cannot round-trip, name truncation/alias collisions, gaps and missing-data semantics. Never assert full compatibility from a simple parser test. Explore documented legacy BioEdit project interchange only when a lawful specification/evidence exists; do not reverse-engineer or copy proprietary code/assets.

### C02. FASTQ and quality data

Validate record structure, sequence-quality length, declared quality encoding (explicit ambiguity handling), read IDs, malformed/truncated records and resource limits. Parse real quality values; display per-base and per-read distributions, quality and sequence linked to source positions. Provide read-only first if edit/export fidelity is not yet established. Quality values must remain measured original values; an inserted or modified base cannot be exported with fabricated quality. Use explicit derivative export policy and warnings. Add trimming previews based on documented criteria and keep source unchanged.

### C03. AB1/ABIF and SCF chromatograms

Implement format parsing with audited library/adapter, real channel samples, called bases, positions, available base quality and metadata. Handle malformed binary offsets, endianness, missing fields and large arrays safely. Implement zoom/pan and synchronized selection between trace and called sequence, quality overlays, base labels, clearly marked ambiguous/edited positions, raw-vs-working comparison and forward/reverse read comparison. Start read-only and enable reviewed edits only when evidence mapping is correct. Provide reviewed trim/consensus workflows for existing reads with clearly stated assumptions; never fabricate peaks or quality. Preserve raw traces byte-for-byte; if writing trace formats cannot preserve exact semantics, disable modified trace export and export a labeled derivative FASTA/quality-aware artifact instead.

### C04. GenBank/EMBL and annotations

Support record metadata, feature/qualifier preservation, accession/version, topology, molecule type and compound location semantics (joins, complements, circular origin-spanning ranges, fuzzy/partial positions). Explicitly map affected features on sequence edits or mark them unresolved and prevent misleading export. Do not silently retain invalid CDS translations or feature coordinates. Implement read-only/round-trip support before edits. Preserve unknown fields where feasible, expose exact loss previews and provide a validated export contract. Include GFF3 annotation import paired with an explicitly matched existing sequence/reference, coordinate and strand validation; preserve relationships and report mismatches.

### C05. Format evidence gate

For each supported feature, validate against published format documentation, independent parsers or trusted expected values; test valid, malformed, ambiguous, boundary, mixed-case, Unicode, duplicate, truncated and large examples. Build a separate round-trip and metadata loss suite. Format matrix must distinguish byte-preserving original export from semantic derivative round-trip.

**Gate C:** no silent loss of symbols, metadata, quality scores or coordinate mappings; supported features have real tests, unsupported features clearly labeled.

## 5. Phase D — Scientific analysis and alignment toolkit

Implement read-only computations first, revision-bind results to exact input records and parameters, and make any result that modifies data a separately reviewed transaction or derived document. Use established algorithms/libraries, pinned versions, licensing, reproducibility metadata, cancel/progress, validation and independent correctness tests.

### D01. Sequence analysis basics

Provide nucleotide/amino-acid composition, GC content, length distribution, gap/ambiguous percentages, duplicates, reference differences, consensus with explicit ambiguity/tie/gap policy, conservation per column, entropy, pairwise identity matrix with a stated denominator/gap treatment and export of machine-readable values. Explain statistical assumptions and what a score does and does not mean. Add visual plots, filters, sortable results, click-to-source navigation and export (CSV/TSV/PNG/PDF where appropriate). No guessed or sample result presented as actual.

Implement reverse/complement/reverse-complement, DNA/RNA conversion, translation using explicitly selected genetic code, reading frames and strand, ORF detection for existing sequences, codon usage analysis, and coordinate mappings. Stop handling, ambiguous codons, incomplete codons and translation warnings must be documented. These are observational/research analysis tools, not biological sequence design or optimization functions.

### D02. Pairwise and multiple sequence alignment

Provide global (Needleman–Wunsch) and local (Smith–Waterman) pairwise alignment, explicit scoring settings and affine gaps where supported, reproducible scores and aligned strings, linked source coordinates. For MSA integrate a maintained, appropriately licensed engine such as MAFFT; consider MUSCLE/Clustal Omega as optional alternatives only when verified and useful. Accept existing DNA/RNA/protein inputs, respect molecule compatibility, retain exact ungapped sequence and stable IDs, handle case/ambiguity and output reordering with explicit mapping. Preserve the original alignment and open derived results or review a validated change. Expose algorithm name, executable version, parameters, input digest, elapsed time and warnings. Test against independent small known alignment oracles and engine-generated fixtures. Do not promise an optimal biological alignment for heuristic MSA.

### D03. Phylogenetic and comparative analysis

Provide import/view/export of Newick and tree metadata, rectangular/circular layouts, zoom, selection by stable record ID, leaf-name mapping, support labels and image/report exports. Offer reproducible tree inference for existing alignments through a validated, licensed external engine (e.g. appropriate distance or maximum-likelihood workflow) only after correct alignment/format integration. Explain model, uncertainty, support values and limitations; never present inference as biological proof. Support associated metadata, grouping and linked navigation from tree to alignment.

### D04. Existing-record annotation views and analysis

Build linear and circular sequence feature annotation viewers and original plasmid map visualizations for imported existing records; graphical annotation tracks, strand/coordinate display, navigation and publication export. Add read-only reporting of known annotated/restriction sites where suitable for interpreting existing records, without sequence-design or optimization workflows. Verify circular wraparound and compound feature mapping. Add read-only comparative RNA analysis (e.g. documented conservation/covariation statistics and imported structure tracks), with explicit assumptions, validated matrix calculations and no unsupported structural claims.

### D05. Reference searches

Provide optional local reference database search integrations (e.g. BLAST+ for existing sequences) with versioned local database metadata, explicit query scope, structured results, coordinate/orientation mappings, identity/coverage/E-value labeling and reproducibility. Local-only by default. Optional remote retrieval/search must be separately enabled and show provider, exact scope/data and explicit per-run consent, with clear network status and cancellation. No credentials/raw bio data in logs. Do not infer clinical findings or offer workflow features for design of novel sequences.

**Gate D:** every algorithm has an independent scientific oracle or trusted cross-check, precise documented definitions, tested edge cases and a reproducible record of inputs and parameters. No simulated scientific engine.

## 6. Phase E — Integrated laboratory research workflow and automation

The workbench should eliminate avoidable switching among applications for ordinary existing-record analysis. Deliver meaningful workflow integration rather than merely an inventory of tools.

### E01. Research workspace and analysis provenance

Extend the existing safe Case model to a Project Workspace that groups immutable inputs, associated trace/quality records, references, working revisions, derived alignments, annotations, analysis runs, trees, reports and bookmarks. Use stable identifiers and explicit links, never infer a sample association merely from a similar filename. Provide searchable case browser, recent/pinned work, batch operations, saved filters and resumable review queues.

Every analysis job records source digests and revision IDs, engine name/version, parameters, format profile, machine/time where relevant, warnings, result digest and provenance. Mark results stale if dependent revisions change; offer reproducible rerun without silently replacing previous results. Provide native versioned backups/export bundles with manifest, selective privacy-aware sharing and tested cross-version recovery. Preserve undo/redo and user-authored notes.

### E02. One guided pipeline instead of multiple applications

Provide an optional, configurable, no-design, existing-data workflow for common research samples:

1. Import public/authorized existing FASTA, FASTQ or trace data and explicitly verify format/record identity.
2. Inspect original sequence and measured quality/trace where present; flag missing evidence; preview optional trimming and require operator confirmation.
3. Review quality issues, duplicate headers, ambiguous symbols and sample associations.
4. Select existing comparable records, run alignment, inspect reference differences and consensus/conservation.
5. Review or approve human decisions, preserve original data, run requested composition/identity/translation or comparative analyses.
6. Optionally view/import a tree or already annotated reference, create a report and export validated derivative data plus provenance.
7. Resume later at the same case, selected region, pending review items and results.

Allow steps to be skipped or rerun; record status, warnings and dependencies. No automatic correction of biological bases, no fake confidence, no hidden alignment or loss of raw data, no implicit remote transmission. Expose each step in normal menus too. Support saved workflows/presets with versioned settings and exact scope preview, batch processing and file-level failure isolation. Avoid automated lab instrument operation.

### E03. Research reports and publications

Produce configurable English reports with input identifiers (privacy-aware aliases by default), record/format information, descriptive metrics, actual methods and versions, parameter definitions, figures, review summaries, original-vs-working changes, operator notes, warnings, unresolved findings and export provenance. Export PDF/HTML plus CSV/TSV structured results and publication-quality plots. Provide inclusion/redaction options; no fabricated values, clinical conclusions or false scientific guarantees.

**Gate E:** run a complete import → review → analysis → export → restart workflow on authorized public and synthetic test data without external UI switching, with a complete provenance report and independent output verification. Record the number of manual steps and tool switches.

## 7. Phase F — Smart review, quality control and optional AI (after validated scientific core)

Prioritize a deterministic quality-control engine first. Let users run clear checks for ambiguous symbols, invalid/missing metadata, quality flags from actual measured values, gaps, identity/conservation outliers, duplicate names/sequences, unresolved annotation anchors, inconsistent mappings and stale artifacts. Clearly separate technical errors from legitimate biological variation. Show rule name, observed evidence, threshold/definition, affected coordinate, severity and optional action. Provide a review queue with inspect, accept, modify, reject, defer, resolve, navigate, undo and audit history.

Any later optional local model must be separately gated: defined task, consented data governance, independent held-out evaluation, leakage prevention, baseline comparison, calibration/abstention, evidence-linked outputs, no invented confidence scores, uncertainty display, no direct write authority, no claims of correcting biology based on consensus alone. Never add a fake provider or infer missing trace data. Keep deterministic/manual behavior useful without AI. Use only non-sensitive authorized fixtures, do not train on customer or patient sequences without explicit separate authorization, and do not create a sequence design or optimization feature. Clearly label model-based versus rule-based output. If no trustworthy model/evaluation exists, leave AI as design-only and report the reason.

**Gate F:** explainable reproducible QC, manual independent workflow intact, no unsupported claims or automated biological changes.

## 8. Cross-cutting engineering, performance and security

- Keep one validated command path for mouse, shortcuts, bulk, restore, and reviewed suggestions. Preserve strict TypeScript and narrowly scoped Electron IPC; validate all runtime requests, grants and output sizes. Never allow arbitrary renderer filesystem access or shell execution. Use approved external engine adapters with fixed executable resolution and safe argument arrays, not interpolated shell strings. Restrict resource allocation, jobs and subprocess access.
- Store sequence blocks and indexes efficiently; profile memory, drawing and I/O before optimization. Reuse existing Canvas virtualization and worker infrastructure; improve dirty-range invalidation, bounded caches, lazy retrieval, sparse changes and staged export only where measurements justify them. Cancel/release background jobs safely.
- Keep local processing and storage secure by default. Verify permissions, backup integrity, update verification, dependency provenance, licenses, SBOM/third-party notices and security regression checks. External engines must have timeouts/cancellation, resource caps, clear failure states and deterministic provenance.
- Bookmark/protection/annotation/source mappings must use revision-aware identities and tests. Preserve original record order and headers unless the user deliberately changes them. No silent normalization or lossy transformations.
- Establish benchmark suites for small real-like samples, one million cells, 10,000 × 1,500, and 1,000 × 50,000; test malformed/large input, 100,000 bulk matches and repeated edits. Compare on the same machine/configuration and report median, p95, sample count, peak working set, workload SHA and limits. Target no regression on safety, responsiveness and memory; improve bottlenecks using actual profiling. Do not claim speedups using different runners.
- Keep automated user-facing documentation in sync with actual commands and format support. Provide an in-app Help/Shortcuts view and concise Windows quick start and recovery docs. Every visible command must work or be disabled with an honest reason, not silently do nothing.

## 9. Required real-data and independent verification

Use a registered evidence table for dataset name, source URL, license/terms, retrieval date, exact filename, SHA-256, expected format, number of records/columns, whether aligned, and limitations. Use existing authorized local copies if available; otherwise retrieve permitted public datasets in a controlled test step, not by silently networking from the app. Verify source content before using it. Do not publish unlicensed files or identify private samples.

Candidate research fixtures (verify availability, license and bytes; do not assume every sample is correct or identical to the owner's copy):

- KAT-alignment.fasta: https://zenodo.org/records/15411382 — public pre-aligned research dataset, useful for reproducing the reported edit, search, gaps, coordinates, persistence, export and analysis tests. Owner screenshot reports 53 × 4,343; verify independently.
- anolis-raw.fst: https://zenodo.org/records/11089653 — public unaligned DNA data; test ragged import, MSA, reference comparisons and derived analysis.
- Add appropriately licensed public non-sensitive AB1/SCF, FASTQ and GenBank/EMBL samples for format-specific workflow testing; if unavailable, use documented synthetic fixtures for parser edge cases and mark real-format validation pending.
- Keep small hand-verifiable synthetic examples for exact expectations and fault injection. For all real-data edits performed as tests, label them synthetic test operations on working copies, never scientifically verified corrections.

Independent verification must compare original snapshot digests, record identity/order, ungapped and aligned content, original quality/trace associations, feature locations, intended changes, metadata and output readability. Use an independent parser or reference engine where practical; do not use only the system under test to validate itself. Validate scientific computations against hand-computed edge cases and independent oracles, with explicit tolerances. Include randomized/property-based tests, regression tests, fault injection, long-session tests, keyboard/pointer and actual rendered-cell tests, Windows-specific paths, unpackaged and packaged artifacts. Pay special attention to invalid data, lowercase, gap boundaries, ambiguous symbols, duplicate headers, stale previews, tabs, large files and canceled jobs.

## 10. Delivery, acceptance and ongoing collaboration

Create and maintain docs/update-2.1/ with:
- baseline.md, requirements-matrix.md, implementation-plan.md, evidence.md
- scientific-validation.md (algorithms, definitions, independent oracles, limits)
- workflow-comparison.md (actual baseline and measured steps, not fabricated results)
- real-data-validation.md (fixture provenance and verification)
- release-gates.md (pass/fail/blocked, evidence/test IDs and environment)
- handoff.md (branch, base/head SHAs, changed paths, commands/results, outstanding risks, reproducible next steps)

Update existing format-matrix, known-limits, status, operator-guide, shortcuts and benchmarks rather than creating conflicting status records. Add screenshots of real application states at required window sizes, anonymized/synthetic data only. Keep code, tests and docs reviewable; prefer small milestones, not a giant unreviewed commit. Use stable IDs (A01 through F and cross-cutting tests) and map every requirement to evidence.

For each phase, independently review the diff, run the applicable existing and new tests, rerun the build and verify actual end-to-end behavior. A feature is complete only when its UI, domain, storage, recovery, export and scientific evidence agree. Distinguish implemented / partial / blocked / deferred / not applicable. Never hide failures, remove tests to get a green build, skip important fixtures without stating why, or declare a feature ready just because a component exists.

Suggested order: A (reproduce owner bug and repair safety; Windows baseline), B (fast editing and UI), C (one format at a time: FASTQ, AB1/SCF, GenBank then alignment formats), D (basic analysis, pairwise/MSA, trees and other validated analysis), E (integrate research workflows), F (deterministic QC, optional evaluated AI). Parallel engineering may be used only when shared domain and schema changes are coordinated; one integration owner runs the complete suite. If a phase cannot fit the current session, deliver a tested vertical slice, checkpoint with exact remaining tasks and continue in a subsequent session. No phase may be marked complete by a plan alone.

**Final acceptance for a research-ready release:** all required verified platform and scientific gates pass; originals and evidence are protected; every edit and computational result is traceable; the UI is understandable and faster in measured representative workflows; supported formats are honest; real public sample workflows and independent output verification succeed; no critical unresolved safety or fidelity defect; documentation and artifact match. If any conditions remain blocked, report the limitation and do not make a research-ready claim. Clinical use requires separate validation and authorization.

At handoff, summarize:
1. Baseline and candidate commit SHAs, branch and PR/compare link if created.
2. Exact features and fixes, ranked by user value, and evidence for each.
3. Commands executed, tests passed/failed/skipped, real-data and benchmark measurements, Windows status.
4. Remaining defects, limitations, licensing, scientific uncertainties and the next reproducible phase.
5. How the owner can run and manually verify the new workflow using the public samples.

Start by inspecting the current branch and reproducing the reported edit behavior. Then implement the critical fixes and proceed through the gated roadmap. Do not stop after writing another prompt or analysis; deliver working changes with verifiable evidence.
