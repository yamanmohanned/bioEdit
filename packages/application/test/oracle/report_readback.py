"""
An independent reader of the reports that Sequence Studio writes (Milestone 3, G3). It uses only the Python standard library (csv and
html.parser) and none of the program's code. From the FASTA file the case was made from it recomputes, by its own definitions, the record
count, the number of residues and gaps of every record, the counts of A, C, G and T or U, GC % and Ambiguous %, and for an aligned case
the matrix of percent identity over the columns where both rows have a residue; it then reads the CSV files and the HTML file and checks
that every number in them equals the one it computed. It prints one line of JSON and exits 0, or prints what differs and exits 1.

    python3 -I report_readback.py FASTA RECORDS_CSV [--identity-csv F] [--html F] [--sequences] [--names]
"""
import csv
import json
import sys
from html.parser import HTMLParser


def read_fasta(path):
    names, rows = [], []
    with open(path, encoding='utf-8') as f:
        for line in f.read().splitlines():
            if line.startswith('>'):
                names.append(line[1:])
                rows.append('')
            elif line.strip():
                rows[-1] += line.strip()
    return names, rows


IUPAC_AMBIGUOUS = set('RYSWKMBDHVN')


def facts(row):
    up = row.upper()
    residues = sum(1 for ch in up if ch != '-')
    gaps = len(up) - residues
    count = lambda ch: up.count(ch)
    a, c, g, t = count('A'), count('C'), count('G'), count('T') + count('U')
    den = a + c + g + t
    gc = None if den == 0 else 100.0 * (c + g) / den
    amb = sum(1 for ch in up if ch in IUPAC_AMBIGUOUS)
    ambp = None if residues == 0 else 100.0 * amb / residues
    return residues, gaps, a, c, g, t, gc, ambp


def identity(a, b):
    same = both = 0
    for x, y in zip(a.upper(), b.upper()):
        if x != '-' and y != '-':
            both += 1
            same += 1 if x == y else 0
    return None if both == 0 else 100.0 * same / both


def num(cell):
    return None if cell == '' else float(cell)


def close(cell, want):
    got = num(cell)
    if want is None or got is None:
        return want is None and got is None
    return abs(got - want) <= 0.005 + 1e-9  # the report rounds to two decimals


class Tables(HTMLParser):
    """The tables of the HTML report: id -> list of rows, each a list of cell texts."""

    def __init__(self):
        super().__init__()
        self.tables, self.cur, self.row, self.cell = {}, None, None, None
        self.bad = []

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag in ('script', 'link', 'img', 'iframe'):
            self.bad.append(tag)
        if tag == 'table':
            self.cur = d.get('data-table')
            self.tables[self.cur] = []
        elif tag == 'tr' and self.cur is not None:
            self.row = []
            self.tables[self.cur].append(self.row)
        elif tag in ('td', 'th') and self.row is not None:
            self.cell = ''

    def handle_endtag(self, tag):
        if tag in ('td', 'th') and self.row is not None and self.cell is not None:
            self.row.append(self.cell)
            self.cell = None
        elif tag == 'tr':
            self.row = None
        elif tag == 'table':
            self.cur = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell += data


def fail(msg):
    print(msg)
    sys.exit(1)


def main(argv):
    fasta, records_csv = argv[0], argv[1]
    opt = {argv[i]: (argv[i + 1] if i + 1 < len(argv) else None) for i in range(2, len(argv))}
    names, rows = read_fasta(fasta)
    n = len(rows)
    width = max(3, len(str(n)))
    alias = ['R' + str(i + 1).zfill(width) for i in range(n)]
    with_names = '--names' in argv
    with_seq = '--sequences' in argv
    nucleotide = None

    with open(records_csv, encoding='utf-8', newline='') as f:
        table = list(csv.reader(f))
    head, body = table[0], table[1:]
    if len(body) != n:
        fail(f'records: {len(body)} rows in the CSV, {n} records in the FASTA')
    nucleotide = 'GC %' in head
    col = {name: i for i, name in enumerate(head)}
    if 'Name' in col and not with_names:
        fail('a Name column is in the CSV although names were not asked for')
    if with_names and 'Name' not in col:
        fail('names were asked for and the CSV has no Name column')
    if with_seq != ('Sequence' in col):
        fail('the Sequence column does not match what was asked for')
    checked = 0
    for i, row in enumerate(body):
        residues, gaps, a, c, g, t, gc, ambp = facts(rows[i])
        if row[col['Record']] != alias[i]:
            fail(f'record {i}: alias {row[col["Record"]]} != {alias[i]}')
        # a text that begins with = + - @ is written with a leading apostrophe so that a spreadsheet does not read it as a formula
        guarded = lambda want: [want, "'" + want] if want[:1] in ('=', '+', '-', '@', '\t', '\r') else [want]
        if with_names and row[col['Name']] not in guarded(names[i]):
            fail(f'record {i}: name differs')
        if with_seq and row[col['Sequence']] not in guarded(rows[i]):
            fail(f'record {i}: sequence differs')
        if int(row[col['Residues']]) != residues or int(row[col['Gaps']]) != gaps:
            fail(f'record {i}: residues/gaps {row[col["Residues"]]}/{row[col["Gaps"]]} != {residues}/{gaps}')
        if nucleotide:
            if [int(row[col[k]]) for k in ('A', 'C', 'G', 'T/U')] != [a, c, g, t]:
                fail(f'record {i}: base counts differ')
            if not close(row[col['GC %']], gc) or not close(row[col['Ambiguous %']], ambp):
                fail(f'record {i}: GC % or Ambiguous % differ: {row[col["GC %"]]} {row[col["Ambiguous %"]]} vs {gc} {ambp}')
        checked += 1

    identity_cells = 0
    if '--identity-csv' in opt:
        with open(opt['--identity-csv'], encoding='utf-8', newline='') as f:
            idt = list(csv.reader(f))
        if idt[0] != ['Record'] + alias or len(idt) != n + 1:
            fail('identity: the header or the number of rows differs')
        for i in range(n):
            if idt[i + 1][0] != alias[i]:
                fail(f'identity: row {i} is called {idt[i + 1][0]}')
            for j in range(n):
                want = identity(rows[i], rows[j])
                if not close(idt[i + 1][j + 1], want):
                    fail(f'identity {i},{j}: {idt[i + 1][j + 1]} vs {want}')
                identity_cells += 1

    html_tables = None
    if '--html' in opt:
        p = Tables()
        with open(opt['--html'], encoding='utf-8') as f:
            p.feed(f.read())
        if p.bad:
            fail('the HTML holds ' + ', '.join(p.bad))
        html_tables = sorted(k for k in p.tables if k != 'facts')
        rec = p.tables.get('records')
        if rec is None or len(rec) - 1 != n:
            fail('the records table of the HTML is missing or differs in size from the CSV')
        if rec[0] != head:
            fail('the HTML and CSV records tables have other columns')
        # the HTML cells are the CSV cells, except that the CSV guards a text that a spreadsheet could read as a formula with an apostrophe
        for hrow, crow in zip(rec[1:], body):
            if len(hrow) != len(crow) or not all(h == c or c == "'" + h for h, c in zip(hrow, crow)):
                fail(f'the HTML and CSV records differ: {hrow} vs {crow}')
        if '--identity-csv' in opt and 'identity' not in p.tables:
            fail('the HTML has no identity table although the CSV has')

    print(json.dumps({'ok': True, 'records': n, 'recordsChecked': checked, 'identityCells': identity_cells, 'htmlTables': html_tables, 'nucleotide': nucleotide}))


main(sys.argv[1:])
