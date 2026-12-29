# Keyboard shortcuts

Source of truth: `BINDABLE` in `apps/editor/src/keymap.ts` and the "fixed" list in the Keyboard panel
(`HelpPanel`, press **Ctrl+K**, type "Keyboard shortcuts"). The test `apps/editor/test/keymap.test.ts` checks that
the table below has no duplicate binding and that the refusal rules hold. The keyboard-only walkthrough
(`docs/walkthrough.md`) drives the program with these keys and no pointer.

## Commands (each can be rebound in the Keyboard panel)

| Key | Command |
| --- | --- |
| Ctrl+O | Open a file |
| Ctrl+G | Go to a position: a column, a sequence position, or a record (row number or part of its name); `100-250` selects a range, `+50` / `-50` move from the selected cell |
| Ctrl+Alt+T | Show or hide the feature track above the grid (the features of the selected record; a click selects a feature's columns, a double-click edits it; also in the View menu and the Annotated features panel) |
| Ctrl+Alt+N | Add a feature at the selection: opens the feature form with the key, the location of the selected columns and the qualifiers; shows what saving does first and writes one revision that Undo takes back (also *More → Add a feature at the selection…* and the Annotated features panel) |
| Ctrl+Alt+I | Edit the feature at the selection: opens the form for the one feature that covers the selected place; says so when there is none or more than one (then choose in the panel or click it in the track). Inside the form Ctrl+Enter saves |
| Ctrl+Alt+S | Sort rows: by name (s2 before s10), order in the file, length, share of gaps, ambiguity codes, or identity to a reference record; shows what it will do first and writes one revision that Undo takes back |
| Ctrl+Alt+P | Pin or unpin the selected row above the grid (at most six); the View menu also pins the reference row |
| Ctrl+Alt+J | Filter rows: show only the records whose name, length, share of gaps, ambiguity codes or identity to a reference meet every condition; shows how many would remain first; writes no revision |
| Ctrl+Alt+K | Hide the selected rows (at least one record always stays shown) |
| Ctrl+Alt+O | Show only the selected rows |
| Ctrl+Alt+U | Show all rows |
| Ctrl+Alt+Q | Residue groups: tint the residues by purine or pyrimidine, strong or weak pairing, amino or keto (DNA, RNA) or by side-chain chemistry, hydropathy or charge (protein); shows counts for the selected row and the whole case; a view, writes no revision |
| Ctrl+F9 / Ctrl+Shift+F9 | Next / previous stretch of the highlighted residue groups in this row (selects it) |
| Ctrl+F | Find |
| Ctrl+Alt+H | Find and replace |
| Ctrl+Alt+F | Find a motif with IUPAC codes (opens Find with the motif option) |
| F3 / Shift+F3 | Next / previous match |
| Ctrl+H | Show history |
| Ctrl+Alt+M | Show or hide deletion marks |
| Alt+Down / Alt+Up | Next / previous deletion mark |
| Ctrl+Alt+L | Lock the selected range |
| Alt+Shift+Up / Alt+Shift+Down | Move the selected record up / down one row |
| Alt+Shift+Left / Alt+Shift+Right | Slide the selected symbols one column left / right through gap space (never over a symbol) |
| Ctrl+B | Bookmarks |
| F8 / Shift+F8 | Next / previous place to review |
| F6 / Shift+F6 | Next / previous run of gaps along the selected row (selects the run) |
| F9 / Shift+F9 | Next / previous run of ambiguity codes (N, R, Y … or B, Z, J, X) along the selected row |
| Ctrl+Z / Ctrl+Y (also Ctrl+Shift+Z) | Undo / redo |
| Ctrl+E | Export aligned FASTA… |
| Alt+Left | Back to the previous location |
| Ctrl+K | Command search (every command by name) |
| Ctrl+W | Close the tab |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / out / to 100% |

## Commands reached through Ctrl+K only (no default key)

Review places in this case… · Delete the feature at the selection · Export MSF alignment… · Export MSF alignment using the first word of each name… · Export Stockholm alignment… · Export Stockholm alignment using the first word of each name… · Export GenBank flat file with features… · Export EMBL flat file with features… · Export GFF3 file with features and sequences… · Export GFF3 annotation only (features, no sequences)… · Export a copy of the original… · Export a change report (no symbols, no record names)… ·
Export a change report including symbols and record names… · List changes against the original · Plain text view ·
Switch case · Pin / unpin this case · Pin / unpin this tab · Rename this case… · Move the selected record to another row… ·
Find all gaps · Remove all-gap columns… · Make an unaligned copy without gaps… · Insert gaps at the selection (every selected row)… · Close the gaps under the selection… ·
Mark the selected range as caution · Show or hide the review pane · Locate the original file… (offered when the stored snapshot is missing) ·
**Save a backup of this case…** · **Restore a case from a backup…** · Keyboard shortcuts.

## Keys inside the grid (fixed so typing a symbol is never taken over)

| Key | Action |
| --- | --- |
| Arrow keys | Move the selected cell |
| Shift + Arrow | Extend the selection along the row |
| Home / End | Start / end of the row |
| Ctrl+Home / Ctrl+End | First / last cell |
| Enter, F2 or a letter | Start replacing the selected symbol |
| Enter (in the editor) | Review the change, then confirm it |
| Esc | Cancel the draft and return to the grid |
| Space (Quick edit) | Put one gap before the selected symbol: written at once when gap space follows in the row, otherwise shown first because it adds a column to every row |
| Space (rows selected) | Put gaps into every selected row before the block (as many as the block is wide, changeable in the form); shown first, then Enter writes it. Each row uses its own gaps to the right, or choose *Widen the alignment* |
| Ctrl+V / Ctrl+Shift+V | Paste rows of symbols at the selected cell, shown first and written with Enter; Ctrl+V replaces the symbols under the block, Ctrl+Shift+V inserts the rows as a block into consecutive records (needs gap space in every row or adds columns, as chosen in the form) |
| Delete / Backspace (rows selected) | Delete the symbols under the block in every selected row; shown first, then Enter writes it as one revision. The form chooses what happens to the alignment: leave gaps where the symbols were (the default, nothing moves), close up the selected rows (the rest of each row moves left and gaps are added at its right end), or remove the columns (only when every other row holds only gaps there). In an unaligned case each row loses the symbols it has there |
| A letter (rows selected) | Fill every cell of the block with that symbol, for example N to mask a stretch; shown first, then Enter writes it. Gaps stay gaps unless the form says to fill them too (those sequences get longer). The symbol is used as typed, so lower case is not kept unless a lower-case symbol is typed. A hyphen turns the symbols into gaps (the same as Delete with *leave gaps*). Enter or F2 alone opens the same form with no symbol yet |
| Delete / Backspace (Quick edit) | Show the effect of deleting the selected symbols; Enter applies, Esc drops |
| Tab / Shift+Tab | Move between controls; the keyboard is never trapped |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+Shift+PageUp / PageDown | Move the focused tab left / right |

Rebinding rules (enforced and tested): a binding needs Ctrl or Alt, or is a function key; Esc, Tab and Enter keep their
fixed jobs; Ctrl+C/V/X/A stay with text fields; a key already in use is refused with the name of its owner and nothing is
reassigned.
