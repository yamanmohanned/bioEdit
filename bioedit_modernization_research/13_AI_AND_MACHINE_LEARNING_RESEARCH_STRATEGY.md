# 13 — AI and Machine-Learning Research Strategy

Date: 2026-12-05. No model was trained, downloaded or run. Every performance statement below is a published claim, not a result of this audit.

## 1. Position

The audit's most serious problems — stale coordinates, a wrong pairwise traceback, undo history lost on save, overwritten files — are **ordinary software defects**. AI fixes none of them. AI is a later, optional, advisory layer (**RECOMMENDATION**).

**Rules**

1. Deterministic tasks stay deterministic.
2. A model never writes to data. It creates a *proposal* (report 14).
3. A proposal always carries evidence, model version and uncertainty.
4. A model ships only if it beats a **non-AI baseline** on a pre-declared, leakage-safe test.
5. Model output is a hypothesis, never an experimental result.
6. No sequence leaves the computer without explicit consent.

## 2. Tasks that must stay deterministic

Complement and translation; coordinate mapping; restriction matching; pairwise dynamic programming; BLAST statistics; format parsing and writing; identity, consensus and composition; history, export, provenance.

## 3. Candidate applications

### A. Sequence quality assessment

| Question | Answer |
|---|---|
| Need | Flag likely errors, low-complexity, vector or contaminant segments |
| Non-AI alternative | **Strong:** Phred quality values (Ewing & Green 1998), trimming rules, vector screening by search, composition checks |
| Existing / pretrained model | Not established for this use |
| Fine-tune or custom | Neither at first |
| Labelled data | Reference-confirmed errors would be needed |
| Metrics if attempted | Precision, recall, MCC, calibration against baseline |
| Risk | False confidence; real variants flagged as errors |
| **Decision** | **No AI.** Implement rules |

### B. Alignment quality assessment

| Question | Answer |
|---|---|
| Need | Show unreliable columns and regions |
| Non-AI alternative | **Strong:** column conservation and gap statistics; GUIDANCE2 (Sela et al., *NAR* 2015); MUSCLE 5 ensembles |
| Research on learned approaches | BetaAlign (Dotan et al., *Bioinformatics* 2025;41:btaf009) reports gains, best on DNA and often second on protein; a 2026 *Mol Biol Evol* article (msag173) reports deep-learning scoring of alignments; learnMSA2 combines protein language models with HMMs (no BAliBASE comparison verified) |
| Pretrained available | Research code; production readiness **not assessed** |
| Compute | Likely GPU for training, possibly for inference. The test machine's Quadro K3100M is too old to count on |
| Data | Simulations plus structural benchmarks; risk of learning the simulator |
| Metrics | Column-level precision/recall of "unreliable", correlation with true SP, calibration |
| Risk | Users over-trusting a score; domain shift |
| **Decision** | Ship ensemble/GUIDANCE-style reliability first. Evaluate a learned scorer **later**, as research. **Alignments never change without approval** |

### C. Annotation assistance

| Question | Answer |
|---|---|
| Need | Propose features on new sequences and plasmids |
| Non-AI alternative | **Strong:** homology search against curated sources; pLannotate-style pipeline; profile and covariance models |
| Pretrained | Protein language models exist; not evaluated here |
| Custom training | Not justified |
| Evidence shown | Database hit, identity, coverage, database version |
| Metrics | Per-feature precision/recall, boundary error |
| Risk | Propagating database errors; plausible but wrong function names |
| **Decision** | **Evidence-based pipeline first.** Models only to rank or summarise, labelled as predictions |

### D. Chromatogram assistance

| Question | Answer |
|---|---|
| Need | Suggest mixed bases, trim points, doubtful calls |
| Non-AI alternative | Quality values; peak-ratio rules; sangerseqR-style decomposition; Tracy |
| Existing model | Commercial deep basecaller from an instrument vendor (vendor's own performance claims). No peer-reviewed 2023–2025 deep-learning mixed-peak study was found in the search performed |
| Custom training | Only if rules prove insufficient **and** labelled data exist |
| Labelled data | Instrument traces with truth from an independent method (clone sequencing, orthogonal reads); expert labels from more than one reviewer |
| Metrics | Per-position precision/recall for heterozygous sites, false-positive rate per read, calibration |
| Risk | Inventing or erasing variants — **the most dangerous failure in this list** |
| **Decision** | Rules and Tracy first. Research track only. **Never a silent rewrite** |

### E. Workflow assistant

| Question | Answer |
|---|---|
| Need | Help choose tools and parameters, explain output |
| Non-AI alternative | Wizards, presets, contextual help |
| Model | General language model (local or remote) |
| Training | None; supply documentation and the current parameters as context |
| Metrics | Expert-rated correctness on a fixed question set; rate of unsupported claims; rate of correct refusal |
| Risk | Confident errors; data disclosure to a remote service |
| **Decision** | Optional, off by default. Output split visibly into **Recorded facts** and **Suggestions/hypotheses**. It may fill a parameter form; it may not run or change anything without the user |

```mermaid
quadrantChart
  title Value of AI against risk (judgement, not measurement)
  x-axis Low added value --> High added value
  y-axis Low risk --> High risk
  quadrant-1 Research carefully
  quadrant-2 Avoid
  quadrant-3 Not worth it
  quadrant-4 Good first candidates
  Quality rules replaced by ML: [0.2, 0.55]
  Alignment reliability: [0.65, 0.35]
  Annotation ranking: [0.6, 0.45]
  Trace mixed bases: [0.7, 0.85]
  Workflow explanations: [0.55, 0.3]
```

## 4. Is custom training necessary?

**No, not for a first release, and not yet demonstrated for any later one.** Revisit only when (a) a non-AI baseline has been measured, (b) users report a specific shortfall, and (c) labelled data with clear rights exist.

## 5. Data

| Source | Terms noted | Use | Cautions |
|---|---|---|---|
| NCBI / ENA / DDBJ (INSDC) | INSDC policy: free, unrestricted access; no restrictive licensing ([policy](https://www.insdc.org/policy)) | Sequences, annotations | Submitter errors; redundancy; ENA's own policy page was not readable |
| UniProt | CC BY 4.0 (from UniProt publication and mirrored README; official licence page not readable) | Proteins; reviewed subset for labels | Attribution; automatic annotations are predictions |
| Structural alignment benchmarks (BAliBASE 3) | Check terms | Alignment evaluation | Keep for testing, not training |
| Simulations | Own | Training and controlled tests | Domain gap |
| Lab traces and corrections | Owner's consent required | Trace research | Privacy, consistency |

**Dataset record for every set:** provenance, retrieval date and version, licence, size, taxonomic and instrument diversity, metadata completeness, known biases, label source and agreement, split definition, hashes.

**Never** use BioEdit output as ground truth: report 10 shows it can be wrong.

## 6. Evaluation protocol

1. Declare task, metric, baseline and acceptance threshold **before** training.
2. Split by sequence family or accession cluster (and by instrument run for traces), never by random row.
3. Keep a locked independent test set, ideally from another laboratory.
4. Report precision, recall, F1, MCC, calibration (reliability curve, expected calibration error) and task metrics, with confidence intervals.
5. Report performance by subgroup: taxon, divergence, length, GC, instrument.
6. Record compute, model size and offline capability.
7. Monitor after release using only data the user has agreed to share.

## 7. Risks

| Risk | Control |
|---|---|
| Hallucinated biology | Evidence required; no evidence, no proposal |
| Automation bias | No pre-ticked "accept all"; show alternatives and uncertainty |
| Data leakage in evaluation | Clustered splits, audit |
| Privacy | Local by default; per-destination consent |
| Model drift or silent update | Pinned, hashed model versions |
| Licence of weights or data | Review before shipping |
