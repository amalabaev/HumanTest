import type { FieldResult, Trial } from '../core/types';
import { kinds, lookup, type Translate } from './labels';

type State = FieldResult['state'];
interface FieldComparison {
  name: string;
  sent: State;
  read: State;
}

export function fieldLabel(t: Translate, fields: FieldResult[], index: number): string {
  const { kind } = fields[index];
  const same = fields.filter((f) => f.kind === kind).length;
  const position = fields.slice(0, index + 1).filter((f) => f.kind === kind).length;
  return lookup(t, kinds, kind) + (same > 1 ? ' ' + position : '');
}

function knownState(field?: FieldResult): State {
  return field?.state === 'equal' || field?.state === 'different' ? field.state : 'hidden';
}

/**
 * A transmission can omit a field, or present the fields in another order.
 * A local key never reaches the view. Ambiguous joins cannot identify a stage.
 */
export function fieldComparisons(t: Translate, trial: Trial): FieldComparison[] {
  const wire = trial.transmission;
  if (!Array.isArray(wire) || !wire.length) return [];
  const read = trial.evidence.fields;
  const fields = [...read, ...wire.filter((f) => !read.some((r) => r.key === f.key))];
  return fields.map((field, i) => {
    const name = fieldLabel(t, fields, i);
    const valid =
      typeof field.key === 'string' &&
      field.key.length > 0 &&
      typeof field.kind === 'string' &&
      Object.hasOwn(kinds, field.kind);
    const matches = valid ? wire.filter((s) => s.key === field.key) : [];
    const unique =
      matches.length === 1 &&
      matches[0].kind === field.kind &&
      fields.filter((f) => f.key === field.key).length === 1;
    return { name, sent: unique ? knownState(matches[0]) : 'hidden', read: knownState(read[i]) };
  });
}

/** Each comparison is against the intended input. The two observed values
 * can both differ without being equal to each other. */
export function differences(t: Translate, trial: Trial) {
  const rows = fieldComparisons(t, trial);
  const names = (sent: State, read: State) =>
    rows
      .filter((row) => row.sent === sent && row.read === read)
      .map((row) => t('« ' + row.name + ' »', '“' + row.name + '”'))
      .join(', ');
  return {
    early: names('different', 'different'),
    late: names('equal', 'different'),
    corrected: names('different', 'equal'),
    unverified: names('different', 'hidden'),
  };
}

export function comparisonNotes(t: Translate, trial: Trial): string[] {
  const { early, late, corrected, unverified } = differences(t, trial);
  return [
    early &&
      t(
        'Écart avec la saisie prévue dès l’envoi et aussi à la relecture pour ' + early + '.',
        'Both the request and the readback differ from the intended input for ' + early + '.',
      ),
    late &&
      t(
        'Valeur conforme à l’envoi, puis différente à la relecture pour ' + late + '.',
        'The request matched the intended input for ' + late + ', but the readback differed.',
      ),
    corrected &&
      t(
        'Écart à l’envoi pour ' + corrected + '. La relecture correspond à la saisie prévue.',
        'The request differed for ' + corrected + '. The readback matched the intended input.',
      ),
    unverified &&
      t(
        'Écart à l’envoi pour ' + unverified + '. La valeur relue reste inconnue.',
        'The request differed for ' + unverified + '. The value on readback is unknown.',
      ),
  ].filter(Boolean);
}
