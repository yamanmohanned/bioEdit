/**
 * The sample alignment that ships inside the program: six invented DNA sequences, 72 columns, written for learning. It is not data
 * from any study. It holds the things the first lessons need: single-base differences between rows, gaps, one ambiguity code (R)
 * and one unknown base (N), so that editing, finding the next difference, review, undo and export can all be tried on it.
 */
export const SAMPLE_ALIAS = 'Sample alignment (synthetic)';
export const SAMPLE_FILE_NAME = 'sample-alignment.fasta';

export const SAMPLE_FASTA = [
  '>Sample_ref synthetic', 'TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGATACCAAA',
  '>Sample_A synthetic', 'TTTCCTCATGCAATTCAAAAGCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGATACCAAA',
  '>Sample_B synthetic', 'TTTCCTCATGCAATTCAAAACCATGTCCGTAATTTAGGCGAAATAGTAAA--ATTTTACGGAGGATACCAAA',
  '>Sample_C synthetic', 'TTTCCTCATG---TTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGRAGGATACCAAA',
  '>Sample_D synthetic', 'TTTCCACATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATNGTAAACCATTTTACGGAGGATACCAAA',
  '>Sample_E synthetic', 'TTTCCTCATGCAATTCAAAACCATGTCCGTAATGTAGGCGAAATAGTAAACCATTTTACGGAGGAT------',
  '',
].join('\n');
