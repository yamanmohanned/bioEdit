# 02 — BioEdit Functional Inventory

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Evidence classes are defined in report 01.

## How to read the status column

| Status | Meaning |
|---|---|
| ✅ PASS | Exercised and matched an independent expectation (test IDs refer to report 07) |
| ❌ FAIL | Exercised; wrong result or crash |
| ⚠️ PARTIAL | Exercised; works with a limitation that matters |
| 👁 SEEN | Dialog or menu observed; function not run |
| 📄 DOC | Known only from menus, help or configuration |
| ⛔ BLOCKED | Cannot run on this machine, or deliberately not run for safety |

The menu inventory comes from the executable's form resources (**VERIFIED**) and includes entries that are hidden at run time.

## 1. Documents and windows

| Window | Purpose | Status |
|---|---|---|
| Main frame (MDI) | Up to 20 alignment documents; ReadMe states up to 20,000 sequences each (not tested at that limit) | 👁 / 📄 |
| Alignment document | Main editor | ✅ / ⚠️ |
| Single-sequence editor | Edit one sequence, its type, lock flag and GenBank text | 📄 |
| I-Edit text editor | Reports (restriction, matrices) and free text | ✅ |
| Trace (ABI/SCF) viewer | Chromatograms | ⚠️ |
| Vector map | Plasmid drawing | ⚠️ |
| Tree viewer | Internal display of imported trees | 📄 |
| Matrix plotter, graph windows | RNA matrices, protein profiles | 📄 |
| Graphic view / print preview | Shaded alignment figures | 📄 |

## 2. Editing and alignment document

| Function | Status | Note |
|---|---|---|
| Open FASTA | ✅ | IUPAC codes, lower case and gaps preserved |
| Save / Save As | ⚠️ | Ctrl+S overwrites the source without a prompt; first Save As of a FASTA source defaults to GenBank format |
| Select sequences / residues | ✅ | Title and box selection |
| Slide residues (drag) | ✅ | Undoable until the file is saved |
| Edit mode: type, insert, delete | ⚠️ | Works; does not update feature coordinates (critical, report 10 B-01) |
| Grab & Drag | 📄 | Not tested |
| Insert/delete gap by right click; all-other-sequences variants | 📄 | Not tested |
| Gap lock / unlock | ✅ | Lock state is stored in the characters: `-` locked, `~`/`.` unlocked |
| Degap | ✅ | Removes unlocked gaps only; undoable until save |
| Column anchors, masks, numbering mask | 📄 | Not tested |
| Sequence groups with synchronised editing | 📄 | Not tested |
| Undo / Redo | ⚠️ | 4 levels by default; **saving empties the history** |
| Cut/copy/paste of residues and whole sequences | 📄 | |
| Find / replace in sequences and titles; motif search | 📄 | |
| Select non-unique titles or sequences; rename-from-GenBank-field family | 📄 | |
| Sort (title, locus, accession, length, frequency, phylogeny …) | ✅ | Sort by title correct; undoable until save |
| Split window; hide columns; positional flags | 📄 | |
| Features: import from GenBank, annotate selection, edit/query | 📄 | GenBank features survive open/save (✅) |

## 3. Visualisation and shading

| Function | Status | Note |
|---|---|---|
| Residue colouring and colour tables | 👁 | Colour display observed |
| Identity/similarity shading with threshold; information-content shading; inverse views | 📄 | Not validated |
| Conservation plot against a reference row | 📄 | |
| Graphic view, RTF/bitmap/metafile export, printing | 📄 | |
| Sequence identity matrix | ✅ | matches ÷ columns not gapped in both; truncated to 3 decimals |
| Difference-count matrix; positional summaries; entropy plot; conserved regions | 📄 | |
| Consensus sequence | ✅ | Default IUPAC low-threshold consensus; undoable |
| Dot plot | 📄 | Help indicates a practical limit around 1,500–2,000 residues |

## 4. Alignment and search

| Function | Engine | Status | Note |
|---|---|---|---|
| Pairwise, global | Internal | ❌ | 3 of 7 test cases displayed a non-optimal alignment |
| Pairwise, ends slide | Internal | ✅ | 2 of 2 cases optimal |
| Identity/similarity of two sequences (separate menu item) | Internal | 📄 | Identity/similarity figures also appear in pairwise reports |
| Local (Smith–Waterman) alignment | — | none | Not offered |
| ClustalW multiple alignment | External 1.81 | ✅ | GUI result identical to command line |
| Remote ClustalW ("Lin Box") | External host | ⛔ | Hidden menu item |
| Local BLAST | External 2.2.10 | ⚠️ / ⛔ | Engine tested from command line; GUI run not performed (it writes `C:\Windows\ncbi.ini`) |
| Create local BLAST database | `btformatdb` | ✅ (CLI) | |
| NCBI BLAST over the Internet | `blastcl3` / web URLs | ⛔ | Not run: obsolete client, and queries would leave the machine |
| Translated / spliced alignment export (from CDS/exon features) | Internal | 📄 | |

## 5. Nucleic acid tools

| Function | Status | Note |
|---|---|---|
| Complement, reverse complement | ✅ | IUPAC-correct; undoable until save |
| DNA↔RNA | ✅ | DNA→RNA undoable until save; RNA→DNA undo not checked alone |
| Reverse (no complement), upper/lower case, random scramble | 📄 | |
| Translate frames 1–3 / selection | ✅ ⚠️ | 64/64 codons correct (table 1); any ambiguous codon becomes `X` |
| Permanent translate / reverse-translate; toggle translation | 📄 | |
| Six-frame translation; find ORF(s) | 📄 | Raw codon stretches only |
| Composition and mass | 📄 | |
| Restriction map | ✅ | 36/36 enzyme rows agreed with an independent calculation |
| Codon search; gap-to-minimise-stops | 📄 | |
| PCR primer analysis, Tm calculations, primer-pair mapping | 📄 | Not validated; treat values as unverified |

## 6. Protein tools

| Function | Status |
|---|---|
| Amino-acid composition | 📄 |
| Hydrophobicity profiles (Kyte–Doolittle, Eisenberg, Cornette, Parker, Boyko, Hopp–Woods), hydrophobic moment | 📄 |
| Helical wheel | 📄 |
| nnPredict, PROSITE, PSI/PHI-BLAST web links (hidden menu, old URLs) | 📄 |

All protein plots are internal and were **not** validated (**UNKNOWN** accuracy).

## 7. RNA comparative analysis

| Function | Method (from help) | Status |
|---|---|---|
| Covariation | Exact matching of column patterns | 📄 |
| Potential pairings | Exhaustive column-pair screening | 📄 |
| Mutual information; MI examiner | Column-pair mutual information | 📄 |
| Matrix plotter | Heat-map style viewer | 📄 |
| Structure masks; CT export; RNAMotif (hidden) | Annotation | 📄 |

BioEdit 7.2.5 has **no RNA folding or covariance-model engine**. ViennaRNA, Infernal or R-scape would be additions, not replacements of an existing feature.

## 8. Plasmid maps

| Function | Status | Note |
|---|---|---|
| Create plasmid from sequence | ⚠️ | Circle and ticks drawn; **GenBank features not imported**; title overlaps the circle |
| Manual features, positional marks, restriction sites, labels | 📄 | |
| Export image (bitmap, metafile) | 📄 | |
| Linear maps; sequence-linked editing | none | |

## 9. Chromatograms

| Function | Status | Note |
|---|---|---|
| Open ABIF | ✅ (synthetic) | Base calls correct |
| Raw channels (DATA 1–4) | ✅ (synthetic) | |
| Analysed channels (DATA 9–12) | ❓ inconclusive | View stayed blank with a synthetic file |
| Open SCF | ⚠️ (synthetic) | v3.00 failed with empty error dialogs; v2.00 loaded with an empty error dialog |
| Edit sequence copy and Save | ⚠️ | Original calls kept (PBAS2), but the input file is **overwritten in place** |
| Export trace values | ❌ | Access violation and a corrupt output file |
| Positional crosshair | ✅ | |
| Reverse-complement view | 📄 | |
| Batch ABI→SCF and raw export | 📄 | |
| Quality values, trimming, mixed-base calling, assembly from traces | none found | |

## 10. Phylogeny, assembly and external integration

| Function | Status |
|---|---|
| DNADist, Neighbor | ✅ (CLI) |
| Other PHYLIP, fastDNAml, ProML | 📄 |
| CAP contig assembly | ✅ (CLI): contig equalled the 1,200 bp source |
| TreeView launch | ⛔ not installed |
| Configure arbitrary external program | 📄 |
| Scripts (`Run Script`, hidden) | 📄 |

## 11. Web, retrieval and miscellaneous

| Function | Status | Note |
|---|---|---|
| Retrieve from GenBank/GenPept | ⛔ not run | Plain-HTTP endpoint in INI |
| Browser, bookmarks | 📄 | |
| Taxonomy mapping and taxonomy trees | 📄 | Uses 2013 snapshot tables |
| Binary/text/protein "encryption" and image-based encryption | 📄 | Unrelated to bioinformatics; **do not carry over** |
| Telnet client (hidden) | 📄 | Do not carry over |
| Residue sounds | 📄 | Accessibility aid for proof-reading; consider keeping as an option |

## 12. Advertised or implied, but not usable here

| Item | Reason |
|---|---|
| Import of EMBL and other ReadSeq formats | `readseq.exe` is 16-bit (**VERIFIED** failure for EMBL) |
| In-program help | WinHelp (**INFERRED**) |
| Tree viewing through TreeView | Not installed; bundled installer is old |
| Internet BLAST | Legacy client and URLs (**INFERRED**; not run) |
| Local BLAST without administrator-level setup | `ncbi.ini` in `C:\Windows` (**VERIFIED** requirement) |

## 13. Typical user workflows (reconstructed from menus and help; INFERRED)

```mermaid
flowchart TD
  A[Collect sequences<br/>FASTA / GenBank / retrieval] --> B[Clean titles, sort, remove duplicates]
  B --> C[ClustalW alignment]
  C --> D[Manual correction<br/>slide, gaps, locks, groups]
  D --> E[Shading, consensus, identity matrix]
  E --> F[Export figure or file]
  D --> G[PHYLIP distance / tree]
  A --> H[BLAST local or NCBI]
  I[Sanger trace] --> J[Inspect and correct calls] --> A
  K[Cloning construct] --> L[Restriction map] --> M[Plasmid drawing]
```

| Workflow | Weakest link observed |
|---|---|
| Align → hand-correct | Undo history lost on save; gap character doubles as lock state |
| Annotated sequence editing | Feature coordinates not updated |
| Trace correction | In-place overwrite; export crash |
| Cloning | Plasmid map ignores existing annotation |
| Database search | Obsolete engines, setup friction |

## 14. Coverage statement

Roughly the central editing, transformation, translation, restriction, pairwise, ClustalW, format, trace and performance paths were exercised. Items marked 📄 were **not** tested and no claim is made about their correctness. The successor's requirements for them should be confirmed with users before being built (**RECOMMENDATION**).
