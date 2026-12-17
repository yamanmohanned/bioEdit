# 11 — Strengths, Weaknesses and Improvements

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Age alone is not counted as a defect; every weakness below has an observed or documented impact.

## 1. Strengths

| Strength | Evidence | Preserve exactly | Preserve and improve |
|---|---|---|---|
| Fast, light, single installer | 0.35 s start; 10,000 sequences in 2.3 s with 37 MB | | ✔ |
| Direct manual alignment (slide, grab, gap clicks, shift-to-move-downstream) | Help; slide tested | ✔ interaction model | add history and previews |
| Anchors, sequence locks, group-synchronised editing | Help | ✔ concepts | locks as metadata |
| Correct basic transforms and standard translation | T-NA, T-TR-01 | ✔ results | add explicit genetic code |
| Correct restriction arithmetic and a readable two-strand report | T-RS | ✔ report layout | current data, filters |
| Faithful ClustalW pass-through with name restoration | T-CW-02 | ✔ name handling idea | more engines, provenance |
| One place for editing, search, phylogeny and external tools | Menus, `accApp.ini` | | ✔ with safe plugin system |
| Configurable external applications without programming | `accApp.ini`, configuration dialog | | ✔ declarative, sandboxed |
| Many sort/rename operations driven by GenBank fields | Menus | ✔ capability | preview and undo |
| Keeps original trace calls beside edited ones | T-ABI-05 | ✔ idea | never touch the file |
| Shading, conservation dot view, figure export | Help, menus (not validated) | ✔ views | vector export, validated |
| Free of charge, runs offline | License | ✔ | |
| Audible residue readout | `sounds\` | optional | accessibility feature |

## 2. Weaknesses

### 2.1 Scientific limitations (affect results)

| Weakness | Evidence | Scientific or technical impact | Proposed improvement | Priority | Complexity |
|---|---|---|---|---|---|
| Annotations not re-mapped | T-GB-02 | Corrupt records | Coordinate engine | P0 | High |
| Global pairwise errors | T-PW | Wrong alignments | Validated library with oracle tests | P0 | Low–medium |
| Restrictive BLAST default | T-BL-03 | False negatives | Program-appropriate defaults, shown in full | P0 | Low |
| Lossy exports without warning | T-FM-04/05, T-GB-01 | Mislabelled or lost data | Loss report before export | P0 | Medium |
| Old aligner only (ClustalW 1.81) | Binary version | Methods now widely superseded for large or divergent sets (not measured here) | MAFFT / MUSCLE 5 / Clustal Omega adapters | P1 | Medium |
| No local alignment | Menus | Cannot find sub-matches pairwise | Smith–Waterman and semi-global | P2 | Low |
| 2002 enzyme data, old codon and code tables | Headers | Missing enzymes and codes | Versioned reference data | P1 | Low |
| Degenerate codons always `X` | T-TR-02 | Information lost | IUPAC-aware translation | P2 | Low |
| No quality values or trimming for traces | Menus, help | Manual, subjective clean-up | Quality-aware trace workspace | P1 | High |
| No alignment confidence | Menus, help | Unreliable columns invisible | Column-reliability scores | P2 | Medium |
| No provenance | Menus, help | Results cannot be reproduced | Automatic provenance record | P0 | Medium |

### 2.2 Data-safety and reliability limitations

| Weakness | Evidence | Impact | Proposed improvement | Priority | Complexity |
|---|---|---|---|---|---|
| 4-level undo, emptied by saving | E13, T-UNDO-01 | A saved mistake cannot be reversed | Persistent unlimited history | P0 | High |
| In-place overwrite | T-IO-02, T-ABI-05 | Original evidence lost | Immutable originals | P0 | Medium |
| Crash on trace export | T-ABI-04 | Invalid file | Tested export, atomic writes | P1 | Low |
| 32-bit, 2 GB, all in memory | PE header, help | Cannot grow | 64-bit, paged or compact storage | P1 | Medium |
| Writes to install folder and `C:\Windows` | INI, note | Needs elevated rights; privacy | Per-user and per-project folders | P1 | Low |
| 16-bit and obsolete dependencies | T-EXT-01 | Features dead | Maintained libraries | P0 | Medium |

### 2.3 User-interface limitations (affect effort, not the science)

| Weakness | Evidence | Impact | Proposed improvement | Priority | Complexity |
|---|---|---|---|---|---|
| Dense unlabeled icon toolbar | Screen | Hard to learn | Labelled tools, search for commands | P2 | Low |
| `-` means locked | E4 | Confusion | Explicit lock overlay | P1 | Medium |
| Help unreadable on Windows 10 | `.HLP` (INFERRED) | No in-app guidance | HTML help, contextual hints | P2 | Medium |
| Many modal dialogs and extra windows | Screen | Slow workflows | Docked panels | P3 | Medium |
| Plasmid map is a disconnected drawing | T-PL-01 | Duplicated manual work | Live annotation view | P2 | High |
| High-DPI and accessibility unknown | Not tested | UNKNOWN | Design for it from the start | P2 | Medium |
| Windows only | PE | Excludes other users | Cross-platform toolkit | P3 | Medium |

Priority: **P0** before any release; **P1** first release; **P2** later; **P3** optional.

## 3. Keep, redesign, replace, drop

```mermaid
flowchart LR
  K["KEEP<br/>manual alignment gestures<br/>anchors, groups, locks<br/>restriction report<br/>sort/rename family<br/>shaded views"]
  R["REDESIGN<br/>history and saving<br/>annotation model<br/>traces<br/>plasmid maps<br/>BLAST forms"]
  P["REPLACE ENGINE<br/>pairwise<br/>ClustalW 1.81<br/>legacy BLAST<br/>ReadSeq<br/>enzyme data"]
  D["DROP<br/>image 'encryption'<br/>Telnet<br/>hard-coded remote host<br/>obsolete web presets<br/>256-colour requirement"]
```

Dropping any feature should be confirmed with real users first; usage was not measured (**RECOMMENDATION**).
