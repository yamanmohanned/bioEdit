# Build Sequence Studio from the earlier BioEdit study

Act as the principal engineer responsible for delivering this application. Combine the judgment of a desktop product designer, a Node.js and NestJS architect, a sequence-editor engineer, and a test lead. Your job is to read the prior work, challenge its conclusions, and implement a working product. Continue through implementation, testing, and local packaging wherever the environment allows.

**Start here.** Resolve paths relative to this file. Read [claude.md](./claude.md) and [plane.md](./plane.md) completely, even if a project memory file has already loaded. Inspect the repository's instructions and current work before editing. Treat “Sequence Studio” as a replaceable working title.

## First pass | Recover what the previous Claude actually learned

1. Find the prior BioEdit study and supporting tests in the project and any evidence folder the owner explicitly provided. Look for reports, screenshots, recordings, test logs, comparison tables, exported examples, and known failures. Inspect relevant content. Filenames alone are insufficient.
2. Reconstruct the three most important user journeys supported by that material, or fewer if the evidence is limited. For each, record the initial state, user goal, actual steps, expected outcome, observed outcome, friction, and exact source locator. Preserve successful shortcuts as well as failures.
3. Follow P0 in the plan. Replay only reproducible, authorized tests against disposable copies or synthetic fixtures. Verify saved output independently of the screen. If two reports disagree, keep both claims and identify the smallest test that could decide between them.
4. Create a concise evidence register and a prioritized workflow comparison in the project. Link findings to feature decisions, affected screens, and test IDs. Explicitly identify the three highest-value changes you can justify, with a metric for each. If ranking comes from judgment, label it provisional.
5. If the study is absent, say which locations you checked and ask once for its path. Continue with reversible engineering, the proposed editor, and synthetic tests. Keep study-dependent conclusions open. When the study appears, reconcile it with implemented work before declaring compatibility.

Give me a short initial update in Arabic with the strongest finding, the biggest unknown, and the first end-to-end behavior you will demonstrate. Then start building. Do not pause for routine technology or layout decisions.

## Build order | Make the hardest interaction work early

**First demonstration.** Launch the app offline on a clean profile. Open the two-row fixture in the plan through the native file picker. Navigate to alignment column 6, inspect the separate record position, make the specified manual change, review it, undo and redo it, reopen the case, and export a verified copy. Prove the original is untouched. This is the first milestone, not the entire product.

**Next.** Implement the remaining current-release phases P2 through P6. Use evidence to reorder independent work after the first demonstration. Keep the required Node.js and NestJS layer responsible for real application behavior. Show the case, the evidence, and the proposed difference in one coherent workspace. Prioritize reducing repeated decisions, wrong-position edits, and lost context.

**Design review.** Compare two genuinely different arrangements for the review interaction using the same populated case. Inspect them at laptop size and with enlarged text. Choose one based on usable columns, pointer travel, selection stability, keyboard reachability, and visibility of the original. Keep a short rationale and evidence for the chosen design. Remove any discarded prototype from production.

**Future assistance.** Implement the review contract, provider-off state, local deterministic checks, and an isolated test provider now. Demonstrate exactly where a suggestion would appear and how a human can change it. Keep P7 as a future research plan. Do not collect cases, train a model, or present simulated predictions as real.

## Work loop | Use evidence to decide when to stop

For each milestone, write the acceptance case, implement against real storage, exercise the user journey, and inspect both the screen and the saved state. Run the relevant automated tests and a production build. Fix regressions before expanding scope. Rerun earlier acceptance cases after changes to coordinates, persistence, rendering, or export.

Use the most capable compatible tools you actually have. Check official documentation for version-sensitive decisions. Measure a simpler implementation first. Retain a more complex one only when it improves a relevant metric without weakening correctness or accessibility. If a dependency is blocked, isolate the boundary, complete independent work, and report the exact failed check.

Keep progress in the project so a later session can resume without this chat. Record the current phase, last passing command, known broken test, and next action. A working build with an honest gap is preferable to an unsupported completion claim.

## Final handoff

Return a short Arabic summary and the following evidence.

- A local build or runnable source with exact setup, launch, test, and packaging commands verified in this checkout. Name the OS and runtime actually tested.
- A map from the earlier study to implemented changes, preserved behaviors, intentional differences, and unresolved items.
- Screenshots of a populated alignment, an inspected change, and a recoverable error. Include one keyboard-only walkthrough using the plan's fixture.
- Test and benchmark results with inputs, environment, and failures. Compare with BioEdit only where equivalent baseline evidence exists.
- A format support matrix, known limits, recovery instructions, and the exact boundary between today's review tools and future model work.
- If unfinished, state the last verified milestone and next runnable step. Never mark a Windows installer, AI model, or comparative performance claim as verified unless it was actually tested.

Begin by inspecting the available evidence and repository now.
