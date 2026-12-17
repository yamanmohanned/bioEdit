# 12 — Modern Bioinformatics Technology Research

Date of research: 2026-12-05. **None of the tools in this report was installed, run or benchmarked in this audit** (downloading them was outside what had been authorised). Statements about quality and speed come from the tools' documentation and publications.

Source notes used below: **[site]** official page read on the research date; **[list]** third-party package listing only; **[lit]** classic publication cited from prior knowledge and **not re-read online**.

## 1. Engines and libraries

| Tool | Current version (date) | Licence | Windows | Role | Source |
|---|---|---|---|---|---|
| [MAFFT](https://mafft.cbrc.jp/alignment/software/) | 7.526 (April 2024) | Core without extensions BSD; Windows zip distributed under GPL; extensions have their own licences | Yes | MSA | [site]; Katoh & Standley, *Mol Biol Evol* 2013 [lit] |
| [MUSCLE](https://github.com/rcedgar/muscle) | 5.3 (late 2024) | GPL-3.0 | Yes | MSA, alignment ensembles | [site]; Edgar, *Nat Commun* 2022;13:6968 |
| Clustal Omega | 1.2.4 | GPL-2.0 | Third-party builds | MSA, large sets | [list] — the official clustal.org pages redirected to a site that refused access, so they were **not read**; Sievers et al., *Mol Syst Biol* 2011 [lit] |
| [BLAST+](https://ftp.ncbi.nlm.nih.gov/blast/executables/blast+/LATEST/) | 2.17.0 (files 2025-07-01) | NCBI software (confirm notice before bundling) | x64 installer | Search | [site]; Camacho et al., *BMC Bioinformatics* 2009 [lit] |
| [Biopython](https://biopython.org/) | 1.88 (announced August 2026) | Biopython License / BSD-3-Clause | Yes | Parsing, translation, restriction, tool wrappers | [site]; Cock et al., *Bioinformatics* 2009 [lit] |
| [EMBOSS](https://emboss.sourceforge.net/) | 6.5.0 (**July 2012**) | GPL / LGPL | Old builds | Many sequence utilities | [site]; Rice et al. 2000 [lit]. Effectively unmaintained |
| [parasail](https://github.com/jeffdaily/parasail) | not recorded | Battelle BSD-style | Yes | SIMD global/semi-global/local pairwise | [site]; Daily, *BMC Bioinformatics* 2016 [lit] |
| [WFA2-lib](https://github.com/smarco/WFA2-lib) | not recorded | MIT | Not confirmed | Fast gap-affine alignment of similar sequences | [site]; Marco-Sola et al. 2021 [lit] |
| [IQ-TREE](https://github.com/iqtree/iqtree3) 3 | 3.x | GPL-2.0 | Yes | Maximum-likelihood phylogeny | [site]; Wong et al., *Mol Biol Evol* 2026 (msag117) |
| FastTree 2 | not checked | not checked | — | Large approximate trees | Price et al. 2010 [lit] |
| [Tracy](https://github.com/gear-genomics/tracy) | not recorded | BSD-3-Clause | Not confirmed | Sanger basecalling, alignment, assembly, deconvolution | [site]; Rausch et al., *BMC Genomics* 2020;21:230 |
| CAP3 | not checked | restricted academic terms (not checked) | — | Assembly | Huang & Madan 1999 [lit] |
| [pLannotate](https://github.com/mmcguffi/pLannotate) | not recorded | GPL-3.0 | Needs BLAST/DIAMOND/Infernal | Plasmid annotation | [site] |
| [ViennaRNA](https://www.tbi.univie.ac.at/RNA/) | 2.8.0 (2026-11-06) | Custom: free use; commercial inclusion needs authors | Installers | RNA folding | [site]; Lorenz et al. 2011 [lit] |
| [Infernal](http://eddylab.org/infernal/) | 1.1.5 (Sept 2023) | BSD | No Windows build listed | RNA covariance models | [site]; Nawrocki & Eddy 2013 [lit] |
| REBASE | current release not verified | not verified (site certificate error) | data | Restriction enzymes | Roberts et al., *NAR* 2023;51:D629 |

## 2. Existing applications that overlap BioEdit

This matters as much as the engines: **part of the proposed product already exists.**

| Application | Version | Licence | Documented capabilities relevant here | Gaps noted | Source |
|---|---|---|---|---|---|
| [UGENE](https://ugene.net/) | 53.1 (March 2026) | GPL-2.0 | ABIF/SCF chromatogram viewer and Sanger read editor, circular viewer, restriction analysis, annotation editor, local BLAST, MSA editor with undo/redo, Workflow Designer, scripting, CLI; Windows 64-bit, Linux, macOS | Fit with BioEdit manual-alignment habits, coordinate behaviour and trace edit provenance: **UNKNOWN (not tested)** | [site]; Okonechnikov et al. 2012 [lit] |
| [Jalview](https://www.jalview.org/) | 2.11.5.3 (2026-10-27) | GPL | Alignment editing with undo/redo, analysis, annotation | No chromatogram support found; 2.11 in maintenance mode | [site]; Waterhouse et al. 2009 [lit] |
| [AliView](https://github.com/AliView/AliView) | not recorded | GPL-3.0 | Fast large-alignment viewing and editing with MUSCLE/MAFFT | Narrower scope | [site]; Larsson 2014 [lit] |
| BioEdit 7.7.1 | 2021 | Free, closed | Newer release of the audited program | Not tested; no source | [site](https://thalljiscience.github.io/) |

**RECOMMENDATION:** before building, run a two-to-four-week **fit-gap evaluation of UGENE** (and BioEdit 7.7.1) against the P0 requirements. Building is justified only for the gaps that remain.

## 3. Multiple alignment comparison

Qualitative, from publications and documentation. **Not measured here.**

| Criterion | ClustalW 1.81 (bundled) | MAFFT 7 | MUSCLE 5 | Clustal Omega |
|---|---|---|---|---|
| Method | Progressive | Progressive FFT-based; iterative consistency modes (L-INS-i, G-INS-i, E-INS-i) | Probabilistic-consistency based; ensembles; "super5" for large sets | mBed guide tree + HMM profile alignment |
| Reported quality | Generally ranked below the other three in later published benchmarks [lit] | High in accurate modes | High in published benchmarks | Good for large protein sets |
| Speed | Slow for many sequences (all-pairs) | Very fast to slow depending on mode | Accurate mode costly | Scales well |
| Memory | Moderate | Mode-dependent; accurate modes grow quickly | Can be high | Moderate |
| Scale | Hundreds–thousands | Tens of thousands and more in fast modes | Large with super5 | Very large |
| Divergent / multi-domain | Weak | L-INS-i / E-INS-i designed for it | Ensembles expose uncertainty | Moderate |
| DNA | Yes | Yes | Yes | Supported; designed and benchmarked mainly for protein |
| Configurability | Many parameters | Very many | Fewer | Moderate |
| Reproducibility | Deterministic in our runs | Pin version, mode and thread settings | Pin version, seed/permutation | Pin version |
| Integration | Present | Command line, FASTA | Command line, FASTA | Command line |

| Use case | Suggested default | Alternative |
|---|---|---|
| ≤ 200 sequences, accuracy first | MAFFT L-INS-i | MUSCLE 5 |
| Thousands of sequences | MAFFT auto / FFT-NS-2 | Clustal Omega, MUSCLE super5 |
| Uncertainty assessment | MUSCLE 5 ensemble | GUIDANCE2-style resampling |
| Reproducing an old BioEdit result | ClustalW (version recorded) | — |
| Two sequences | Library: global, semi-global, **local** | — |

Defaults must be re-confirmed on the project's own benchmark set before release (report 08 §9).

## 4. Internal implementation or external tool?

| Function | Decision | Reason |
|---|---|---|
| Complement, translation, coordinate arithmetic | **Internal** (small, exhaustively testable) | Integrity-critical |
| Restriction search | Internal or Biopython, with REBASE data | Deterministic |
| Pairwise | Maintained library (parasail or Biopython) | Do not repeat B-02 |
| MSA | External adapters | Specialist engines |
| Search | BLAST+ adapter; remote API optional | Standard statistics |
| Phylogeny | IQ-TREE / FastTree adapters | Replaces old PHYLIP use |
| Traces | Parser library + Tracy adapter | |
| RNA | Optional ViennaRNA / Infernal plugins | Licence and platform limits |
| Format parsing | Biopython plus own lossless wrapper | Preserve unknown fields |

**Licence note (RECOMMENDATION):** run GPL tools as separate processes, installed or downloaded with their own licences, and obtain legal review before bundling. Process separation does not by itself settle every licence question.

## 5. Desktop architecture options

| Criterion | Python + Qt (PySide6) | C++ + Qt | .NET (Avalonia/WPF) | Java (Swing/JavaFX) | Web shell (Electron/Tauri) |
|---|---|---|---|---|---|
| Bioinformatics libraries | Excellent | Moderate | Limited | Moderate (BioJava) | Limited without a backend |
| Rendering a large alignment | Good **if** the grid is custom-drawn; hot paths need care | Excellent | Good | Good (Jalview shows feasibility) | Canvas/WebGL, more work |
| Development speed | High | Low | Medium | Medium | Medium–high for UI |
| AI ecosystem | Native | Via ONNX runtime | ONNX | ONNX / DJL | Via backend |
| Packaging | Needs care (PyInstaller or similar) | Good | Good | Needs runtime | Heavy (Electron) / lighter (Tauri) |
| Licence | PySide6 6.12.1: LGPL-3.0 or GPL or commercial; x64 and ARM64; Python 3.10–3.15 ([PyPI](https://pypi.org/project/PySide6/)) | Qt LGPL/commercial | MIT frameworks | GPL with classpath exception (OpenJDK) | MIT/Apache |
| Cross-platform | Yes | Yes | Avalonia yes, WPF no | Yes | Yes |
| Hiring and maintenance | Easy in labs | Harder | Moderate | Moderate | Easy for web teams |

**Provisional choice:** Python core with PySide6 UI, a custom-painted virtualised alignment grid, and compiled extensions only where profiling demands it.

**Condition:** a prototype must first show, on 10,000 × 1,500 and on one 4.6 Mb sequence, scroll and slide latency within the targets in report 09 §8. If it fails after reasonable optimisation, move the grid to C++/Qt (keeping the Python core) before more UI is written.

```mermaid
flowchart TD
  S[Spike: virtualised grid in PySide6] --> M{Latency targets met?}
  M -- yes --> P[Proceed: Python + PySide6]
  M -- no --> O[Optimise hot paths with compiled code]
  O --> M2{Met now?}
  M2 -- yes --> P
  M2 -- no --> C[Grid component in C++/Qt]
```

## 6. Items to re-verify before committing

Licence texts for every bundled or downloaded component; Clustal Omega from an official source; REBASE terms and release; WFA2/Tracy Windows builds; BLAST+ redistribution notice; versions marked "not recorded".
