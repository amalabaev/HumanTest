/** The automatic second read is a separate observation, never another submission.
 * Its status comes from the runner. A fresh HTTP session may not see prior data. */
import type { Run, Severity } from '../core/types';
import { isVisibleResult, type RecheckResult } from '../core/checkpoint';
import { fieldLabel } from './comparison';
import { gestures, levels, lookup, recheckReasons, type Translate } from './labels';
import {
  currentLabel,
  hadIssue,
  hiddenFields,
  hiddenLimit,
  originalCount,
  originalNote,
  partiallyVisible,
  readbackStats,
  stillUnseen,
} from './readback';

type FollowUp = NonNullable<Run['followUp']>;
interface Group {
  gesture: string;
  repeats: number[];
  source: string;
  outcome: string;
  note: string;
  tone: Severity;
  prior: boolean;
}

const natural = (n: number) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
const positive = (row: RecheckResult) => row.outcome === 'found';
const issue = (row: RecheckResult) => !positive(row) && row.outcome !== 'unknown' && !stillUnseen(row);

function showFirst(run: Run): boolean {
  const next = run.followUp;
  if (!next || next.status === 'pass') return false;
  // An existing initial failure keeps its diagnostic. A new concrete issue
  // takes precedence over an incomplete first check, a warning or a pass.
  if (run.results.some((g) => g.severity === 'fail')) return false;
  const visibilityChange = next.results.some(
    (r) => partiallyVisible(r) || (r.outcome === 'missing' && !stillUnseen(r)),
  );
  return (
    next.status === 'issues' ||
    run.results.every(
      (g) =>
        g.severity === 'pass' ||
        g.severity === 'warning' ||
        (visibilityChange &&
          g.trials.every(
            (trial) => trial.outcome === 'observed' && trial.reasons.includes('some-fields-hidden'),
          )),
    )
  );
}

export function firstAffected(run: Run): RecheckResult | undefined {
  const rows = run.followUp?.results;
  if (!rows || !showFirst(run)) return;
  return rows.find(issue) ?? rows.find(partiallyVisible) ?? rows.find((row) => !positive(row));
}

function opening(t: Translate, next: FollowUp, omitted: number) {
  const rows = next.results;
  const issues = rows.filter(issue);
  const dataOnly = rows.length > 0 && rows.every((row) => row.level === 'sqlite');
  const missing = issues.filter((r) => r.outcome === 'missing');
  if (!rows.length)
    return {
      heading: t(
        'La vérification se limite aux premières lectures',
        'Only the initial reads could be verified',
      ),
      description: t(
        'La seconde vérification n’a fourni aucun résultat exploitable.',
        'The second check produced no usable results.',
      ),
    };
  if (!issues.length && rows.some(partiallyVisible))
    return {
      heading: t('Des champs masqués limitent la vérification', 'Hidden fields prevent full verification'),
      description: rows.some(hadIssue)
        ? hiddenLimit(t)
        : t(
            'Les champs contrôlés étaient lisibles au départ. Cette relecture ne permet plus de vérifier toutes les valeurs.',
            'The checked fields were visible initially. This read no longer allows every value to be verified.',
          ),
    };
  if (!issues.length)
    return {
      heading: t('La relecture reste partielle', 'The fresh check is incomplete'),
      description: t(
        'Certaines fiches n’ont pas pu être comparées de façon fiable.',
        'Some records could not be compared reliably.',
      ),
    };
  if (missing.length === issues.length) {
    const where = dataOnly
      ? t(' dans SQLite', ' in SQLite')
      : t(' dans la nouvelle session', ' in the fresh session');
    const visible = rows.filter(isVisibleResult);
    const pair =
      rows.length === 2 && !omitted && visible.length === 1 && visible[0].gesture !== missing[0].gesture;
    const remaining = pair ? lookup(t, gestures, visible[0].gesture) : '';
    const absent = pair ? lookup(t, gestures, missing[0].gesture) : '';
    const allPartial = visible.length > 0 && visible.every(partiallyVisible);
    const partialDescription = pair
      ? t(
          'La fiche liée à « ' +
            absent +
            ' » était visible au départ. Celle liée à « ' +
            remaining +
            ' » est visible avec des champs masqués.',
          'The record for “' +
            absent +
            '” was visible initially. The one for “' +
            remaining +
            '” is visible with some fields hidden.',
        )
      : (missing.length === 1
          ? t('Cette fiche était visible au départ.', 'This record was visible initially.')
          : t('Ces fiches étaient visibles au départ.', 'These records were visible initially.')) +
        (visible.length === 1
          ? t(
              ' La seule fiche visible à cette lecture a des champs masqués.',
              ' The only record visible on this read has hidden fields.',
            )
          : t(
              ' Les ' + visible.length + ' fiches visibles à cette lecture ont toutes des champs masqués.',
              ' All ' + visible.length + ' records visible on this read have hidden fields.',
            ));
    return {
      heading:
        (missing.length === 1
          ? t('Une fiche est introuvable', 'One record was not found')
          : missing.length + t(' fiches introuvables', ' records were not found')) + where,
      description: allPartial
        ? partialDescription
        : pair && !rows.some(hadIssue)
          ? t(
              'Les deux fiches étaient conformes. Seule celle liée à « ' + remaining + ' » reste visible.',
              'Both records matched initially. Only the record linked to “' + remaining + '” is still visible.',
            )
          : missing.length === 1
            ? t(
                'HumanTest avait retrouvé cette fiche lors de la première lecture, juste après l’envoi.',
                'HumanTest found this record on the first read after submission.',
              )
            : t(
                'Chaque fiche concernée était visible lors de la première lecture qui a suivi son envoi.',
                'Each affected record was visible on the initial read after its submission.',
              ),
    };
  }
  const one = issues.length === 1 ? issues[0].outcome : null;
  const heading =
    one === 'changed'
      ? t('Une fiche présente un écart à la relecture', 'A record differs on readback')
      : one === 'other-identity'
        ? t('Un identifiant diffère à la relecture', 'One record ID differs on readback')
        : one === 'multiple'
          ? t('Plusieurs fiches correspondent au même essai', 'Multiple records match the same trial')
          : issues.length + t(' écarts après la série d’essais', ' differences after the trials');
  return {
    heading,
    description: rows.some(hadIssue)
      ? t(
          'Les deux contrôles comparent les résultats à la saisie prévue. Le détail par geste indique ce qui était déjà visible au départ.',
          'Both checks use the intended input as a reference. Each gesture shows what was already visible initially.',
        )
      : t(
          'Chaque essai concerné avait donné une fiche conforme à la saisie. La nouvelle lecture ne confirme plus ce résultat.',
          'Each affected trial initially returned one record matching the input. The new read no longer confirms that result.',
        ),
  };
}

function currentDetail(t: Translate, row: RecheckResult): string {
  const identity =
    row.sameIdentity === true && originalCount(row) === '1' ? t('Même identifiant', 'Same record ID') : '';
  if (partiallyVisible(row)) return [hiddenFields(t, row), identity].filter(Boolean).join(' · ');
  if (row.outcome === 'unknown' && row.reason) return lookup(t, recheckReasons, row.reason);
  if (row.outcome === 'changed') {
    const fields = row.fields
      .flatMap((field, i) => (field.state === 'different' ? [fieldLabel(t, row.fields, i)] : []))
      .join(', ');
    return [fields, identity].filter(Boolean).join(' · ');
  }
  if (row.outcome === 'multiple') {
    const count = natural(row.count ?? 0);
    const before = originalCount(row);
    if (!count || count < 2 || before === '—') return originalNote(t, row);
    if (before === String(count)) return count + t(' fiches aux deux contrôles', ' records on both checks');
    return count + t(' contre ' + before + ' au départ', ' instead of ' + before + ' initially');
  }
  if (row.outcome === 'found') return identity;
  return '';
}

function rowsByGesture(t: Translate, next: FollowUp) {
  const groups = new Map<string, Group>();
  for (const row of next.results) {
    const gesture = lookup(t, gestures, row.gesture);
    const source = lookup(t, levels, row.level);
    const bothPartial = row.initial === 'observed' && partiallyVisible(row);
    const outcome = bothPartial ? t('Deux contrôles partiels', 'Both checks partial') : currentLabel(t, row);
    const prior = hadIssue(row);
    const showOriginal =
      !bothPartial &&
      (row.outcome !== 'multiple' || row.initial === 'wrong-value' || row.initial === 'observed');
    const note = [currentDetail(t, row), showOriginal ? originalNote(t, row) : ''].filter(Boolean).join(' · ');
    const tone: Severity = positive(row)
      ? 'pass'
      : next.status === 'issues' && row.outcome !== 'unknown' && !stillUnseen(row)
        ? 'fail'
        : 'unknown';
    const key = JSON.stringify([gesture, source, outcome, note, tone]);
    let group = groups.get(key);
    if (!group) {
      group = { gesture, source, outcome, note, tone, prior, repeats: [] };
      groups.set(key, group);
    }
    const repeat = natural(row.repeat);
    if (repeat && !group.repeats.includes(repeat)) group.repeats.push(repeat);
  }
  return Array.from(groups.values(), ({ repeats, ...row }) => {
    const list = repeats.sort((a, b) => a - b).join(', ');
    const trials = !list ? '' : (repeats.length === 1 ? t('Essai ', 'Trial ') : t('Essais ', 'Trials ')) + list;
    return { ...row, trials };
  });
}

export function followUpView(t: Translate, run: Run) {
  const next = run.followUp;
  if (!next) return;
  const checked = next.results.length;
  const attempts = Math.max(checked, natural(next.attempts) ?? 0);
  if (!attempts) return;
  const stats = readbackStats(t, next.results);
  const found = stats.matched;
  const history = next.results.some(hadIssue);
  const pending = attempts - found,
    omitted = attempts - checked;
  const missing = next.results.some((row) => row.outcome === 'missing' && !stillUnseen(row));
  const sqlite = checked > 0 && next.results.every((row) => row.level === 'sqlite');
  const original = Math.max(
    attempts,
    run.results.flatMap((g) => g.trials).filter((trial) => trial.outcome !== 'skipped').length,
  );
  const subset = original > checked;
  const tone: Severity = next.status === 'issues' ? 'fail' : next.status === 'pass' ? 'pass' : 'unknown';
  const ratio = found + '/' + attempts;
  const summary =
    history || stats.visible > found
      ? stats.summary
      : pending
        ? ratio +
          t(' fiches confirmées', ' records verified') +
          ' · ' +
          pending +
          t(' à vérifier', ' to verify')
        : subset
          ? t(
              'Fiches conformes au départ · ' + ratio + ' retrouvées',
              'Initially verified records · ' + ratio + ' found',
            )
          : ratio + t(' fiches retrouvées', ' matching records found');
  const session = sqlite
    ? t('Nouvelle session · SQLite de test', 'Fresh session · Test SQLite database')
    : checked
      ? t('Nouvelle session du navigateur', 'Fresh browser session')
      : t('Vérification en nouvelle session', 'Fresh session check');
  const title =
    session + (subset ? ' · ' + checked + '/' + original + t(' essais couverts', ' trials covered') : '');
  const reads = natural(next.reads);
  const method =
    t('Sans ressaisie ni nouvel envoi', 'No re-entry or resubmission') +
    (reads === null
      ? ''
      : reads === 0
        ? t(' · Aucune lecture', ' · No reads')
        : ' · ' + reads + (reads === 1 ? t(' lecture', ' read') : t(' lectures', ' reads')));
  const gap = !omitted
    ? ''
    : omitted === 1
      ? t(
          'Une fiche n’a pas pu être ciblée ou relue de façon fiable.',
          'One record could not be reliably targeted or read again.',
        )
      : omitted +
        t(
          ' fiches n’ont pas pu être ciblées ou relues de façon fiable.',
          ' records could not be reliably targeted or read again.',
        );
  const caution = missing
    ? sqlite
      ? t(
          'Une absence à la relecture de SQLite ne prouve pas une perte définitive.',
          'A record missing on a later SQLite read does not prove permanent loss.',
        )
      : t(
          'Les données visibles peuvent varier selon la session. Une absence ne prouve pas une perte définitive.',
          'Different sessions can show different data. A missing record does not prove permanent loss.',
        )
    : next.results.some(stillUnseen)
      ? t(
          'Les deux contrôles sans fiche visible ne permettent pas de confirmer l’écriture.',
          'Neither check could confirm the write for the records that remain unseen.',
        )
      : !sqlite && next.results.some((row) => ['changed', 'multiple', 'other-identity'].includes(row.outcome))
        ? t(
            'Les données visibles peuvent varier selon la session. La cause de l’écart reste à établir.',
            'Different sessions can show different data. The cause of the difference remains unverified.',
          )
        : '';
  const first = showFirst(run) ? opening(t, next, omitted) : undefined;
  const scope =
    stats.partial && (!first || next.results.some(issue))
      ? hiddenLimit(t)
      : history && !first && next.results.some((r) => r.outcome === 'changed')
        ? t(
            'Chaque contrôle compare les champs à la saisie prévue.',
            'Both checks compare the fields with the intended input.',
          )
        : '';
  return {
    title,
    history,
    tone,
    summary,
    method,
    scope,
    gap,
    caution,
    elapsedMs: next.elapsedMs,
    rows: rowsByGesture(t, next),
    opening: first,
  };
}

export type FollowUpView = NonNullable<ReturnType<typeof followUpView>>;
