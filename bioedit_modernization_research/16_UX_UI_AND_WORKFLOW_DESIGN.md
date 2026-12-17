# 16 — UX, UI and Workflow Design

Date: 2026-12-05. **Design proposal**; no user research or usability test has been carried out. Validate with 5–8 real users before building screens.

## 1. Design principles

1. The data is always visibly safe: show whether you are on the original, a working revision or a proposal.
2. Direct manipulation first, as in BioEdit.
3. Say what an action will change before it changes it.
4. Parameters and defaults are visible, never hidden.
5. Verified facts and suggestions never share a visual style.
6. Everything reachable from the keyboard; colour is never the only signal.

## 2. Workspaces

| Workspace | Purpose |
|---|---|
| Dashboard | Projects, recent files, jobs, warnings |
| Sequence | One record: residues, features, translation |
| Alignment | Multi-sequence editing |
| Analysis | Tool forms and result views |
| Plasmid | Circular/linear map linked to sequence |
| Trace | Chromatograms and reference comparison |
| Review | Proposals and decisions |
| History & export | Revisions, diffs, manifests |

## 3. Wireframes

### 3.1 Dashboard

```text
+----------------------------------------------------------------------+
| Workbench                                   [Search commands...]     |
+----------------+-----------------------------------------------------+
| New project    | Recent projects                                     |
| Open project   |  > 16S survey        rev 42   2 jobs   1 warning    |
| Import files   |  > pLab-07 cloning   rev  9   0 jobs                |
|                |-----------------------------------------------------|
|                | Jobs: MAFFT done · BLAST running 40%  [Cancel]      |
|                | Network: OFF            AI assistance: OFF          |
+----------------+-----------------------------------------------------+
```

### 3.2 Alignment workspace

```text
+-----------------------------------------------------------------------------+
| File Edit Sequence Alignment Analyse View    [Mode: Slide v] [Lock residues]|
| Revision 42 (working) · original untouched · Undo: "slide 3 rows +2"        |
+------------+---------------------------------------------------+------------+
| Names      | col 1       10        20        30                | Inspector  |
| [ ] s_beta | ACGT--ACGTACGTAAGGCT...                           | Row s_beta |
| [x] s_alpha| ACGTTTACG-ACGTAAGGCT...                           | col 14     |
| [x] s_gamma| ACGAT-ACGTACGAAAGG--...                           | residue 12 |
|            |      ^anchor                                      | Features 2 |
|            | Consensus / conservation track                    | Notes      |
|            | Column reliability track                          |            |
+------------+---------------------------------------------------+------------+
| Status: 3 rows · 20 columns · identity (matches/non-double-gap columns) 85% |
+-----------------------------------------------------------------------------+
```

Alignment column **and** ungapped residue number are always both shown. Identity figures name their definition.

### 3.3 Bulk-change preview

```text
+---------------- Degap ------------------------------+
| Will change: 3 rows, 5 gaps removed, 0 residues     |
| Locked gaps kept: 0    Features affected: none      |
| This can be undone.            [Cancel]  [Apply]    |
+-----------------------------------------------------+
```

### 3.4 Review panel (suggestions)

```text
+-- SUGGESTIONS (not verified) ---------------------------------------+
| 1 of 5  trace T7 position 214                                       |
| Current: G           Proposed: R (A/G)      Score: uncalibrated     |
| Why: secondary A peak under primary G        [Show trace]           |
| Source: rule "peak-ratio" v0.3                                      |
| [Accept] [Reject] [Edit...] [Why?] [Compare] [More options...]      |
+---------------------------------------------------------------------+
```

Illustrative content only. No button is pre-selected.

### 3.5 Trace workspace

```text
+-------------------------------------------------------------+
| Reference ......A C G T G G C C...                          |
| Original calls  A C G T G G C C   (read-only)               |
| Edited calls    G C G T G G C C   (1 change, reason: ...)   |
| Quality         ▂▇▇▇▆▇▇▇                                    |
| [chromatogram, four channels, shapes + colours]             |
+-------------------------------------------------------------+
```

### 3.6 Plasmid workspace

```text
+--------------------------+----------------------------------+
|        circular map      | Features table (linked)          |
|   features, sites, ticks | gene tstA   10..120   +          |
|                          | Sites: unique only [x]           |
+--------------------------+----------------------------------+
| Linear sequence view with complement and translation        |
+-------------------------------------------------------------+
```

### 3.7 Results and export

```text
+-- Export ---------------------------------------------------+
| Format: PHYLIP (strict)                                     |
| Warning: 3 names will be shortened (view map); features and |
| metadata cannot be stored in this format.                   |
| [x] Write manifest      Target: new file                    |
|                                  [Cancel]  [Export]         |
+-------------------------------------------------------------+
```

## 4. Workflows

### 4.1 Align and curate

```mermaid
flowchart TD
  I[Import] --> Q[Validation report] --> S[Select] --> P[Choose aligner<br/>parameters visible]
  P --> J[Run job] --> D[Diff against current] --> A{Accept?}
  A -- yes --> E[Hand-edit with anchors and locks] --> N[Name version] --> X[Export + manifest]
  A -- no --> P
```

### 4.2 Search

```mermaid
flowchart TD
  Q[Query] --> L{Local or remote?}
  L -- local --> DB[Pick database<br/>shows date and size]
  L -- remote --> C{Consent to send<br/>to named service?}
  C -- no --> DB
  C -- yes --> R[Submit within rate limits]
  DB --> H[Hit table + coverage graphic]
  R --> H
  H --> K[Add hits to project with provenance]
```

An empty result states the threshold used: "No hits at E ≤ X".

### 4.3 Trace correction

```mermaid
flowchart LR
  A[Import trace read-only] --> T[Quality trim proposal] --> V[Align to reference] --> M[Review mismatches] --> E[Edit with reason] --> C[Consensus] --> X[Export]
```

## 5. Migration help for BioEdit users

| BioEdit habit | In the workbench |
|---|---|
| Drag to slide; Shift to move downstream | Same |
| `-` locked, `~` unlocked | Lock shading; data keeps `-` |
| Ctrl+S overwrites file | Saves the project; Export writes files |
| Select titles to apply commands | Same, with preview |
| Sort changes the document | Sort the view, or "apply order" |

Keyboard shortcuts offer a BioEdit preset.

## 6. Usability acceptance (proposed)

Task success and time for: open and align 50 sequences; fix a three-residue shift; delete a codon in an annotated CDS and handle the flag; find and undo yesterday's change; export for a phylogeny program. Zero tasks may end with unnoticed data loss. Accessibility: keyboard-only completion, colour-blind-safe palettes, scalable text, screen-reader labels on controls.
