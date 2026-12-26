/** A first, read-only database inspection after the web test has no prior
 * SQLite observation. In particular the web verdict is not a row count. */
import type { RecheckReport, RecheckResult } from '../core/checkpoint';
import type { Severity } from '../core/types';
import { fieldLabel } from './comparison';
import { lookup, recheckReasons, verdicts, type Translate } from './labels';
import { currentLabel, hiddenDescription, hiddenLimit, partiallyVisible } from './readback';

function databaseHeadline(t: Translate, report: RecheckReport) {
  const rows = report.results;
  if (!rows.length)
    return t('Aucun essai éligible à la lecture SQLite', 'No trials eligible for a SQLite read');
  const different = rows.filter((r) => r.outcome === 'changed').length;
  const duplicates = rows.filter((r) => r.outcome === 'multiple').length;
  if (different && duplicates)
    return t(
      'Des valeurs différentes et des doublons dans SQLite',
      'Mismatched values and duplicates in SQLite',
    );
  if (different)
    return different === 1
      ? t('Une ligne SQLite diffère de la saisie', 'One SQLite row differs from the intended input')
      : different + t(' lignes SQLite diffèrent de la saisie', ' SQLite rows differ from the intended input');
  if (duplicates) return t('Plusieurs lignes pour un même essai', 'Multiple rows for one trial');
  if (rows.some(partiallyVisible))
    return t('Certains champs ne sont pas lisibles dans SQLite', 'Some fields could not be read in SQLite');
  if (rows.every((r) => r.reason === 'not-located'))
    return t('Aucune ligne attribuable aux essais', 'No rows could be linked to the trials');
  if (report.status !== 'pass' || rows.length < report.attempts || rows.some((r) => r.outcome !== 'found'))
    return t('La lecture SQLite reste partielle', 'The SQLite check is incomplete');
  return t('Les données SQLite correspondent à la saisie', 'SQLite data matches the intended input');
}

export function databaseOverview(t: Translate, report: RecheckReport) {
  return {
    title: t('Première lecture SQLite', 'First SQLite read'),
    heading: databaseHeadline(t, report),
    intro: t(
      'HumanTest compare les lignes SQLite à la saisie web, sans aucune nouvelle soumission ni écriture. Il ne dispose d’aucune mesure en base avant l’envoi ni d’un identifiant SQLite antérieur comparable.',
      'HumanTest compares SQLite rows with the intended web input. It made no new submissions or writes. There is no database reading from before submission and no prior SQLite ID to compare.',
    ),
    first: t('Contrôle web', 'Web check'),
    second: t('Lecture SQLite', 'SQLite read'),
    columns: [t('Contrôle web', 'Web check'), t('Lignes', 'Rows'), t('Champs', 'Fields')],
    legend:
      t(
        '« Avant » indique le diagnostic web. Le nombre de lignes et les champs concordants concernent uniquement cette première lecture SQLite.',
        '“Before” shows the web finding. Row counts and matching fields refer only to this first SQLite read.',
      ) + (report.results.some(partiallyVisible) ? ' ' + hiddenLimit(t) : ''),
    limits: t(
      'Cette lecture ne permet pas de dater une écriture ni de vérifier un redémarrage.',
      'This read cannot establish when a write occurred or verify a restart.',
    ),
  };
}

export function databaseResult(t: Translate, r: RecheckResult) {
  const before = t('Avant · ', 'Before · ') + (r.prior ? lookup(t, verdicts, r.prior) : '—');
  const result = (tone: Severity, current: string, explanation: string) => ({
    before,
    tone,
    current,
    explanation,
  });
  if (r.reason === 'not-located' || r.outcome === 'missing')
    return result('unknown', t('Non localisée', 'Not located'), lookup(t, recheckReasons, 'not-located'));
  if (partiallyVisible(r)) return result('unknown', currentLabel(t, r), hiddenDescription(t, r));
  if (r.reason) return result('unknown', t('Indéterminé', 'Inconclusive'), lookup(t, recheckReasons, r.reason));
  switch (r.outcome) {
    case 'found':
      return result(
        'pass',
        t('Conforme', 'Matched'),
        t(
          'Une seule ligne correspond à cet essai et tous les champs contrôlés concordent avec la saisie.',
          'A single row matches this trial and all checked fields match the intended input.',
        ),
      );
    case 'changed': {
      const names = r.fields.flatMap((f, i) => (f.state === 'different' ? [fieldLabel(t, r.fields, i)] : []));
      return result(
        'fail',
        t('Valeur différente', 'Value differs'),
        t('Écart avec la saisie du test web', 'Different from the intended web input') +
          (names.length ? ' · ' + names.join(', ') : '.'),
      );
    }
    case 'multiple':
      return result(
        'fail',
        t('Plusieurs lignes', 'Multiple rows'),
        t(
          'Plusieurs lignes SQLite ont été associées au même essai.',
          'Multiple SQLite rows were linked to this trial.',
        ),
      );
    default:
      return result(
        'unknown',
        t('Indéterminé', 'Inconclusive'),
        t('Les données disponibles ne permettent pas de conclure.', 'The available evidence is inconclusive.'),
      );
  }
}
