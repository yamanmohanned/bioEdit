# 15 — Proposed Next-Generation Architecture

Date: 2026-12-05. **RECOMMENDATION** only; nothing has been implemented. Working name: "the workbench".

## 1. Quality attributes, in priority order

1. Data integrity
2. Scientific correctness
3. Reproducibility and traceability
4. Editing responsiveness
5. File interoperability
6. Maintainability and testability
7. Extensibility
8. Offline operation and privacy
9. Portability

## 2. Overview

```mermaid
flowchart TB
  subgraph UI[User interface]
    ED[Alignment editor]
    PL[Plasmid and map views]
    TR[Trace view]
    RS[Results and review panels]
  end
  subgraph APP[Application services]
    CMD[Command and history service]
    JOB[Job runner]
    PRV[Provenance service]
  end
  subgraph CORE[Biological data engine - no UI, no network]
    SEQ[Sequence and alignment model]
    COORD[Coordinate engine]
    ANN[Annotation model]
    ALG[Deterministic analyses]
  end
  subgraph ADAPT[Adapters]
    FMT[Format import/export]
    ALN[Aligners]
    BL[BLAST local / remote]
    TOOLS[Trace, tree, RNA tools]
  end
  subgraph AI[AI layer - optional, isolated]
    MOD[Models and rules]
  end
  STORE[(Project store<br/>originals, log, results)]
  UI --> APP
  APP --> CORE
  APP --> ADAPT
  APP --> STORE
  AI -- read-only copies --> APP
  AI -- proposals only --> STORE
  PLUG[Plugins] --> ADAPT
```

**Dependency rule:** `core` depends on nothing above it. Adapters and AI depend on core types. Nothing but the command service changes core state.

## 3. Subsystems

| Subsystem | Responsibility | Must not | Key tests |
|---|---|---|---|
| Data engine | Sequences, alignments, features, coordinates | Touch files, network or UI | Property tests, invariants |
| Command/history | Apply and invert operations; persist | Allow unlogged mutation | Replay and undo |
| Format adapters | Lossless import, honest export | Silently drop or rename | Round-trip corpus |
| Alignment adapters | Run engines, parse, verify residues unchanged | Replace the working alignment | Same as direct run |
| Analysis | Translation, restriction, statistics, pairwise | Depend on UI state | Reference oracles |
| BLAST/external | Isolated processes, timeouts, version capture, consent | Send data without consent; write system files | Fault injection |
| AI layer | Produce proposals | Write core data | Interface test |
| Visualisation/editing | Virtualised rendering, gestures | Hold the master data | Latency benchmarks |
| Storage/project | Atomic, versioned, migratable | Modify originals | Kill tests |
| Export | File plus manifest and loss report | Overwrite without confirmation | Golden files |
| Plugins | Declared inputs, outputs, permissions | Run without disclosure | Permission tests |

## 4. Data model

```mermaid
classDiagram
  class Project { id; schemaVersion }
  class SourceFile { path; sha256; bytes; format }
  class Sequence { id; displayName; alphabet; topology; residues }
  class Alignment { id; rows }
  class Row { sequenceId; gapStructure }
  class Feature { id; type; location; qualifiers; status }
  class TraceData { channels; peakPositions; originalCalls; quality }
  class Operation { id; type; before; after; actor; time }
  class Run { tool; version; params; database; inputHashes; output }
  class Proposal { target; original; proposed; evidence; uncertainty; status }
  Project "1" o-- "*" SourceFile
  Project "1" o-- "*" Sequence
  Project "1" o-- "*" Alignment
  Project "1" o-- "*" Operation
  Project "1" o-- "*" Run
  Alignment "1" o-- "*" Row
  Row --> Sequence
  Sequence "1" o-- "*" Feature
  Sequence "0..1" o-- "0..1" TraceData
  Run "1" o-- "*" Proposal
```

**Central decision:** an alignment row stores **gap positions over an ungapped sequence**, not a gapped string. Residues then cannot change during alignment editing, and annotations stay attached to residues.

## 5. Data integrity

| Preserve | How |
|---|---|
| Content | Original bytes plus hash; alphabet validation with explicit report of unknown symbols |
| Identifiers | Immutable internal ID; display name editable; export name map |
| Annotations | Structured, including unknown qualifiers and header lines verbatim |
| Coordinates | One engine, one convention internally |
| Metadata | Key/value passthrough |
| Topology | Explicit linear/circular; operations respect it |
| Provenance and history | Operation log and run records |

### 5.1 Coordinate conventions

| Space | Convention | Converts to |
|---|---|---|
| Internal | 0-based, half-open, on the ungapped sequence; circular locations as ordered segments | all others |
| GenBank/EMBL | 1-based inclusive; `join`, `order`, `complement`, `<`, `>` | internal and back |
| GFF3 | 1-based inclusive | same |
| Alignment column | 0-based column ↔ residue index or "gap" | per row |
| Trace | residue index ↔ peak sample position | per trace |

Round-trip tests: for every supported location form, `parse → internal → write` gives an equivalent location, and the extracted bases are identical before and after.

### 5.2 Edits across features

| Edit relative to feature | Result |
|---|---|
| Before | Shift |
| Inside | Resize and flag; CDS frame check |
| Across a boundary | Truncate, flag for review |
| Deletes all of it | Keep as "removed" in history, flag |
| Reverse complement | Mirror coordinates and flip strand |
| Change of origin (circular) | Rotate all locations |

## 6. Technology

| Layer | Provisional choice | Condition |
|---|---|---|
| Language | Python 3.12+ | — |
| UI | PySide6 (LGPL) with custom alignment grid | Latency spike (report 12 §5) |
| Hot paths | NumPy first; compiled extension if profiling requires | |
| Project store | Folder: originals/, SQLite for model and log, results/ | Document the schema openly |
| External tools | Subprocess with explicit argument lists, no shell, per-job temp directory | |
| Formats | Biopython parsers behind own lossless layer | |
| Packaging | Signed Windows installer first | |

## 7. Security and privacy

No writes outside user and project folders; no administrator rights; temporary files removed after jobs; network off by default with a per-service consent record; TLS only; downloaded tools verified by checksum; project files treated as untrusted input (no code execution on open, no pickle-style loading).

## 8. BioEdit compatibility layer

Importer for BioEdit-written FASTA and GenBank (recognising `~`/`.`/`-` semantics and offering to convert locks to metadata), PHYLIP/PIR/Clustal; optional gesture preset ("BioEdit-style editing"); import of user matrices and colour tables the user supplies; `.bio` reader only if a clean-room format description proves feasible. **No BioEdit code, help text or artwork.**
