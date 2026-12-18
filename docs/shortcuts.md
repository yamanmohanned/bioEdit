# Keyboard shortcuts

Source of truth: `BINDABLE` in `apps/editor/src/keymap.ts` and the "fixed" list in the Keyboard panel
(`HelpPanel`, press **Ctrl+K**, type "Keyboard shortcuts"). The test `apps/editor/test/keymap.test.ts` checks that
the table below has no duplicate binding and that the refusal rules hold. The keyboard-only walkthrough
(`docs/walkthrough.md`) drives the program with these keys and no pointer.

## Commands (each can be rebound in the Keyboard panel)

| Key | Command |
| --- | --- |
| Ctrl+O | Open a file |
| Ctrl+G | Go to a position |
| Ctrl+F | Search |
| Ctrl+H | Show history |
| Ctrl+B | Bookmarks |
| F8 / Shift+F8 | Next / previous place to review |
| Ctrl+Z / Ctrl+Y (also Ctrl+Shift+Z) | Undo / redo |
| Ctrl+E | Export aligned FASTA… |
| Alt+Left | Back to the previous location |
| Ctrl+K | Command search (every command by name) |
| Ctrl+W | Close the tab |
| Ctrl+= / Ctrl+- / Ctrl+0 | Zoom in / out / to 100% |

## Commands reached through Ctrl+K only (no default key)

Review places in this case… · Export a copy of the original… · Export a change report (no symbols, no record names)… ·
Export a change report including symbols and record names… · List changes against the original · Plain text view ·
Switch case · Pin / unpin this case · Locate the original file… (offered when the stored snapshot is missing) ·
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
| Tab / Shift+Tab | Move between controls; the keyboard is never trapped |
| Ctrl+Tab | Next tab |

Rebinding rules (enforced and tested): a binding needs Ctrl or Alt, or is a function key; Esc, Tab and Enter keep their
fixed jobs; Ctrl+C/V/X/A stay with text fields; a key already in use is refused with the name of its owner and nothing is
reassigned.
