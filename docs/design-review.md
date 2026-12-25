# Design review: where the review controls live (P2)

> **Update from the takeover (see `handoff.md`).** The decision below, review controls in a strip under the grid, still stands, and
> the strip is now the contextual **review pane**: collapsible and resizable, one scrolling area with the decision buttons fixed at
> its foot, and shrinkable so the sequence always keeps room. Around it the shell was rebuilt: a single row of document tabs, a
> toolbar in groups (Open + Export, Undo + Redo + History, Find + Replace, Gap tools, Compare + Review, then Zoom + View) whose
> lower-priority groups move into a More menu by measured width, a status bar that reserves space for case, row, column, position,
> match count, zoom and save state, routine notices in the status bar and errors in an in-flow banner. The numbers in the table
> below are from the earlier layout and are kept as the record of why the strip was chosen; the current layout is checked by
> `e2e/layout.e2e.ts` (four window sizes × four text sizes, rectangles and hit tests) and `e2e/screenshots.e2e.ts` (nine set-ups,
> three populated scenes, pictures in `docs/screenshots/ui-*`). At least 80 complete columns fit at 1366 × 768 and 100% with the
> pane collapsed (asserted). Known cost: at 200% text on 768 px only two rows fit with the pane open.

**Decision: the inspector is a strip below the grid.** The 320 px side inspector was measured, lost on the criteria that
the brief names, and has been removed from production code.

## What was compared

| | Side inspector | Strip below the grid |
|---|---|---|
| Size | 320 px wide, full height of the work area (20 rem, so it grows with text size) | full width, `min(11.5 rem, 38 vh)` high |
| Contents | Selection, Edit, Change here, To review, stacked | Selection, Edit (controls left, preview right), Change here, To review (text left, decision buttons right), side by side |

Both were built from the same components and shown the same populated synthetic case
(`fixtures/synthetic-24x600.fasta`: 24 records × 600 columns, a long name, an Arabic name, a mixed Arabic/English name,
a duplicated name, ambiguous symbols, staggered leading gaps). The same scripted interaction ran in both: click a symbol
cell, press Enter, type a different symbol, Enter (preview), tab to Confirm, commit, then run the fixture provider and
visit its suggestion with F8.

Window: 1366 × 768 CSS px, device pixel ratio 1 (the page reported `innerWidth/innerHeight` and they are stored with the
numbers). Text size 100 % and 200 %. Inspector open unless the row says "closed".

Raw numbers: `docs/design-review/comparison-raw.json`. Screenshots: `docs/design-review/{side,bottom}-{100,200}[-preview].png`.
The harness and both layouts last exist together in commit `4410357` (`e2e/design-review.e2e.ts`); they can be
reproduced from that commit.

## Measurements

| Measure (higher or lower is better as noted) | Side 100 % | Strip 100 % | Side 200 % | Strip 200 % |
|---|---:|---:|---:|---:|
| Fully visible columns, inspector open (more) | 63 | **85** | 22 | **50** |
| Fully visible columns, inspector closed | 86 | 86 | 50 | 50 |
| Fully visible rows, inspector open (more) | **25** | 18 | **10** | 4 |
| Pointer travel, selected cell → Confirm (px, less) | **537** | 551 | 466 | **403** |
| Pointer travel, selected cell → Accept (px, less) | 697 | **617** | 1138 | **365** |
| Selected cell moves when the draft and preview open (px) | 0 | 0 | 0 | 0 |
| Tab presses from the grid to Confirm (fewer) | 8 | 8 | 8 | 8 |
| "Differs from the original" visible without scrolling | yes | yes | **no** | yes |
| Accept visible without scrolling | yes | yes | **no** | yes |
| Change preview visible without scrolling | yes | yes | no | no |

Reading against the five criteria in the brief:

* **Usable columns.** The strip wins at both text sizes (85 vs 63, 50 vs 22). With the inspector closed the two are
  identical, and both meet the target of at least 80 columns at 1366 × 768 (86).
* **Pointer travel.** Mixed at 100 % (Confirm: side by 14 px; Accept: strip by 80 px), clear strip win at 200 %.
* **Selection stability.** Tie. Neither arrangement moved the selected cell (0 px) or covered it.
* **Keyboard reach.** Tie, 8 Tab presses to Confirm in both. The keyboard-only path does not use Tab: Enter previews,
  Enter confirms, Esc cancels, focus returns to the grid (A01 and R01–R06 e2e cover it).
* **Visibility of the original.** The strip wins at 200 %: the side inspector pushed the original below the fold.

The strip costs rows: 18 against 25 at 100 %, 4 against 10 at 200 %. Cell area visible while reviewing is about equal at
100 % (85 × 18 = 1530 against 63 × 25 = 1575), so the choice is about shape: reading along a sequence needs width, and
width is what the strip keeps. When rows matter more, the inspector can be hidden (View → Show the inspector).

## What the comparison exposed (and was fixed)

The first measurement was not usable and the strip's first version lost. Fixing what it showed is part of the result.

1. **The first strip clipped the review card.** Accept and the change preview were below the fold of a 184 px strip. The
   strip now lays out Edit as controls | preview and To review as text | decision buttons. After that, preview, original
   and Accept are visible at 100 %.
2. **`rem` units did not follow the text-size setting.** Only the body font scaled, so secondary text, panel widths and
   the ruler stayed at 100 % while the grid grew. Root font size now follows the setting; the canvas ruler (height, ticks,
   labels) scales with it too.
3. **The View menu left the window at 200 %.** It now has a maximum height and scrolls; a test keeps it on screen.
4. **The top strip clipped its buttons at 200 %.** The strip may wrap onto a second line; a test checks that no button
   crosses the window edge.
5. **A refused edit could be off screen.** The error card now scrolls itself into view.
6. **Network attempt found while measuring.** Chromium downloaded a spell-check dictionary the first time a text field
   took focus. Spell checking is off (it would also underline every sequence). `e2e/network.e2e.ts` reads the whole
   process's net log and fails on any non-file/data/blob URL; it fails on the old behaviour and passes now.

## Limits of this review

* One synthetic case, one scripted interaction, one machine (Linux container, virtual display, software rendering).
  Pointer travel is distance in pixels between the selected cell's centre and the button's centre, not measured human
  time. This is evidence for the choice, not a usability study with people.
* The strip at 200 % text leaves 4 rows and does not fit the change preview without scrolling inside the strip (Accept,
  the original and the decision buttons do fit). That is an accepted cost; the inspector can be hidden or the text size
  lowered. It is listed in the known limits of the handoff.
* Fractional display scaling (125 %) is covered separately in V05; these numbers are at devicePixelRatio 1.

## What stays covered

`e2e/layout.e2e.ts` keeps the chosen arrangement honest at 1366 × 768: at least 80 columns with the inspector closed;
preview, original and decision buttons inside the strip at 100 %; original inside the strip at 200 %; the View menu on
screen; no clipped top-strip button.
