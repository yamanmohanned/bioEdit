# 01 — BioEdit Environment and Discovery

| | |
|---|---|
| Report date | 2026-12-05 |
| Subject | BioEdit **7.2.5.0**, installed at `C:\BioEdit` |
| Scope | Analysis, research and planning only. No replacement software was built. |
| Method | Read-only inspection of the installation; all execution done on a copy in `E:\BioEditAnalysis\sandbox\BioEdit` |

## Evidence classes used in all reports

| Tag | Meaning |
|---|---|
| **VERIFIED** | Confirmed from files, binary inspection or a controlled test with an independent check |
| **OBSERVED** | Seen while the application ran |
| **INFERRED** | Engineering conclusion supported by evidence, not directly tested |
| **UNKNOWN** | Not established |
| **RECOMMENDATION** | Proposed improvement |

Findings apply to 7.2.5 only. **It is not the newest BioEdit.** The author's site lists version 7.7.1.0, page last updated 2021-05-10 ([BioEdit site](https://thalljiscience.github.io/)). 7.7.1 was not downloaded or tested, so whether any defect reported here persists there is **UNKNOWN**.

## 1. Application identity

| Item | Value | Class |
|---|---|---|
| Name / description | BioEdit — "BioEdit Sequence Alignment Editor" | VERIFIED (version resource) |
| Version | 7.2.5.0 | VERIFIED (version resource, registry) |
| Developer | Tom Hall; copyright 1997–2013 | VERIFIED |
| Registry publisher | Tom Hall; product code `{AF6D9313-E338-48F0-9B0C-7DE20EDB99CF}` (HKLM, WOW6432Node uninstall key) | VERIFIED |
| Installer type | Windows Installer (MSI); registry InstallDate 2026-11-24 | VERIFIED |
| Origin of the installer file | Which download site or media was used | UNKNOWN |
| Install location | `C:\BioEdit` | VERIFIED |
| Executable | `C:\BioEdit\BioEdit.exe`, 6,366,208 bytes, file date 2013-12-11 | VERIFIED |
| SHA-256 | `F339B74AC9B802A113DE78ACDB00094719CEDB2A02D19EAAA55C7F7A35CEF066` | VERIFIED |
| Authenticode signature | None | VERIFIED |
| Binary format | PE32 (32-bit x86), GUI subsystem, linker 5.0 (Borland toolchain) | VERIFIED |
| UI framework | Borland VCL forms (`TPF0` resources) | VERIFIED (resources); Borland C++ Builder is INFERRED |
| Exploit mitigations | Neither ASLR nor DEP flag set | VERIFIED |
| Large address aware | Not set, so user address space is limited to 2 GB | VERIFIED flag; limit INFERRED |
| Source code | Not present in the installation; not offered on the author's site | VERIFIED / OBSERVED |
| File associations | `.bio .fas .fasta .gb .abi .ab1 .aln .phy .pir` (not `.scf`) | VERIFIED |
| Registry settings | No BioEdit preference keys; settings live in INI files | VERIFIED |
| Maintenance | The bundled ReadMe and the author's site describe the program as no longer regularly maintained | VERIFIED |

## 2. License and legal position

Source: `C:\BioEdit\LICENSE.TXT` (**VERIFIED**; paraphrased). This is an engineering reading, not legal advice.

- Free of charge. It may not be distributed for money by anyone.
- It may be redistributed free only with the original files unaltered.
- Programs in `apps\` belong to their own authors; redistributing them may need their permission.
- No warranty of any kind.

| Third-party component | Rights holder / note | Consequence for a successor |
|---|---|---|
| ClustalW 1.81 | Original ClustalW authors; this old build has its own terms | Do not ship this binary. Use a currently licensed aligner (report 12) |
| NCBI legacy BLAST (`btblastall`, `btformatdb`, `blastcl3`, `blastcli`) | NCBI (US government software per the BioEdit license) | Replace with BLAST+; check NCBI's current notice before bundling |
| PHYLIP executables | J. Felsenstein; distribution conditions apply | Integrate as a user-installed tool or replace |
| CAP, fastDNAml, ReadSeq, TreeView | Separate authors | Same; TreeView is shipped as its own installer at its author's request (`TreeView.txt`) |
| `tables\enzyme.tab` | REBASE data, © R. J. Roberts, 2002 | Obtain current data directly from REBASE and check its terms (not verified in this audit) |

**Clean-room rules for the successor (RECOMMENDATION)**

1. Permitted inputs: black-box behaviour, published algorithms, public file-format specifications, independently written tests.
2. Not permitted without written permission: copying BioEdit's help text, icons, sounds, artwork, bundled sample files or tables; decompiling to reproduce code; using the name "BioEdit" for the new product.
3. This audit parsed form resources (menu captions) and extracted help text to temporary files **for analysis only**. Neither belongs in a deliverable or a successor code base.

## 3. Documentation and help resources

| Resource | Content | Note |
|---|---|---|
| `ReadMe.txt` (72,780 bytes) | Features, limits, accessory credits | Several statements disagree with the shipped binaries (section 7) |
| `help\BIOEDIT.HLP` (14.9 MB), `.cnt`, `.fts` | Main manual | WinHelp format; topics titled for versions 5.0.0 / 7.0.0. Windows 10 ships only a stub for `.hlp` ([Microsoft support 917607](https://support.microsoft.com/help/917607)). Not launched here, so in-app Help behaviour is INFERRED broken |
| `apps\*.doc`, `*.txt` | PHYLIP 3.5c, CAP, fastDNAml, ClustalW, BLAST, ReadSeq notes | Plain text |
| `apps\Local_BLAST_note.txt` | `C:\Windows\ncbi.ini` requirement | See section 8 |
| [Author site](https://thalljiscience.github.io/) and [change log](https://thalljiscience.github.io/changes.html) | Downloads, limitations, change history up to the 7.2.6 entry (log header 7.2.6.1, 2017-06-25) | Changes for 7.7.x are not listed there |

## 4. Test host

| Item | Value |
|---|---|
| OS | Windows 10 Enterprise 10.0.19045, x64, en-US |
| CPU | Intel Core i7-4800MQ, 4 cores / 8 threads, 2.7 GHz |
| RAM | 15.65 GB |
| GPU | NVIDIA Quadro K3100M + Intel HD Graphics 4600 |
| Display | 1920×1080, 96 DPI |
| Disks | C: only **1.1 GB free** (relevant: BioEdit writes temp files inside its install folder); E: 45.7 GB free |
| Tools available | Python 3.12.7 (numpy, pefile, pillow, scikit-learn; no Biopython), git, Node, .NET, Docker, WSL Ubuntu 24.04 without bioinformatics packages |
| Not available | Java, Perl, gcc; no modern aligner, BLAST+ or EMBOSS (none was downloaded) |

## 5. Runtime dependencies and compatibility

| Dependency or constraint | Detail | Class |
|---|---|---|
| Windows DLLs imported | ADVAPI32, KERNEL32, MPR, VERSION, WSOCK32, WINSPOOL, COMCTL32, COMDLG32, GDI32, SHELL32, USER32, WINMM, OLE32, OLEAUT32 | VERIFIED |
| .NET / Java / Python runtime | Not required by the main executable | VERIFIED imports |
| Java | `ReadSeqv202.zip` is bundled but needs Java, which is absent | VERIFIED |
| Internet Explorer ActiveX | An embedded IE browser window exists in the forms | VERIFIED resource; behaviour not tested |
| WinHelp | Required for in-app help | INFERRED broken on this OS |
| 16-bit programs | `apps\readseq.exe` and `apps\DOS4GW.EXE` **cannot start on x64 Windows** (WinError 216) | VERIFIED |
| `C:\Windows\ncbi.ini` | Local BLAST reads and rewrites it; needs write access to `C:\Windows` unless disabled. Absent on this machine | VERIFIED note and absence |
| Write access to install folder | `Temp\` and `database\` default to subfolders of the install directory | VERIFIED (`BioEdit.ini`) |
| 256-colour display warning | The plasmid window still asks the user to switch Windows to 16-bit / 256 colours | OBSERVED |
| Network | Old `http://` URLs. NCBI has required HTTPS since 2016 ([NCBI guidance](https://www.ncbi.nlm.nih.gov/home/develop/https-guidance/)) | VERIFIED URLs; failure INFERRED (no network call was made from BioEdit) |
| TreeView | Not installed; accessory configs point to `C:\Program Files\Rod Page\TreeView\treev32.exe` | VERIFIED |

## 6. Installation inventory

112 files, 40,180,515 bytes. Full hash list: `evidence/baseline_sha256_BioEdit_install.csv`.

| Folder | Files | Contents |
|---|---|---|
| root | 7 | `BioEdit.exe`, `BioEdit.ini`, `LICENSE.TXT`, `ReadMe.txt`, `ReadSeqv202.zip`, `TreeView.txt`, `treev32.zip` |
| `apps\` | 46 | Accessory executables, their documentation, `accApp.ini`, `accApp.def`, `ncbi_presets.ini`, `bookmark.txt` |
| `help\` | 3 | WinHelp files |
| `sounds\` | 28 | WAV files named by residue letter, gap and unknown |
| `tables\` | 28 | Matrices, colour tables, genetic codes, codon usage, enzymes, taxonomy |
| `database\` | 0 | **No BLAST databases shipped or created** |
| `Temp\` | 0 | Working folder |

### 6.1 Executables

| File (`apps\` unless noted) | Format / build date | Identified version | Status on this machine |
|---|---|---|---|
| `BioEdit.exe` (root) | PE x86 GUI, 2013-12 | 7.2.5.0 | Runs (tested from sandbox copy) |
| `clustalw.exe` | PE x86 console, 2013-01 stamp | **CLUSTAL W 1.81** | Runs; tested |
| `btblastall.exe`, `btformatdb.exe` | PE x86, 2005-01 | **BLAST 2.2.10** | Run; tested from command line only |
| `blastcl3.exe` | PE x86, 2000-01 | Legacy network client | Not run (obsolete service client) |
| `blastcli.exe` | PE x86 GUI | Legacy BLAST client | Not run |
| `dnadist.exe` | PE x86, 2001-08 | **PHYLIP 3.6a2.1** | Runs; tested |
| `NEIGHBOR.EXE` | PE x86, 2001-08 | PHYLIP | Runs; tested |
| `DNAMLK`, `DNAPARS`, `dnaml`, `Fitch`, `KITSCH`, `PROTDIST`, `PROTPARS`, `proml`, `promlk` | PE x86, 2001-08 | PHYLIP | Present; not executed |
| `cap.EXE` | PE x86 console | CAP (contig assembly) | Runs; tested |
| `fastdnaml.EXE`, `protml.exe`, `njdist.exe` | PE x86, 1996–2001 | fastDNAml / MOLPHY-style tools | Present; not executed |
| `IdPlot.exe` | PE x86, 1999 | Identity plotter | Present; not executed |
| `clipIt.exe` | PE x86, 2004 | Clipboard utility (INFERRED from name) | Not executed |
| `readseq.exe` | **16-bit DOS** | ReadSeq | **Cannot run** |
| `DOS4GW.EXE` | **DOS extender** | — | **Cannot run** |

### 6.2 Data tables

| File(s) | Purpose | Version / age |
|---|---|---|
| `BLOSUM62`, `PAM40/80/120`, `Pam250`, `dayhoff`, `gonnet`, `IDENTIFY`, `match` | Substitution matrices | 1997–1998 files |
| `enzyme.tab` | Restriction enzymes, GCG format | **REBASE version 211, 2002-10-30** |
| `gencodes.tab` | Genetic codes 1–6, 9–16, 21–23 | 2001; NCBI has since added tables (background knowledge, not re-checked) |
| `codon.tab` | *E. coli* codon usage, 681 genes, GenBank release 63 | About 1990 |
| `*Coloring.tab`, `color.tab`, `defcolor.tab` | Colour schemes | 1999–2003 |
| `chao_fasman.tab`, `kyteDoolittle.tab`, `elementdata.ini` | Protein and mass constants | |
| `Bacterial_phylogeny.tab`, `Viral_Phylogeny.tab` | Taxonomy mapping | 2013 snapshot |
| `SEQCODE.VAL`, `GC.VAL` | NCBI toolkit code tables | 2001 |

## 7. Documentation versus shipped binaries

| Statement in documentation or config | What is shipped | Impact |
|---|---|---|
| ReadMe refers to ClustalW 1.4 | 1.81 | Users cannot cite the right version from the documentation |
| Help describes BLAST 2.0.3 | 2.2.10 | Same |
| Accessory descriptions say PHYLIP 3.5c | `dnadist` reports 3.6a2.1 | Same; methods sections written from the UI would be wrong |
| Help mentions a 1998 REBASE release | `enzyme.tab` is REBASE 211 (2002) | Same |

**RECOMMENDATION:** the successor must read each tool's version from the tool itself and store it with every result.

## 8. Configuration

### 8.1 `BioEdit.ini` (selected; **VERIFIED**)

| Area | Settings |
|---|---|
| Directories | Temp `<BioEdit>\Temp`; BLAST databases `<BioEdit>\database` |
| Display | Courier New 11; spacing 0.85; sequence-position tooltip on; similarity matrix BLOSUM62; identity/similarity cut-off 100 |
| Edit mode | Select/Slide; overwrite mode flag 1 |
| History | **number of undo levels = 4** |
| Export | FASTA 60 characters per line; GenBank blocks of 10; UNIX line ends for GenBank, not for FASTA |
| Pairwise alignment | Protein gap open 8 / extend 2; nucleotide 3 / 1; match 2; mismatch penalty 1 |
| ORF search | Start ATG; stops UGA, UAA, UAG; minimum 50 |
| Calculations | Character sets for nucleotide and protein statistics (nucleotide set is the whole alphabet A–Z) |
| Genetic code | Option "use translation table 4 based on sequence title" = 1 |
| Web | NCBI efetch URL over plain `http`; browser setting Internet Explorer |

The automatic genetic-code switch based on a sequence **title** deserves care: a title can silently change translation (**INFERRED**; the trigger condition was not tested).

### 8.2 Accessory applications (`apps\accApp.ini`)

17 entries, all pointing at executables that exist (**VERIFIED**):
Protdist; FastDNAml; DNAmlk; DNAdist; Kitsch; Fitch; Protpars; CAP; Neighbor; DNAdist→Neighbor (plus its link entry); Protdist→Fitch (plus link); Protdist→Neighbor; DNAPars; DNAml; ProML.

PHYLIP menu programs are driven by writing answers to standard input (for example `apps\phylip.map`), so the user cannot change most PHYLIP options from the menu (**INFERRED** from configuration).

### 8.3 `apps\ncbi_presets.ini` and bookmarks

- Web-BLAST preset URLs use the pre-2007 style `http://…/Blast.cgi` parameters.
- **Defect (VERIFIED):** the preset named "Translated query vs. protein database (blastx)" contains `PROGRAM=tblastn`.
- `bookmark.txt` links to many hosts from around 2000 (link health not checked).

## 9. Component map

```mermaid
flowchart LR
  U[User] --> GUI["BioEdit.exe<br/>VCL, 32-bit"]
  GUI --> INI[(BioEdit.ini<br/>accApp.ini)]
  GUI --> TAB[(tables: matrices,<br/>enzymes, codes)]
  GUI --> TMP[(Temp inside<br/>install folder)]
  GUI -->|spawns| CW[clustalw 1.81]
  GUI -->|spawns| BL["BLAST 2.2.10"]
  BL -.reads and rewrites.-> NI["C:\Windows\ncbi.ini"]
  GUI -->|stdin scripts| PH[PHYLIP, CAP, fastDNAml]
  GUI -.EMBL and other imports.-> RS["readseq.exe<br/>16-bit: fails"]
  GUI -.HTTP.-> NCBI[(NCBI web)]
  GUI -.optional.-> TV[TreeView: not installed]
  GUI -.F1.-> HLP["WinHelp .HLP"]
```

## 10. Installed versus merely referenced

| Installed and usable | Installed but unusable here | Referenced but not installed |
|---|---|---|
| ClustalW 1.81, BLAST 2.2.10 executables, PHYLIP, CAP, fastDNAml, matrices, enzyme table | `readseq.exe`, `DOS4GW.EXE`, `.HLP` help (INFERRED), Java ReadSeq (no Java) | TreeView (installer zip only), BLAST databases, `ncbi.ini`, remote ClustalW host (hidden menu, default `10.1.3.38`), RNAMotif (hidden menu) |

## 11. Integrity of the reference installation

- A SHA-256 baseline of all 112 files was taken before testing.
- All launches used the sandbox copy. The installed program was never started by the audit; the user's own running window was closed once, with the user's permission, because it prevented the sandbox copy from showing its menus.
- The installation was re-verified unchanged after testing; the final re-check is recorded in `FINAL_ENGINEERING_AND_RESEARCH_RECOMMENDATION.md`.

## 12. References

- BioEdit author site and change log: <https://thalljiscience.github.io/>, <https://thalljiscience.github.io/changes.html> (read 2026-12-05)
- Microsoft, Windows Help not supported: <https://support.microsoft.com/help/917607>
- NCBI HTTPS transition: <https://www.ncbi.nlm.nih.gov/home/develop/https-guidance/>
- Local files: `LICENSE.TXT`, `ReadMe.txt`, `BioEdit.ini`, `apps\accApp.ini`, `apps\ncbi_presets.ini`, `apps\Local_BLAST_note.txt`, `tables\enzyme.tab`
