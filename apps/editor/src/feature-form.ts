/**
 * The feature form: what the fields hold and how they turn into a feature. Everything here is pure. Whether a location or a
 * qualifier is acceptable is decided by the application layer when the edit is previewed; the checks here only keep an empty form
 * from being sent and say what to fix first.
 */
import type { FeatureDraft } from '@seqstudio/contracts';

/** Feature keys the form offers. Any key GenBank allows can still be typed. */
export const COMMON_FEATURE_KEYS: readonly string[] = [
  'gene', 'CDS', 'mRNA', 'exon', 'intron', 'misc_feature', 'primer_bind', 'promoter', 'terminator', 'rep_origin', 'regulatory', 'enhancer',
  'sig_peptide', 'mat_peptide', 'misc_RNA', 'ncRNA', 'rRNA', 'tRNA', "5'UTR", "3'UTR", 'polyA_signal', 'protein_bind', 'misc_binding',
  'misc_difference', 'variation', 'repeat_region', 'LTR', 'stem_loop', 'source',
];

/** Qualifier names the form offers. */
export const COMMON_QUALIFIERS: readonly string[] = [
  'gene', 'product', 'note', 'label', 'locus_tag', 'db_xref', 'function', 'standard_name', 'codon_start', 'transl_table', 'pseudo',
  'evidence', 'inference', 'bound_moiety', 'direction', 'organism', 'mol_type', 'allele', 'citation',
];

export interface QualifierRow {
  /** Stable identity of the row while the form is open (not written anywhere). */
  id: number;
  name: string;
  value: string;
  /** A qualifier without a value, such as /pseudo. */
  flag: boolean;
}

export function rowsFromQualifiers(list: readonly { name: string; value: string | null }[], next: () => number): QualifierRow[] {
  return list.map((q) => ({ id: next(), name: q.name, value: q.value ?? '', flag: q.value === null }));
}

/** The qualifiers the form holds, as the edit carries them. A row with no name and no value is left out. */
export function qualifiersFromRows(rows: readonly QualifierRow[]): { name: string; value: string | null }[] {
  const out: { name: string; value: string | null }[] = [];
  for (const r of rows) {
    const name = r.name.trim().replace(/^\//, '');
    if (name === '' && r.value.trim() === '' && !r.flag) continue;
    out.push({ name, value: r.flag ? null : r.value });
  }
  return out;
}

/** Put the feature on the other strand: wrap the location in complement(...), or take that wrapper off. */
export function toggleComplement(location: string): string {
  const t = location.trim();
  if (t === '') return t;
  if (t.startsWith('complement(') && t.endsWith(')')) {
    const inner = t.slice('complement('.length, -1);
    let depth = 0;
    let balanced = true;
    for (const ch of inner) {
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth < 0) { balanced = false; break; }
      }
    }
    if (balanced && depth === 0 && inner.trim() !== '') return inner;
  }
  return `complement(${t})`;
}

export interface FeatureForm {
  key: string;
  location: string;
  rows: readonly QualifierRow[];
}

/** What to fix before the edit can be checked, or null when the form can be sent. */
export function formProblem(form: FeatureForm): string | null {
  if (form.key.trim() === '') return 'Give the feature a key, for example gene or CDS.';
  if (form.location.trim() === '') return 'Write where the feature is, for example 10..20 or complement(10..20).';
  return null;
}

/** The form holds exactly what the draft started with, so saving would change nothing. */
export function formMatchesDraft(form: FeatureForm, draft: FeatureDraft): boolean {
  if (draft.ref === null) return false;
  if (form.key.trim() !== draft.key || form.location.trim() !== (draft.location ?? '')) return false;
  const now = qualifiersFromRows(form.rows);
  return now.length === draft.qualifiers.length && now.every((q, i) => q.name === draft.qualifiers[i]?.name && q.value === draft.qualifiers[i]?.value);
}

/** The title of the form. */
export function formTitle(draft: Pick<FeatureDraft, 'ref' | 'origin'> | null): string {
  if (!draft || draft.ref === null) return 'Add a feature';
  return draft.origin === 'added' ? 'Edit a feature added here' : 'Edit a feature';
}
