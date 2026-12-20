# Scientific validation

Each computation below states its definition in the result shown to the person, is bound to a revision and an input digest, and was checked against something
that does not share its code. Where no independent check exists, that is said.

| Computation | Definition (as shown) | Independent check | Not checked |
| --- | --- | --- | --- |
| Coordinate mapping (alignment column to ungapped position) | one-based, gaps do not count | expected values from the fixture's construction and from a separate parse of the real KAT file | |
| Composition, GC% | GC = (G + C) / (A + C + G + T/U); ambiguity codes and gaps leave numerator and denominator | hand-computed rows in `analysis.test.ts` and `e2e/analysis.e2e.ts` | |
| Pairwise identity of aligned rows | three stated denominators (columns both rows have a residue; residues of the shorter row; columns where either has a residue) | hand-computed | agreement with other programs' identity (their denominators differ and are rarely stated) |
| Column conservation, entropy, consensus | share of the most frequent residue; Shannon entropy in bits; consensus with threshold, gap share and IUPAC resolution, never written back | hand-computed | agreement with another consensus tool |
| Translation, ORFs | NCBI genetic codes 1, 2, 4, 11; ambiguity resolved only when every expansion agrees, otherwise X | codon translation for all 3,375 IUPAC triples under each of the 4 tables equals Biopython 1.89 (a group letter B, Z, J from Biopython is X here by design); start codons are NCBI start codons; hand-computed ORF and strand cases (`oracle/codon_oracle.{py,json}`) | ORF finding itself (start-to-stop scan, reverse strand coordinates) has hand-computed cases only, no external tool; other genetic codes |
| Residue groups (purine/pyrimidine, strong/weak, amino/keto; side-chain chemistry, hydropathy, charge) | a symbol is in a group only when every residue it can stand for is in it; counts are of symbols without gaps | Biopython 1.89: the nucleotide groups equal the residue sets of the codes R, Y, S, W, M, K (DNA and RNA tables); hydropathy follows its Kyte-Doolittle values (tryptophan the named exception); charge follows its side-chain pKa values; the group of every symbol and the counts of 300 random rows equal a separate Python script (`oracle/residue_groups_oracle.py`) | the seven side-chain chemistry classes (no Biopython table, only checked to split the twenty residues); the placing of histidine and tryptophan is a convention that published schemes do not share |
| Pairwise alignment (Needleman-Wunsch, Smith-Waterman, affine Gotoh) | score = matches and mismatches minus open + (k - 1) x extend | exhaustive enumeration of all alignments (300 global + 150 local random pairs), plus hand cases | tie-break order is fixed and stated; several optimal alignments can exist |
| Centre-star MSA | heuristic; centre = best total score (up to 12 sequences) else longest | property checks (ungapped rows equal inputs, one width, order, case) | **no claim of an optimal or biologically validated alignment** |
| MAFFT MSA | MAFFT `--auto --preservecase`, one thread | the output must reproduce every input after gap removal (checked on every run) | alignment quality is MAFFT's; it is not independently scored here |
| SCF reading | format description; hand-computed v3 decoding | none (no independent reader or real file available) | real SCF files; v3 delta decoding unconfirmed on instrument output |
| ABIF reading | bytes to bases, quality, peaks, channels | Biopython 1.89 digests on 4 instrument files and 3 edge files | files from instruments not in that set |
| FASTQ reading | strict four-line and wrapped records | Biopython 1.89 on 37 valid and 22 invalid files | Solexa-scale quality; paired files; compressed files |
| Clustal, PHYLIP, Stockholm, NEXUS reading | records as written | Biopython 1.89 AlignIO on 55 files | MSF; very large alignments |

The Biopython oracle scripts and their JSON output are in `packages/adapters/test/oracle/` and `packages/domain/test/oracle/` (codon translation, motif search, residue groups). The Biopython test files are not stored in this repository (Biopython License);
see `real-data-validation.md` for how to fetch them.
