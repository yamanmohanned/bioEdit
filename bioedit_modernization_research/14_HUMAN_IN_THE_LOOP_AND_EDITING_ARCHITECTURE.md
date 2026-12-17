# 14 — Human-in-the-Loop and Editing Architecture

Date: 2026-12-05. Everything in this report is **RECOMMENDATION** for a system that has not been built.

## 1. Principle

**The original is evidence. The working copy is derived. Nothing changes without a recorded act by a person (or a tool run the person started).**

BioEdit shows why: in-place overwrite (B-04, B-14), an undo history that saving empties (B-05) and silently stale annotations (B-01).

```mermaid
flowchart LR
  F[Imported file<br/>bytes + SHA-256<br/>read-only] --> R0[Revision 0]
  R0 -->|operation| R1[Revision 1]
  R1 -->|operation| R2[Revision 2]
  T[Tool or AI run] -->|creates| P[Proposal set]
  P -->|accepted items become one operation| R2
  P -->|rejected items| L[(Kept in log)]
  R2 --> E[Export + provenance manifest]
```

## 2. Operations, not snapshots

Every change is an **operation** appended to a log. The working state is the original plus the operations.

| Field | Content |
|---|---|
| `op_id`, `parent` | Identity and order |
| `type` | insert_residues, delete_residues, slide, insert_gap, delete_gap, reverse_complement, reorder, rename, add_feature, accept_proposal, import_tool_result … |
| `targets` | Stable object IDs (never display names) and coordinate ranges |
| `before`, `after` | Enough to invert and to audit |
| `coordinate_map` | Old→new mapping produced by the operation |
| `actor` | User, tool or model |
| `reason` | Optional note; required for trace-call changes |
| `timestamp`, `app_version` | Reproducibility |

Properties: unlimited undo and redo across sessions; **every** command invertible, including sort (stored as a permutation) and degap (stores gap positions); undo of an old operation creates a new inverse operation rather than deleting history; periodic checkpoints keep replay fast; the log is written atomically so a crash loses at most the operation in flight.

## 3. Interactive editing

| Capability | Requirement |
|---|---|
| Slide, grab-and-drag, typing (insert/overwrite), gap clicks, column operations | Keep BioEdit gestures, plus full keyboard equivalents |
| Locks, anchors, groups | Metadata overlays, never encoded as characters |
| Preview | Before a bulk command: rows, residues and features affected |
| Annotation | Re-mapped live; features cut or disrupted are highlighted for a decision |
| Translation | CDS translation recomputed; stored `/translation` marked stale until accepted |
| Protection | Residues of a sequence can be locked so only gaps may change ("alignment mode"), the default during alignment work |

The **alignment mode** invariant: removing gaps from every row must give exactly the input sequences. It is checked after every operation.

## 4. Proposals from tools and AI

A proposal is data about a possible change. It is stored separately and **cannot** modify the working copy.

| Field | Example (illustrative, not a real result) |
|---|---|
| `target` | trace T7, read position 214 |
| `original_value` | `G` |
| `proposed_value` | `R` (A/G) |
| `reason` | Secondary A peak under the primary G peak |
| `evidence` | Peak heights, quality value, link to the trace window, reads agreeing or disagreeing |
| `generator` | rule or model name, version, weights hash, parameters |
| `uncertainty` | Calibrated probability if validated, otherwise "uncalibrated score" |
| `input_hash`, `base_revision` | Detects stale proposals |
| `status` | pending, accepted, rejected, edited, stale |
| `decided_by`, `decided_at`, `comment` | Review record |

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Accepted: user accepts
  Pending --> Edited: user changes value, then accepts
  Pending --> Rejected: user rejects
  Pending --> Stale: underlying data changed
  Accepted --> Reverted: undo
  Edited --> Reverted: undo
  Stale --> Pending: re-run
```

```mermaid
sequenceDiagram
  participant U as User
  participant UI
  participant A as AI / tool adapter
  participant P as Proposal store
  participant C as Core data engine
  U->>UI: Request review of region
  UI->>A: Read-only copy + parameters
  A->>P: Proposals with evidence
  P-->>UI: Show beside original
  U->>UI: Inspect, ask why, compare
  U->>UI: Accept 2, reject 3
  UI->>C: One operation (accepted items)
  C->>P: Record decisions
  C-->>UI: New revision (undoable)
```

**Interface rules:** no pre-selected "accept"; bulk accept only for an explicitly filtered set and shows the count first; accepted changes stay visibly marked; exports state how many positions came from accepted proposals.

For **alignments**, a tool result is shown as a whole proposed alignment with a column-level difference against the current one; the user can accept all, accept selected blocks (only where the result is consistent) or reject.

## 5. History, comparison and reproducible export

| Stored | Used for |
|---|---|
| Original files and hashes | Proof of input |
| Initial tool results | Distinguish machine output from edits |
| Proposals and decisions | Review audit |
| Manual operations | Who changed what, and why |
| Tool, database and model versions; full parameters; command line | Rerun |
| Timestamps, application version | Traceability |
| Named versions ("submitted", "reviewed") | Compare and return |

**Compare:** residue-, column- and feature-level differences between any two revisions. **Revert:** create a new revision equal to an older one. **Export:** chosen format plus a manifest (JSON) listing inputs, hashes, operations, tools, versions and warnings about information the format cannot hold.

**Reproducibility claim, stated carefully:** replaying recorded operations reproduces the working data exactly. Re-running an external tool or remote search reproduces its output only if the version, database snapshot and settings are the same and the tool is deterministic; therefore **store the output itself** as well.

## 6. Multi-user

Start single-user. Keep author identity in every operation so review and merge can be added. Do not attempt real-time collaboration in early releases.

## 7. Feedback and training data

- Decisions are local project data. They are **not** collected.
- Use for training requires a separate, explicit, revocable opt-in per project, a preview of exactly what would be shared, removal of names and paths, and a data-use statement.
- Shared items pass quality control (second reviewer or orthogonal evidence). A single click "accept" is **not** a ground-truth label.
- No automatic online learning. Models change only through a versioned release that has passed the evaluation in report 13 §6.

## 8. Acceptance tests

1. Apply 10,000 random operations, undo all: state byte-identical to revision 0.
2. Kill the process mid-edit: reopening loses at most the operation in flight.
3. Disable the AI module: all core tests still pass.
4. Attempt a write from the AI module to core data: impossible by interface and rejected by test.
5. Export, then rebuild from original plus manifest: identical.
