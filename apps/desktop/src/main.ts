import { app, dialog, Menu } from 'electron';
import type { BrowserWindow } from 'electron';
import { join } from 'node:path';
import type { DialogPort } from '@seqstudio/application';
import { hardenChromium, launchPaths, startShell } from './shell.js';

const SEQUENCE_FILTERS = [
  { name: 'Sequence files', extensions: ['fasta', 'fa', 'fna', 'faa', 'fas', 'fsa', 'txt'] },
  { name: 'Alignment files', extensions: ['aln', 'phy', 'phylip', 'sto', 'stk', 'nex', 'nexus'] },
  { name: 'GenBank, EMBL and GFF3 files', extensions: ['gb', 'gbk', 'gbff', 'genbank', 'gp', 'embl', 'emb', 'gff', 'gff3'] },
  { name: 'Sequencing traces and reads (FASTQ may be .gz)', extensions: ['ab1', 'abi', 'scf', 'fastq', 'fq', 'gz'] },
  { name: 'Case backup', extensions: ['ssbackup'] },
  { name: 'All files', extensions: ['*'] },
];

function dialogs(win: () => BrowserWindow | null): DialogPort {
  return {
    async pickOpen(multiple, kind) {
      const w = win();
      const filters = kind === 'blast-database' ? [{ name: 'BLAST database (any file of it)', extensions: ['nin', 'nhr', 'nsq', 'ndb', 'nal', 'pin', 'phr', 'psq', 'pdb', 'pal'] }, { name: 'All files', extensions: ['*'] }]
        : kind === 'fasta' ? [{ name: 'FASTA', extensions: ['fasta', 'fa', 'fna', 'faa', 'fas', 'txt'] }, { name: 'All files', extensions: ['*'] }]
        : kind === 'blast-xml' ? [{ name: 'BLAST+ XML result', extensions: ['xml', 'blast', 'txt'] }, { name: 'All files', extensions: ['*'] }]
        : kind === 'newick' ? [{ name: 'Newick tree', extensions: ['nwk', 'newick', 'tree', 'tre', 'txt'] }, { name: 'All files', extensions: ['*'] }]
        : SEQUENCE_FILTERS;
      const r = await (w ? dialog.showOpenDialog(w, { properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'], filters }) : dialog.showOpenDialog({ properties: ['openFile'], filters }));
      return r.canceled ? null : r.filePaths;
    },
    async pickSave(suggestedName, kind) {
      const w = win();
      const filters = kind === 'report' ? [{ name: 'Tab-separated text', extensions: ['tsv'] }] : kind === 'backup' ? [{ name: 'Case backup', extensions: ['ssbackup'] }] : kind === 'clustal' ? [{ name: 'Clustal alignment', extensions: ['aln'] }] : kind === 'phylip' ? [{ name: 'PHYLIP alignment', extensions: ['phy'] }] : kind === 'stockholm' ? [{ name: 'Stockholm alignment', extensions: ['sto', 'stk'] }] : kind === 'msf' ? [{ name: 'GCG MSF alignment', extensions: ['msf'] }] : kind === 'nexus' ? [{ name: 'NEXUS', extensions: ['nex', 'nexus'] }] : kind === 'genbank' ? [{ name: 'GenBank flat file', extensions: ['gb', 'gbk', 'genbank'] }] : kind === 'embl' ? [{ name: 'EMBL flat file', extensions: ['embl', 'txt'] }] : kind === 'gff3' ? [{ name: 'GFF3 annotation', extensions: ['gff3', 'gff'] }] : kind === 'fastq' ? [{ name: 'FASTQ reads', extensions: ['fastq', 'fq'] }, { name: 'Compressed FASTQ reads', extensions: ['gz'] }] : kind === 'blast' ? [{ name: 'Tab-separated text', extensions: ['tsv'] }] : kind === 'newick' ? [{ name: 'Newick tree', extensions: ['nwk', 'newick'] }] : kind === 'svg' ? [{ name: 'SVG image', extensions: ['svg'] }] : kind === 'png' ? [{ name: 'PNG image', extensions: ['png'] }] : kind === 'html' ? [{ name: 'HTML report', extensions: ['html'] }] : kind === 'csv' ? [{ name: 'Comma-separated values', extensions: ['csv'] }] : [{ name: 'FASTA', extensions: ['fasta', 'fa'] }];
      const opts = { defaultPath: join(app.getPath('documents'), suggestedName), filters };
      const r = await (w ? dialog.showSaveDialog(w, opts) : dialog.showSaveDialog(opts));
      return r.canceled || !r.filePath ? null : r.filePath;
    },
  };
}

hardenChromium();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    const shell = await startShell({ profileDir: join(app.getPath('userData'), 'studio'), dialogs, kind: 'production' });
    shell.openPaths(launchPaths(process.argv));
    app.on('second-instance', (_e, argv, workingDir) => shell.openPaths(launchPaths(argv, workingDir)));
  });
}
