/**
 * Where a function that a person knows from BioEdit is found in Sequence Studio.
 *
 * The functions are those named in the project's own inventory of BioEdit 7.2.5 (bioedit_modernization_research/
 * 02_BIOEDIT_FUNCTIONAL_INVENTORY.md, sections 2 to 5 and 9), worded as there. No BioEdit menu text is copied.
 *
 * What a row says and does not say:
 *  - It says that Sequence Studio has a function of that name and where it is. It does NOT say that the result equals BioEdit's:
 *    the two programs were not compared, except where the inventory itself marks a BioEdit function as exercised.
 *  - `differs` says in one line what is done another way, where that is known from the inventory or from this program.
 *  - A function that has no row here is in LEFT_OUT, with the reason. The test fails when a function is in neither list.
 */

export type MapKind = 'command' | 'gesture' | 'not-offered';

export interface MapRow {
  /** The group of the inventory: its section title. */
  group: string;
  /** The function, worded as in the inventory. */
  bioedit: string;
  kind: MapKind;
  /** The id of the command (command search, shortcut list) that does it or opens the place where it is done. Null unless kind is "command". */
  command: string | null;
  /** In words: where to find it, or what to do (a gesture), or why it is not offered. */
  where: string;
  /** What is done another way than the inventory describes for BioEdit, or null. */
  differs: string | null;
}

const EDIT = 'Editing and the alignment document';
const VIEW = 'Visualisation and shading';
const ALIGN = 'Alignment and search';
const NUC = 'Nucleic acid tools';
const TRACE = 'Chromatograms';

export const BIOEDIT_MAP: readonly MapRow[] = [
  { group: EDIT, bioedit: 'Open FASTA', kind: 'command', command: 'open', where: 'Open a file (Ctrl+O) or drop files on the window. An import preview shows what was found before anything is stored.', differs: null },
  { group: EDIT, bioedit: 'Save / Save As', kind: 'command', command: 'export', where: 'A case is kept as you work. Export writes a new file in the format you choose (the Export commands in the command search); Export a copy of the original gives back the file you opened.', differs: 'No command overwrites the file you opened. The inventory records that BioEdit saves over its source without asking.' },
  { group: EDIT, bioedit: 'Select sequences / residues', kind: 'gesture', command: null, where: 'Click a cell or a record name. Shift + Left / Right extends the selection along the row; Shift + Up / Down grows a block of rows.', differs: null },
  { group: EDIT, bioedit: 'Slide residues (drag)', kind: 'command', command: 'slide-right', where: 'Alt + Shift + Right (and Left) slides the selected symbols one column through gap space; symbols are never passed over.', differs: 'By key, one column at a time. Residues are not dragged with the mouse.' },
  { group: EDIT, bioedit: 'Edit mode: type, insert, delete', kind: 'command', command: 'mode-quick', where: 'Quick edit (Ctrl+Alt+E): a typed symbol replaces the selected one; Space puts a gap before it; Delete shows the effect and Enter applies it. Every change is one revision.', differs: 'Feature positions follow an edit; the inventory records that they do not in BioEdit.' },
  { group: EDIT, bioedit: 'Grab & Drag', kind: 'not-offered', command: null, where: 'Not offered. A record can be dragged to another row in Quick edit; symbols cannot be dragged.', differs: null },
  { group: EDIT, bioedit: 'Insert/delete gap by right click; all-other-sequences variants', kind: 'command', command: 'insert-gaps', where: 'Insert gaps at the selection (in every selected row) and Close the gaps under the selection (in every selected row), from the Gaps commands or Space. The effect is shown first.', differs: 'There is no right-click menu for this, and no variant that acts on the rows that are not selected.' },
  { group: EDIT, bioedit: 'Gap lock / unlock', kind: 'command', command: 'protect-lock', where: 'Lock the selected range (Ctrl+Alt+L), or mark it as caution.', differs: 'A lock is stored apart from the text, so a gap is always "-" (the inventory records that BioEdit keeps the lock in the gap character). A lock covers a range of any symbols.' },
  { group: EDIT, bioedit: 'Degap', kind: 'command', command: 'gaps-copy', where: 'Make an unaligned copy without gaps… makes a new case; Remove all-gap columns… is a separate command.', differs: 'It makes a copy; the aligned case is not changed.' },
  { group: EDIT, bioedit: 'Column anchors, masks, numbering mask', kind: 'not-offered', command: null, where: 'Not offered. Bookmarks (Ctrl+B) mark places and stay on the same symbol through edits.', differs: null },
  { group: EDIT, bioedit: 'Sequence groups with synchronised editing', kind: 'not-offered', command: null, where: 'Not offered. Rows can be hidden, filtered and pinned, and a block of selected rows can be edited together, but there are no named groups.', differs: null },
  { group: EDIT, bioedit: 'Undo / Redo', kind: 'command', command: 'undo', where: 'Undo (Ctrl+Z) and Redo (Ctrl+Y); Show history (Ctrl+H) lists the revisions.', differs: 'The history is stored with the case and is kept when the case is closed; there is no Save that empties it (the inventory records that saving does in BioEdit).' },
  { group: EDIT, bioedit: 'Cut/copy/paste of residues and whole sequences', kind: 'gesture', command: null, where: 'Ctrl+C copies the selected block (Ctrl+Shift+C with the record names). Ctrl+V pastes rows of symbols after showing the effect; Ctrl+Shift+V inserts them as rows. There is no Cut: Delete is a separate step.', differs: null },
  { group: EDIT, bioedit: 'Find / replace in sequences and titles; motif search', kind: 'command', command: 'search', where: 'Find (Ctrl+F) searches symbols or record names. Find and replace (Ctrl+Alt+H) and Find a motif with IUPAC codes (Ctrl+Alt+F) work on symbols.', differs: 'A replacement is previewed with every place it changes and written as one revision. Record names are changed with Paste names onto the records….' },
  { group: EDIT, bioedit: 'Select non-unique titles or sequences; rename-from-GenBank-field family', kind: 'command', command: 'run-checks', where: 'Review places in this case… lists records that have the same name, names with stray spaces, ambiguity codes and bookmarks that lost their place.', differs: 'It lists; it does not select. Identical sequences are not looked for, and a name is not built from a GenBank field.' },
  { group: EDIT, bioedit: 'Sort (title, locus, accession, length, frequency, phylogeny …)', kind: 'command', command: 'sort-rows', where: 'Sort rows… by name, order in the file, length, share of gaps, ambiguity codes or identity to the reference record.', differs: 'Locus, accession, frequency and tree order are not offered. Sorting is one revision and Undo puts the order back.' },
  { group: EDIT, bioedit: 'Split window; hide columns; positional flags', kind: 'command', command: 'toggle-split', where: 'Show or hide the second view of the grid (Ctrl+Alt+Y). Bookmarks (Ctrl+B) are the positional marks.', differs: 'Rows can be hidden (Hide the selected rows); columns cannot.' },
  { group: EDIT, bioedit: 'Features: import from GenBank, annotate selection, edit/query', kind: 'command', command: 'features', where: 'Annotated features and attached GFF3 files (Ctrl+Alt+G); Add a feature at the selection… (Ctrl+Alt+N); Edit the feature at the selection… (Ctrl+Alt+I). GenBank, EMBL and GFF3 features are read when a file is opened.', differs: 'Feature positions follow edits.' },

  { group: VIEW, bioedit: 'Residue colouring and colour tables', kind: 'command', command: 'residue-groups', where: 'Settings (the gear) → Symbol colours: Standard or Colour-blind safe. Residue groups (Ctrl+Alt+Q) tints residues by what they have in common.', differs: 'Two palettes; colour tables cannot be edited.' },
  { group: VIEW, bioedit: 'Identity/similarity shading with threshold; information-content shading; inverse views', kind: 'command', command: 'next-diff', where: 'Next difference from the reference row (F7) and Previous (Shift+F7) step through the differences; the Compare with the original strip shows original and current rows.', differs: 'Shading of every residue by identity with a threshold, information-content shading and inverse views are not offered.' },
  { group: VIEW, bioedit: 'Conservation plot against a reference row', kind: 'command', command: 'analysis', where: 'Analyse and align… → Conservation and consensus: conservation and entropy of each column, as a table.', differs: 'A table, not a plot, and not against a chosen reference row.' },
  { group: VIEW, bioedit: 'Graphic view, RTF/bitmap/metafile export, printing', kind: 'not-offered', command: null, where: 'Not offered for alignments. A tree drawing can be saved as SVG or PNG.', differs: null },
  { group: VIEW, bioedit: 'Sequence identity matrix', kind: 'command', command: 'analysis', where: 'Analyse and align… → Identity. The percentage can be counted over the columns compared, over the shorter sequence, or over the whole alignment.', differs: 'Three ways of counting to choose from, and the way used is written in the result.' },
  { group: VIEW, bioedit: 'Difference-count matrix; positional summaries; entropy plot; conserved regions', kind: 'command', command: 'analysis', where: 'Analyse and align… → Conservation and consensus gives, for each column, the residues, gaps, conservation and entropy, as a table.', differs: 'A matrix of difference counts, plots and a search for conserved regions are not offered.' },
  { group: VIEW, bioedit: 'Consensus sequence', kind: 'command', command: 'analysis', where: 'Analyse and align… → Conservation and consensus: the consensus is shown with the threshold and the gap share used.', differs: 'It is shown as a result and is not added to the case as a record.' },
  { group: VIEW, bioedit: 'Dot plot', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },

  { group: ALIGN, bioedit: 'Pairwise, global', kind: 'command', command: 'analysis', where: 'Analyse and align… → Pairwise alignment, mode Global: affine gap costs; matrices for protein. The result is shown and nothing in the case changes.', differs: 'Compared with Biopython PairwiseAligner in the tests (EV-U13, EV-U56), not with BioEdit.' },
  { group: ALIGN, bioedit: 'Pairwise, ends slide', kind: 'not-offered', command: null, where: 'Not offered. Pairwise alignment is global or local; there is no mode that leaves end gaps unpenalised.', differs: null },
  { group: ALIGN, bioedit: 'Identity/similarity of two sequences (separate menu item)', kind: 'command', command: 'analysis', where: 'Analyse and align… → Pairwise alignment: the result gives Identity %, and for protein with a matrix also Similar % (columns with a positive score).', differs: 'Not a separate command: both figures come with the alignment.' },
  { group: ALIGN, bioedit: 'Local (Smith–Waterman) alignment', kind: 'command', command: 'analysis', where: 'Analyse and align… → Pairwise alignment, mode Local.', differs: 'The inventory records that BioEdit 7.2.5 offers none.' },
  { group: ALIGN, bioedit: 'ClustalW multiple alignment', kind: 'command', command: 'align-records', where: 'Align the records of this case into a new case… uses the built-in centre-star alignment, or MAFFT where it is installed.', differs: 'ClustalW is not included. The result is a new case with its source recorded; the case you aligned is not changed.' },
  { group: ALIGN, bioedit: 'Remote ClustalW ("Lin Box")', kind: 'not-offered', command: null, where: 'Not offered. Nothing is sent off this computer.', differs: null },
  { group: ALIGN, bioedit: 'Local BLAST', kind: 'command', command: 'analysis', where: 'Analyse and align… → BLAST+: runs a BLAST+ that is installed separately (found, and its version checked); it is not shipped with the program.', differs: 'Hits follow later edits and open as a case.' },
  { group: ALIGN, bioedit: 'Create local BLAST database', kind: 'command', command: 'analysis', where: 'Analyse and align… → BLAST+ → Databases built here: makeblastdb is run for you and the database is listed, checked and can be removed.', differs: null },
  { group: ALIGN, bioedit: 'NCBI BLAST over the Internet', kind: 'not-offered', command: null, where: 'Not offered. Nothing is sent off this computer.', differs: null },
  { group: ALIGN, bioedit: 'Translated / spliced alignment export (from CDS/exon features)', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },

  { group: NUC, bioedit: 'Complement, reverse complement', kind: 'not-offered', command: null, where: 'Not offered as a change to a case. The Translate and Open reading frames tabs of Analyse and align… read either strand.', differs: null },
  { group: NUC, bioedit: 'DNA↔RNA', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: NUC, bioedit: 'Reverse (no complement), upper/lower case, random scramble', kind: 'not-offered', command: null, where: 'Not offered. A scramble would be a made-up sequence, and this program only works on existing records.', differs: null },
  { group: NUC, bioedit: 'Translate frames 1–3 / selection', kind: 'command', command: 'analysis', where: 'Analyse and align… → Translate: frame 1 to 3, either strand, and the genetic code you choose.', differs: 'The whole record is translated, not a selection. The result is shown and is not added to the case.' },
  { group: NUC, bioedit: 'Permanent translate / reverse-translate; toggle translation', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: NUC, bioedit: 'Six-frame translation; find ORF(s)', kind: 'command', command: 'analysis', where: 'Analyse and align… → Open reading frames: both strands, all frames; an ORF runs from a start codon of the chosen genetic code to the next stop. It shows progress and has Stop.', differs: 'Six-frame translation in one view is not offered; Translate shows one frame and strand at a time.' },
  { group: NUC, bioedit: 'Composition and mass', kind: 'command', command: 'analysis', where: 'Analyse and align… → Composition.', differs: 'Mass is not calculated.' },
  { group: NUC, bioedit: 'Restriction map', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: NUC, bioedit: 'Codon search; gap-to-minimise-stops', kind: 'command', command: 'analysis', where: 'Analyse and align… → Codon usage gives the codon table of a record (counts, per thousand, RSCU, GC3).', differs: 'A search for a codon, and a gap placement that minimises stops, are not offered.' },
  { group: NUC, bioedit: 'PCR primer analysis, Tm calculations, primer-pair mapping', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },

  { group: TRACE, bioedit: 'Open ABIF', kind: 'command', command: 'open', where: 'Open a file (Ctrl+O): an AB1 file opens in the trace viewer with its base calls and quality.', differs: null },
  { group: TRACE, bioedit: 'Raw channels (DATA 1–4)', kind: 'command', command: 'open', where: 'The trace viewer draws the processed channels (DATA 9–12) and, where a file has only the raw ones, the raw channels (DATA 1–4), with a warning.', differs: null },
  { group: TRACE, bioedit: 'Analysed channels (DATA 9–12)', kind: 'command', command: 'open', where: 'The trace viewer draws the processed channels (DATA 9–12) of an AB1 file.', differs: null },
  { group: TRACE, bioedit: 'Open SCF', kind: 'command', command: 'open', where: 'Open a file (Ctrl+O): an SCF file opens in the trace viewer.', differs: null },
  { group: TRACE, bioedit: 'Edit sequence copy and Save', kind: 'gesture', command: null, where: 'In the trace viewer press Open the base calls as a case…: the called bases and their quality become a case that can be edited, with Undo.', differs: 'The trace file is never written. The inventory records that BioEdit saves over its input file.' },
  { group: TRACE, bioedit: 'Export trace values', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: TRACE, bioedit: 'Positional crosshair', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: TRACE, bioedit: 'Reverse-complement view', kind: 'not-offered', command: null, where: 'Not offered.', differs: null },
  { group: TRACE, bioedit: 'Batch ABI→SCF and raw export', kind: 'not-offered', command: null, where: 'Not offered. Several files can be opened together, each as its own case.', differs: null },
  { group: TRACE, bioedit: 'Quality values, trimming, mixed-base calling, assembly from traces', kind: 'command', command: 'quality-trim', where: 'Trim the reads by quality… and Remove reads by quality, length or N… work on a case made from FASTQ reads or from the base calls of a trace.', differs: 'The inventory found none of these in BioEdit. Mixed-base calling and assembly are not offered.' },
];

/**
 * Functions of the inventory sections 2 to 5 and 9 that have no row above, with the reason. None at present: every function
 * is a row. The list exists so that a function added to the inventory is a decision, not an omission.
 */
export const LEFT_OUT: readonly { bioedit: string; reason: string }[] = [];

/** The BioEdit names that lead to a command, for the command search. */
export function aliasesByCommand(): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const r of BIOEDIT_MAP) {
    if (r.command === null) continue;
    const list = m.get(r.command) ?? [];
    list.push(r.bioedit);
    m.set(r.command, list);
  }
  return m;
}

/** The rows whose BioEdit name, place or difference contains the text, ignoring case. An empty text matches every row. */
export function filterMap(rows: readonly MapRow[], text: string): MapRow[] {
  const q = text.trim().toLowerCase();
  if (q === '') return [...rows];
  return rows.filter((r) => `${r.bioedit} ${r.where} ${r.differs ?? ''} ${r.group}`.toLowerCase().includes(q));
}
