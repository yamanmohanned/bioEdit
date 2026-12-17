# 06 — File Format Compatibility

Subject: BioEdit 7.2.5.0. Date: 2026-12-05. Evidence: `testdata/formats_*`, `evidence/gui_outputs/`, report 07. "Tested" means a synthetic file was opened and/or saved and the bytes were inspected.

## 1. What the application offers

**Save As types observed:** GenBank, PHYLIP 4, PHYLIP 3.2, NBRF/PIR, FASTA, text, BioEdit project (versions 7, 6, 5), XML.
**Open filter:** GenBank, FASTA, NBRF/PIR, PHYLIP, text/RTF, plasmid `.pmd`, BioEdit `.bio`, Clustal, ABI, GCG.
**Through external ReadSeq (help/ReadMe):** IG, EMBL, GCG, DNAStrider, Fitch, Zuker/Olsen, raw, PIR/CODATA, MSF, ASN.1, NEXUS.

## 2. Matrix

✔ yes · ✖ no · ◐ partial · ? not established. **T** = tested here; **D** = documented or observed dialog only.

| Format | Import | Export | Annotations kept | Metadata kept | Multi-sequence | Lossy / risk | External utility | Basis |
|---|---|---|---|---|---|---|---|---|
| FASTA | ✔ | ✔ | n/a | ◐ header line only | ✔ | Unlocked gaps written as `~` | No | T |
| GenBank | ✔ | ✔ | ✔ on plain round trip; **✖ coordinates not updated after edits** | ◐ DBLINK lost; non-standard `TITLE` added | ✔ | **High** after editing | No | T |
| NBRF/PIR | ✔ | ✔ | n/a | **✖ descriptions replaced** | ✔ | High for metadata | No | T |
| PHYLIP 4 | ✔ | ✔ | ✖ | ✖ | ✔ | **Names cut to 10 characters, duplicates produced, short rows padded** | No | T |
| PHYLIP 3.2 | D | D | ✖ | ✖ | ✔ | As above (INFERRED) | No | D |
| Clustal `.aln` | ✔ | ✖ not offered | ✖ | ◐ names kept; consensus line becomes a separate row, excluded from FASTA export with a warning | ✔ | Moderate | No | T |
| EMBL | **✖ fails** | ✖ | ✖ | ✖ | ? | — | ReadSeq (16-bit, cannot run) | T |
| GCG | D read-only | ✖ | ? | ? | ? | ? | Native filter / ReadSeq | D |
| MSF | ✖ expected | ✖ | ✖ | ✖ | ? | — | ReadSeq (INFERRED failure) | D |
| NEXUS, IG, DNAStrider, Fitch, Zuker, ASN.1, raw, CODATA | ✖ expected | ✖ | ✖ | ✖ | ? | — | ReadSeq (INFERRED failure) | D |
| ABIF `.ab1/.abi` | ✔ | ◐ saves edited calls into the file; text/FASTA export | n/a | File info viewable | Single trace | **Overwrites original** | No | T (synthetic) |
| SCF 2.00 | ◐ loads with error dialog | ✔ batch ABI→SCF (D) | n/a | ? | Single | ? | No | T (synthetic) |
| SCF 3.00 | **✖** | — | — | — | — | — | No | T (synthetic) |
| BioEdit `.bio` | ✔ | ✔ | ✔ annotations, groups, locks, anchors, trees (help) | ✔ | ✔ | Proprietary, undocumented | No | D |
| XML | ? | D | ? | ? | ✔ | Unknown schema | No | D |
| Plasmid `.pmd` | D | D | Drawing only | ? | n/a | Proprietary | No | D |

## 3. Test details

| Test | Input | Outcome |
|---|---|---|
| T-IO-01 | FASTA with IUPAC, lower case, `- ~ .` | Preserved exactly |
| T-IO-03 | Reverse complement twice, save | Byte-identical to input |
| FASTA, Unix line ends | — | Opens correctly |
| FASTA, odd symbols `* ? ! 1 2 3 X J O Z` | — | Accepted without any validation warning; spaces dropped; an empty record is kept |
| T-GB-01 | Circular GenBank with `join`, `complement`, origin-spanning and partial features | Topology, features, qualifiers, comments, reference preserved; title taken from DEFINITION; **`DBLINK` dropped**; added `TITLE` line; blank line after `ORIGIN` |
| T-GB-02 | Delete one base, save | **Annotation corruption** (report 03 §2.2) |
| T-FM-01 | EMBL | "Unknown file format"; Windows refuses the 16-bit converter |
| T-FM-02 | Clustal | Names and gaps correct |
| T-FM-03/04 | NBRF with two records | Loads; re-save replaces "first protein description" with `PROT1  20 aa` |
| T-FM-05 | FASTA with a long `gi\|…` header and two records named `dup`, saved as PHYLIP 4 | First name becomes `gi\|123456\|`; duplicate names written; shorter rows padded with `-` |

## 4. Where information is lost

```mermaid
flowchart LR
  GB[GenBank in memory] -->|save GenBank| G2["loses DBLINK"]
  GB -->|save FASTA| F["loses all features and metadata"]
  GB -->|save PHYLIP| P["loses features, truncates names"]
  PIR[NBRF in] -->|save NBRF| P2["loses descriptions"]
  EMBL[EMBL in] -->|needs 16-bit ReadSeq| X["cannot load"]
  AB1[ABI in] -->|edit + save| O["original file overwritten"]
```

## 5. Requirements for the successor (RECOMMENDATION)

1. **Never write over an imported file.** Export always creates a new file, with confirmation if the target exists.
2. Keep the original bytes and their SHA-256 in the project.
3. Preserve unknown fields verbatim so a round trip is lossless, including `DBLINK`, structured comments and unrecognised qualifiers.
4. Before any lossy export, list exactly what will be lost and how names will change; require a unique, reversible name map.
5. Recompute `LOCUS` length and feature locations through one coordinate engine; refuse to write a record with an out-of-range location.
6. Read natively: FASTA/FASTQ, GenBank, EMBL, GFF3, Clustal, Stockholm, MSF, NEXUS, PHYLIP (strict and relaxed), NBRF/PIR, ABIF, SCF, and `.bio` (compatibility, read-only).
7. Use maintained parsers where licences allow, for example [Biopython](https://biopython.org/) 1.88 (Biopython License / BSD-3), and test every format with a round-trip corpus.
8. `.bio` import needs a clean-room description of the format derived from files the user owns. Whether that is practical is **UNKNOWN**; no `.bio` file was analysed in this audit.

## 6. Interoperability test corpus to build

| Corpus item | Why |
|---|---|
| Real GenBank records with `join`, `order`, `complement`, fuzzy ends, circular origin-spanning features | Coordinate correctness |
| EMBL and GFF3 equivalents of the same records | Cross-format agreement |
| Alignments with duplicate and very long names | Name mapping |
| IUPAC, lower case, selenocysteine, `J`, `*` | Alphabet validation |
| ABIF from several instrument models and independent SCF files | Trace parsing (synthetic files are not enough) |
| The user's own `.bio` projects, with permission | Migration |
