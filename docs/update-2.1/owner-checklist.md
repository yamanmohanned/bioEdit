# Owner checklist: Windows evidence (Milestone 3, section A items A1 to A3)

**Status: every row below is open. Nothing in this file is evidence until a person has filled it in on real hardware.** The hosted
Windows runner (`windows-validation.md`) never replaces these rows: it has one monitor at one scaling, no UNC share, no FAT drive, no
antivirus and no person at the keyboard. A red row is a finding to write down, not something to repeat until it is green.

## Before you start (once)

1. Take the build to test: GitHub, *Actions → Windows portable build*, the latest green run on the integration branch, artifact
   `sequence-studio-windows-portable-UNSIGNED` (the `.zip`, its `.sha256`, and the `-Setup.exe`).
2. Check the zip against the `.sha256` file (PowerShell: `Get-FileHash <zip> -Algorithm SHA256`). Write the run URL and the hash in the
   table header below.
3. Unzip into a folder you can find again and start `SequenceStudio.exe`. Open *About* and copy the program version into the header.
4. For W11, W17 (BLAST+) and W18 (IQ-TREE) install those programs yourself from their own sites; Sequence Studio neither ships nor
   downloads them.

| Header | Fill in |
| --- | --- |
| Run URL and commit | |
| Zip SHA-256 matches the `.sha256` file | |
| Program version (About) | |
| Windows edition and build (`winver`) | |
| Monitors and scaling (for example 1920x1080 at 100 % plus 2560x1440 at 150 %) | |
| Who ran it, date | |

## A1. The cases W1 to W19

The steps and the expected result of each case are in `windows-validation.md` §2 (one place, so they cannot drift apart). Fill in the
last three columns. **Result** is one of `PASS`, `FAIL`, `NOT RUN` (with the reason). For a `FAIL`, write what §3 of that file asks for:
Windows build, scaling and monitor layout, program version, exact steps, a screenshot at the real scaling, the log file if there is one.

| # | What it covers (short) | Result | Date | Notes or issue link |
| --- | --- | --- | --- | --- |
| W1 | Display scaling 100/125/150/200 % and dragging between monitors | | | |
| W2 | Resize, maximize and restore with Find and Inspector open | | | |
| W3 | Quick edit keys, Ctrl+G | | | |
| W4 | UNC path, path over 260 characters, Arabic letters and spaces, reserved names | | | |
| W5 | Export to read-only folder, locked file, FAT/exFAT drive, network share | | | |
| W6 | Kill the process during an alignment and during an edit, reopen | | | |
| W7 | Restore a backup | | | |
| W8 | Installer: install, Start menu, upgrade over, uninstall | | | |
| W9 | SmartScreen warning on the unsigned installer (expected) | | | |
| W10 | Split view | | | |
| W11 | BLAST+: search, database, paths with spaces and non-English letters | | | |
| W12 | Trees: NJ with Kimura and bootstrap, Newick opened elsewhere | | | |
| W13 | FASTQ editing and saving as a new file | | | |
| W14 | FASTQ reads as a case | | | |
| W15 | Compressed and paired FASTQ, removing reads | | | |
| W16 | Trim and filter by quality | | | |
| W17 | BLAST+ follow-ups after edits | | | |
| W18 | IQ-TREE trees, rooting, comparison, SVG and PNG | | | |
| W19 | Traces as cases, Stockholm files | | | |

Two cases now have more to look at because of what the runner measured (`blast-design.md`, "Folder names on Windows"):

* **W11**: use a database whose folder has a space in its name (for example `C:\Users\<you>\Documents\my blast dbs`) and, if your
  Windows user name has letters that are not plain ASCII, also one under your own profile. The program is expected to search the first
  and to refuse the second with a message that names the cause. If BLAST+ and the program disagree with this, write down the exact
  message.
* **W4**: the same folder with Arabic letters; the packaged build in an Arabic-named checkout is already checked on the runner, a real
  Arabic-named user profile is not.

## A2. Code signing: a decision that is yours

Nothing is signed. The repository holds no certificate and no key, the CI has none, and no script signs anything. What exists today:
the installer and the portable folder are **unsigned**; Windows SmartScreen shows a warning for the unsigned installer (W9, expected).

| Question | Your decision |
| --- | --- |
| Sign the installer and `SequenceStudio.exe` for a release? (yes / no / later) | |
| If yes: which certificate or signing service, held by whom | |
| Where signing runs (your machine, or a service you choose); the private key is never given to the CI or to this repository | |
| If no or later: the release notes say plainly that the installer is unsigned and SmartScreen will warn | |

If you decide to sign, the acceptance is: (1) the signed installer passes `scripts/win-installer-smoke.ps1` (silent install, start,
upgrade, uninstall); (2) `signtool verify /pa /v <file>` reports a valid signature for the installer and for the installed
`SequenceStudio.exe`; (3) the result and the certificate's subject are written into `release-gates.md`. Prices, eligibility and the
choice between certificate types were not researched here and nothing about them is claimed.

## A3. The report "changes are not immediately visible"

The original report is not reproduced anywhere yet. `e2e/repaint.e2e.ts` shows that on the runner and on Linux the drawn grid follows
an edit, an Undo and a Redo within 1.5 s with no input; it does not show that the report's cause is gone (EV-U47, EV-U65).

On your machine:

1. Record the screen (Xbox Game Bar `Win+G`, or any recorder) and make the edit that looked stale: what you did, what you expected,
   what the grid showed, how long until it changed, and what changed it (mouse move, click, key, nothing).
2. Note the scaling, the monitor(s), whether the window was moved between monitors, whether a remote session or a projector was in use,
   the graphics driver, and the program version.
3. Run the repaint test on that machine (needs Node 22 and pnpm 10.28; from a checkout of the integration branch):

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm exec vitest run -c vitest.e2e.config.ts e2e/repaint.e2e.ts
```

4. Send the recording, the notes and the test output. Until that arrives the report stays **not reproduced, not claimed fixed**.

| A3 field | Fill in |
| --- | --- |
| Recording file and date | |
| Reproduced on your machine (yes / no / sometimes) | |
| The repaint test on your machine (passed / failed, output) | |
| Notes | |
