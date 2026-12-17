# 05 — Biological Analysis Tools

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Evidence: `evidence/gui_outputs/`, `evidence/restriction_*_check.json`, `evidence/abi_edit_check.txt`, report 07. Test data synthetic.

## 1. DNA / RNA transformations

| Operation | Checked against | Result |
|---|---|---|
| Reverse complement (all IUPAC codes, both cases, gaps `- ~ .`, RNA) | Independent IUPAC rules | ✅ case and gaps preserved; RNA stays RNA; applying twice returns byte-identical input |
| Complement | Same | ✅ |
| DNA→RNA, RNA→DNA | T↔U substitution | ✅ |
| Undo after these | Edit menu, then the displayed characters | ✅ before saving (RNA→DNA not checked alone); ⚠️ history is emptied by saving |

Invariants the successor must test continuously: `rc(rc(x)) = x`; length and gap positions unchanged; `rna2dna(dna2rna(x)) = x` for DNA input without U.

## 2. Translation, frames, genetic codes, ambiguity

| Item | Result | Class |
|---|---|---|
| All 64 codons, standard code | 64/64 equal to NCBI translation table 1 | VERIFIED |
| Ambiguous codons (`GCN`, `CTN`, `CGN`, …) | Every one becomes `X`, even where all expansions encode the same amino acid | VERIFIED limitation |
| `AAR`, `TAY`, `TAA` after ambiguity | `X`, `X`, `*` | VERIFIED |
| Incomplete final codon | Shown as `X` | OBSERVED |
| Genetic codes shipped | 1–6, 9–16, 21–23 (`tables\gencodes.tab`) | VERIFIED file |
| Alternative start codons, other codes | Not tested | UNKNOWN |
| Six-frame translation, ORF search | Help: raw codon stretches, no gene-prediction model | VERIFIED (help) |
| Codon usage table | *E. coli*, 681 genes, GenBank 63 | VERIFIED file |
| Automatic code 4 from sequence title | INI option enabled | UNKNOWN trigger |

**RECOMMENDATION:** resolve degenerate codons where unambiguous; require the genetic code to be explicit, visible and stored with the result; take current tables from NCBI; never infer the code from a title.

## 3. Protein tools

Composition, six hydrophobicity/hydrophilicity scale profiles, hydrophobic moment, helical wheel — all **internal**. Secondary-structure and motif services (nnPredict, PROSITE, PSI/PHI-BLAST) are **external web links** in a hidden menu with old addresses.

None of the numeric outputs was validated (**UNKNOWN**). Before reuse, check each scale against its original publication and unit-test window handling at sequence ends.

## 4. Restriction analysis

### 4.1 Data and method

| Item | Value |
|---|---|
| Enzyme data | `tables\enzyme.tab`, GCG format, **REBASE version 211 (30 October 2002)** |
| Recognition | IUPAC patterns with cut offset and overhang |
| Strands | Both strands searched; report prints top and complementary strand |
| Topology | Linear or circular |
| Report | Annotated two-strand map, enzyme table with frequency and cut positions, "cuts five or fewer times", position-ordered list, non-cutters |
| Options | Enzyme selection, translation shown under the map |

### 4.2 Validation

An independent matcher (`testdata/check_restriction.py`) used the **same enzyme definitions**, so this validates the matching and cut arithmetic, **not** the correctness or currency of the enzyme data.

| Case | Enzyme rows | Agreement | Missed (≥ 6 specified bases) |
|---|---:|---:|---:|
| Linear, 800 bp, planted sites | 30 | 30/30 | 0 |
| Circular, 300 bp, EcoRI site spanning the origin | 6 | 6/6 | 0 |

The origin-spanning EcoRI site was reported at 299 and a BsrI cut at 300. ✅

### 4.3 Problems

| Issue | Detail |
|---|---|
| Filter not honoured | Enzymes with fewer than 6 specified bases (AlwI, BsmAI, BsrI, MlyI, PleI, TspRI …) were listed although the 4- and 5-base options were unchecked |
| Duplicate lines | Two-site enzymes (AloI, BaeI, BcgI …) appear twice in "do not cut" |
| Window handling | The "Create Restriction Map" dialog stays open afterwards |
| Stale data | 2002 table; enzymes, suppliers and methylation information added since are absent |
| Large sequences | A 4.6 Mb restriction map took about 105 s and about 400 MB; output not verified. The help mentions a 65,536 nt limit that was not applied |
| Not covered | Methylation sensitivity, double-digest gel simulation, cloning simulation: none found |

**RECOMMENDATION:** load enzyme data from a dated, versioned REBASE release obtained under its terms (Roberts et al., *Nucleic Acids Res* 2023;51(D1):D629–D630; the REBASE site's certificate failed during this audit, so the current licence wording is **not verified**). Store the release identifier in every report.

## 5. Plasmid maps

| Aspect | Observation |
|---|---|
| Creation | "Create Plasmid from Sequence" draws a circle with position ticks |
| Features | **GenBank features in the record are not imported** (VERIFIED); each must be added by hand |
| Sites and marks | Added from the Vector menu; enzyme table can be refreshed |
| Layout | Title overlaps the circle; asks the user to switch Windows to 16-bit/256 colours |
| Editing | Drawing objects can be moved, grouped, reordered; it is a **drawing**, not a view of the sequence |
| Export | Bitmap and enhanced metafile; proprietary drawing file |
| Linear maps | None |

**RECOMMENDATION:** the map must be a live projection of the annotated sequence (one source of truth), circular and linear, with SVG export. Optional annotation proposals could come from [pLannotate](https://github.com/mmcguffi/pLannotate) (GPL-3.0), reviewed by the user.

## 6. Sanger chromatograms

Test files were **generated by this audit** (`make_testdata.py`, `make_trace_variants.py`). No instrument files and no independent SCF validator were available, so failures with synthetic files may partly reflect those files. **No base-calling accuracy claim is possible.**

| Aspect | Result |
|---|---|
| ABIF open | Base calls exact (58 bases including `N`) ✅ |
| Raw channels DATA 1–4 | Drawn, including a mixed peak ✅ |
| Analysed channels DATA 9–12 | View blank, also with signal/noise tags present — **inconclusive** |
| SCF 3.00 | Two error dialogs with no text; nothing loaded ❌ |
| SCF 2.00 | Calls and traces shown, trace clipped, one empty error dialog ⚠️ |
| Editing | A separate editable sequence; original calls remain in `PBAS2` |
| Save | **Overwrites the input `.ab1` without prompting**; one byte changed in `PBAS1` (VERIFIED by hash and offset) |
| Export trace values | **Access violation** at `00687707`; about 1 MB, 40,197-line file with `Points: 0 to 0` and meaningless numbers ❌ |
| Side effect | Opening a trace also creates a "DNA sequence from …" document |
| Quality values, trimming, mixed-base calling, trace-to-reference alignment | None found |

Because ABIF stores both `PBAS1` (edited) and `PBAS2` (original), the original calls survive, but the original **file** does not. A user archiving instrument output could unknowingly alter it.

**RECOMMENDATION:** treat instrument files as read-only evidence; store edits as a separate layer with author, time and reason; read quality values; consider [Tracy](https://github.com/gear-genomics/tracy) (BSD-3; Rausch et al., *BMC Genomics* 2020;21:230) for basecalling, alignment and deconvolution.

## 7. Other external analyses

| Tool | Test | Result |
|---|---|---|
| CAP assembly | Error-free, same-strand 300 nt reads from a 1,200 nt random source | ✅ contig identical to source. Trivial case; says nothing about real data |
| DNADist (F84 default) | 3 sequences | Ran: 0.1058 / 0.2646 / 0.2646 |
| DNADist (Jukes–Cantor) | Compared with the JC69 formula | ✅ 0.1073 / 0.2326 / 0.2326 identical |
| Neighbor | — | Ran, produced a Newick tree |

## 8. RNA comparative analysis

Native functions: covariation by exact column-pattern match, potential-pairing screening, mutual information, matrix plotting, structure masks, CT export (help/menus; **not tested**). 7.2.5 does not fold RNA or test covariation statistically.

Modern tools are **separate software**, not BioEdit features:

| Tool | Provides | Windows / licence note |
|---|---|---|
| [ViennaRNA](https://www.tbi.univie.ac.at/RNA/) 2.8.0 | Folding, consensus structure | Windows installers; custom licence: free use, commercial inclusion needs the authors' consent |
| [Infernal](http://eddylab.org/infernal/) 1.1.5 | Covariance-model search and alignment | BSD; no Windows build listed |
| R-scape (Rivas et al., *Nat Methods* 2017) | Statistical test of covariation support | Not evaluated here |

## 9. Matrix and alignment visualisation accuracy

Verified: residue display of loaded data, sequence identity matrix, consensus row (report 03). Not verified: shading thresholds, information-content greyscale, dot plot, mutual-information values, matrix-plotter colour mapping, protein profile graphs. Treat them as **UNKNOWN** until the successor has numeric reference tests for each.

## 10. Priority summary

| Tool area | Keep behaviour | Must fix | Add |
|---|---|---|---|
| Transforms | Yes | History | — |
| Translation | Yes | Degenerate codons; explicit code | Current code tables |
| Restriction | Report layout | Filters, data currency | Methylation, double digests |
| Plasmid | Simple drawing workflow | Feature import | Linked circular/linear views |
| Traces | Two-layer calls idea | Overwrite, crash, SCF | Quality, trimming, mixed bases |
| RNA | Column-pair views | — | Statistics and folding through adapters |
