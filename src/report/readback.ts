/** Shared vocabulary for the end-of-series and standalone read-only checks.
 * Both snapshots are compared to the intended input, never to one another. */
import { isVisibleResult, type RecheckResult } from '../core/checkpoint';
import { fieldLabel } from './comparison';
import { lookup, recheckOutcomes, recheckReasons, type Translate } from './labels';

export const hadIssue = (row: RecheckResult) =>
  row.initial === 'wrong-value' ||
  row.initial === 'duplicate' ||
  row.initial === 'unseen' ||
  row.initial === 'observed';

export const stillUnseen = (row: RecheckResult) => row.initial === 'unseen' && row.outcome === 'missing';

/** Only an attributed, stable row with one or more uncheckable fields counts.
 * Other unknown results, even those with a numeric count, are inconclusive. */
export const partiallyVisible = (row: RecheckResult) =>
  row.outcome === 'unknown' && row.reason === 'hidden-fields' && isVisibleResult(row);

export const hiddenLimit = (t: Translate) =>
  t(
    'La lecture ne permet pas de savoir si les valeurs masquées ont été enregistrées.',
    'This read cannot confirm whether the hidden values were saved.',
  );

export const nowReadable = (t: Translate) =>
  t('Les champs masqués au départ sont maintenant lisibles', 'Previously hidden fields are now visible');

export function hiddenFields(t: Translate, row: Pick<RecheckResult, 'fields'>) {
  const names = row.fields.flatMap((field, i) =>
    field.state === 'hidden' ? [fieldLabel(t, row.fields, i)] : [],
  );
  if (!names.length) return lookup(t, recheckReasons, 'hidden-fields');
  return (
    (names.length === 1 ? t('Champ masqué', 'Hidden field') : t('Champs masqués', 'Hidden fields')) +
    ' · ' +
    names.join(', ')
  );
}

export function hiddenDescription(t: Translate, row: RecheckResult) {
  return (
    (row.level === 'sqlite'
      ? t('Une ligne SQLite est visible. ', 'One SQLite row is visible. ')
      : t('Une fiche est visible. ', 'One record is visible. ')) + hiddenFields(t, row)
  );
}

export function originalCount(row: RecheckResult): string {
  if (row.initial === 'unseen') return '0';
  if (row.initial !== 'duplicate') return '1';
  const n = row.initialCount;
  return typeof n === 'number' && Number.isInteger(n) && n >= 2 && n <= 1000 ? String(n) : '—';
}

export function originalLabel(t: Translate, row: RecheckResult): string {
  switch (row.initial) {
    case 'wrong-value':
      return t('Écart', 'Mismatch');
    case 'duplicate':
      return t('Doublon', 'Duplicate');
    case 'unseen':
      return t('Invisible', 'Unseen');
    case 'observed':
      return t('Partielle', 'Partial');
    default:
      return t('Conforme', 'Matched');
  }
}

export function originalNote(t: Translate, row: RecheckResult): string {
  switch (row.initial) {
    case 'wrong-value':
      return t(
        'Écart avec la saisie dès le contrôle initial.',
        'A value differed from the input on the initial check.',
      );
    case 'duplicate': {
      const n = originalCount(row);
      return n === '—'
        ? t('Plusieurs fiches au départ.', 'Multiple records initially.')
        : n + t(' fiches au départ.', ' records initially.');
    }
    case 'unseen':
      return t('Aucune fiche visible au départ.', 'No record was visible initially.');
    case 'observed':
      return t('Des champs étaient masqués au départ.', 'Some fields were hidden initially.');
    default:
      return '';
  }
}

export function currentLabel(t: Translate, row: RecheckResult): string {
  if (stillUnseen(row)) return t('Toujours invisible', 'Still not visible');
  if (partiallyVisible(row)) return t('Lecture partielle', 'Partial read');
  if (hadIssue(row) && row.outcome === 'found') return t('Conforme', 'Matched');
  return lookup(t, recheckOutcomes, row.outcome);
}

/** A duplicate can make two or more rows visible but only one trial visible.
 * A partial read establishes visibility without confirming the whole input. */
export function readbackStats(t: Translate, rows: RecheckResult[]) {
  const matched = rows.filter((r) => r.outcome === 'found').length;
  const visible = rows.filter(isVisibleResult).length;
  const partial = rows.filter(partiallyVisible).length;
  const many = rows.some((r) => r.outcome === 'multiple');
  const total = rows.length;
  if (total && !visible && rows.every((r) => r.outcome === 'unknown'))
    return {
      matched,
      visible,
      partial,
      summary: t('Aucune lecture concluante', 'No conclusive reads'),
    };
  const presence = many
    ? t(' essais avec fiche visible', ' trials with visible records')
    : t(' fiches visibles', ' visible records');
  const single = many
    ? t(' essai avec fiche visible', ' trial with visible records')
    : t(' fiche visible', ' visible record');
  const checks = t(total === 1 ? ' conforme' : ' conformes', ' matched');
  const incomplete = !partial
    ? ''
    : ' · ' +
      partial +
      (partial === 1
        ? t(' vérification partielle', ' partial check')
        : t(' vérifications partielles', ' partial checks'));
  const summary =
    total === 0
      ? ''
      : visible +
        '/' +
        total +
        (total === 1 ? single : presence) +
        ' · ' +
        matched +
        '/' +
        total +
        checks +
        incomplete;
  return { matched, visible, partial, summary };
}
