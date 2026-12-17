# 18 — Implementation Roadmap

Date: 2026-12-05. Plan only. Durations are **rough planning assumptions** for 2–3 developers plus part-time bioinformatics and UX support; they are not estimates derived from measurement and must be re-estimated after Phase 4.

## 1. Overview

```mermaid
flowchart LR
  P1[1 Legacy audit] --> P2[2 Requirements] --> P3[3 Technology research] --> G1{Gate A<br/>build or adopt}
  G1 --> P4[4 Architecture + spike] --> G2{Gate B<br/>grid performance} --> P5[5 Data foundation]
  P5 --> P6[6 Editing + alignment] --> P7[7 Analysis modules] --> P8[8 Visualisation]
  P8 --> P11[11 Integration + QA] --> P12[12 Comparative validation] --> G3{Gate C<br/>replacement criteria} --> P13[13 Deployment]
  P6 --> P9[9 AI features] --> P10[10 Review workflows] --> P11
```

| Phase | Priority | Rough duration |
|---|---|---|
| 1 Legacy audit | P0 | Done (this study) + 2 weeks of gaps |
| 2 Requirements | P0 | 3–4 weeks |
| 3 Technology research and fit-gap | P0 | 2–4 weeks |
| 4 Architecture and prototype | P0 | 4–6 weeks |
| 5 Data foundation | P0 | 2–3 months |
| 6 Editing and alignment | P0 | 3–4 months |
| 7 Analysis modules | P1 | 2–3 months |
| 8 Visualisation | P1 | 2–3 months |
| 9 AI features | P3 | Research track |
| 10 Human-in-the-loop | P1 (framework) | 1–2 months |
| 11 Integration and QA | P0 | continuous + 6 weeks |
| 12 Comparative validation | P0 | 6–8 weeks |
| 13 Deployment and maintenance | P0 | ongoing |

## 2. Phases

### Phase 1 — Legacy system audit
| | |
|---|---|
| Objectives | Close the gaps left by this study |
| Components | BioEdit 7.2.5, 7.7.1 |
| Tasks | Test untested functions (report 07 §8); test real instrument traces and the users' own formats; confirm B-01, B-02 on 7.7.1; check `.bio` usage |
| Dependencies | Permission to download 7.7.1; sample files from users |
| Deliverables | Updated reports 02, 07, 10 |
| Risks | Private data exposure; some features unused and untestable |
| Testing | Same sandbox method |
| Acceptance | Every feature users name as essential is tested |

### Phase 2 — Requirements
| | |
|---|---|
| Objectives | Know who uses what |
| Components | Interviews, workflow capture |
| Tasks | 5–8 users; rank features; collect pain points; define data types and sizes |
| Dependencies | User access |
| Deliverables | Requirements with P0–P3 and acceptance tests |
| Risks | Building for a feature list instead of real work |
| Testing | Requirement review with users |
| Acceptance | Signed P0 list |

### Phase 3 — Technology research and build-or-adopt
| | |
|---|---|
| Objectives | Decide whether to build at all |
| Components | UGENE, Jalview, AliView, BioEdit 7.7.1, engines |
| Tasks | Fit-gap against P0; try each; legal review of licences |
| Dependencies | Phase 2; authorisation to install |
| Deliverables | Decision record (**Gate A**) |
| Risks | Bias toward building |
| Testing | P0 scenarios on each candidate |
| Acceptance | Written gaps that justify building, or a decision to adopt/extend |

### Phase 4 — Architecture and prototype
| | |
|---|---|
| Objectives | Retire the largest technical risks |
| Components | Alignment grid, coordinate engine, operation log |
| Tasks | Latency spike; coordinate prototype; project format draft; threat model |
| Dependencies | Gate A = build |
| Deliverables | Prototype, architecture decision records |
| Risks | PySide6 rendering too slow |
| Testing | Latency benchmark; property tests |
| Acceptance | **Gate B**: targets met on 10,000 × 1,500 and 4.6 Mb |

### Phase 5 — Core data foundation
| | |
|---|---|
| Objectives | Integrity first |
| Components | Data model, coordinate engine, history, storage, format adapters |
| Tasks | Implement; lossless FASTA/GenBank first; loss reports |
| Dependencies | Phase 4 |
| Deliverables | Library with command-line harness, no GUI dependence |
| Risks | Location edge cases; format variety |
| Testing | Property-based, round-trip corpus, kill tests |
| Acceptance | Report 14 §8 tests 1, 2, 5; zero unreported loss on corpus |

### Phase 6 — Editing and alignment
| | |
|---|---|
| Objectives | Replace the daily core |
| Components | Editor, locks/anchors/groups, pairwise, MSA adapters |
| Tasks | Gestures; preview; diff view for tool results |
| Dependencies | Phase 5 |
| Deliverables | Alpha |
| Risks | Users find gestures "not like BioEdit" |
| Testing | Oracle tests; latency; weekly user sessions |
| Acceptance | Pairwise optimal on all randomised tests; residues invariant; users complete curation tasks |

### Phase 7 — Biological analysis modules
| | |
|---|---|
| Objectives | Translation, ORF, restriction, BLAST, trees, composition |
| Components | Analyses and adapters |
| Tasks | Versioned reference data; BLAST+ integration with consent |
| Dependencies | Phases 5–6; data licences |
| Deliverables | Analysis workspace |
| Risks | REBASE or tool licence limits |
| Testing | Independent oracles; same-command comparison |
| Acceptance | Zero discrepancies on deterministic functions; provenance on every result |

### Phase 8 — Advanced visualisation
| | |
|---|---|
| Objectives | Plasmid, trace, shading, matrices |
| Components | Linked views, SVG export |
| Tasks | Trace parsing with quality; maps from annotations |
| Dependencies | Phase 5; real trace samples |
| Deliverables | Plasmid and trace workspaces |
| Risks | Trace format variants |
| Testing | Instrument corpus; visual regression with numeric checks |
| Acceptance | Files untouched; calls and quality match an independent parser |

### Phase 9 — AI-assisted features
| | |
|---|---|
| Objectives | Only where measurably better than rules |
| Components | Isolated AI layer |
| Tasks | Baselines first; dataset records; evaluation |
| Dependencies | Phases 6–8; labelled data and rights |
| Deliverables | Evaluation report; optional module |
| Risks | No improvement (an acceptable outcome); leakage |
| Testing | Report 13 §6 |
| Acceptance | Pre-declared threshold met on locked test set; core works with AI removed |

### Phase 10 — Human-in-the-loop workflows
| | |
|---|---|
| Objectives | Review, decide, trace |
| Components | Proposal store, review panel |
| Tasks | Accept/reject/edit; history diff; manifest |
| Dependencies | Phase 5 (store); used first by **rule-based** proposals |
| Deliverables | Review workspace |
| Risks | Click-through acceptance |
| Testing | Report 14 §8 tests 3, 4; usability on over-trust |
| Acceptance | No path changes data without a recorded decision |

### Phase 11 — Integration and quality assurance
| | |
|---|---|
| Objectives | Whole-system reliability |
| Components | All |
| Tasks | End-to-end tests, fuzzing, packaging, security review, documentation |
| Dependencies | Phases 6–8, 10 |
| Deliverables | Release candidate |
| Risks | Late integration surprises — start CI in Phase 5 |
| Testing | Automated suite on clean machines |
| Acceptance | No open Critical/High defects |

### Phase 12 — Comparative validation
| | |
|---|---|
| Objectives | Prove readiness |
| Components | Report 17 protocol |
| Tasks | Frozen corpus; run comparators; pilot |
| Dependencies | Phase 11 |
| Deliverables | Validation report including failures |
| Risks | Unfair or leaky comparison |
| Testing | As specified |
| Acceptance | **Gate C** (report 17 §3) |

### Phase 13 — Deployment and maintenance
| | |
|---|---|
| Objectives | Stay alive — BioEdit's main failure over time |
| Components | Installer, updates, support |
| Tasks | Signed releases; reference-data and tool updates; migration guide; maintainer plan and funding |
| Dependencies | Gate C |
| Deliverables | Release, maintenance calendar |
| Risks | Single maintainer |
| Testing | Upgrade and old-project compatibility tests |
| Acceptance | Two people can build and release; schema migrations tested |

## 3. First minimum useful release

Open FASTA/GenBank without loss; edit alignments with full history; correct coordinate handling; one modern aligner plus validated pairwise; translation and restriction; manifest export. **No AI.**
