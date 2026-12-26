/** Report the public read-only result. No private checkpoint or probe is needed here. */
import type { RecheckReport, RecheckResult } from '../core/checkpoint';
import type { Severity } from '../core/types';
import { fieldLabel } from './comparison';
import { databaseOverview, databaseResult } from './database-lookup';
import { fieldChips, standalone } from './html';
import { icon } from './icons';
import { gestures, levels, lookup, recheckReasons as reasons, statuses, type Translate } from './labels';
import { dash, duration, matchingFields, quantity, translate, utcDate, version } from './presentation';
import {
  currentLabel,
  hadIssue,
  hiddenDescription,
  hiddenLimit,
  nowReadable,
  originalCount,
  originalLabel,
  originalNote,
  partiallyVisible,
  readbackStats,
  stillUnseen,
} from './readback';

const severity = (row: RecheckResult): Severity => {
  if (stillUnseen(row)) return 'unknown';
  switch (row.outcome) {
    case 'found':
      return 'pass';
    case 'missing':
    case 'changed':
    case 'multiple':
    case 'other-identity':
      return 'fail';
    default:
      return 'unknown';
  }
};

function headline(t: Translate, report: RecheckReport): string {
  const items = report.results;
  if (!items.length) return t('Aucune fiche éligible à relire', 'No records eligible for a later check');
  const issues = items.filter((row) => severity(row) === 'fail');
  if (issues.length === 1) {
    switch (issues[0].outcome) {
      case 'missing':
        return t('Une fiche manque à la relecture', 'One record could not be found');
      case 'changed':
        return t('Une fiche diffère de la saisie', 'One record differs from the intended input');
      case 'multiple':
        return t('Plusieurs fiches pour un même essai', 'One trial now matches multiple records');
      case 'other-identity':
        return t('Un identifiant ne correspond plus', 'One record ID no longer matches');
    }
  }
  if (issues.length && issues.every((r) => r.outcome === 'changed'))
    return issues.length + t(' fiches diffèrent de la saisie', ' records differ from the intended input');
  if (issues.length && issues.every((r) => r.outcome === 'missing'))
    return issues.length + t(' fiches manquent à la relecture', ' records could not be found');
  if (issues.length) return issues.length + t(' écarts à la relecture', ' discrepancies on readback');
  const unseen = items.filter(stillUnseen).length;
  if (unseen)
    return unseen === 1
      ? t('Une fiche reste introuvable', 'One record is still not visible')
      : unseen + t(' fiches restent introuvables', ' records are still not visible');
  if (items.some(partiallyVisible))
    return t('Des champs masqués limitent la vérification', 'Hidden fields prevent full verification');
  if (report.status === 'partial' || items.length < report.attempts || items.some((r) => r.outcome !== 'found'))
    return t('La relecture reste partielle', 'The later check is incomplete');
  if (!items.some(hadIssue))
    return t('Toutes les valeurs contrôlées concordent', 'All checked values still match');
  if (items.every((r) => !hadIssue(r) || r.initial === 'observed')) return nowReadable(t);
  return items.length === 1
    ? t('La fiche correspond maintenant à la saisie', 'The record now matches the intended input')
    : t('Les fiches correspondent maintenant à la saisie', 'The records now match the intended input');
}

function intro(t: Translate, report: RecheckReport) {
  const rows = report.results.filter(hadIssue);
  const problems = [
    {
      initial: 'wrong-value',
      one: t('essai avec écart de valeur', 'trial with a value mismatch'),
      many: t('essais avec écart de valeur', 'trials with value mismatches'),
    },
    {
      initial: 'duplicate',
      one: t('essai avec doublon', 'trial with duplicates'),
      many: t('essais avec doublons', 'trials with duplicates'),
    },
    {
      initial: 'unseen',
      one: t('essai sans fiche visible', 'trial with no visible record'),
      many: t('essais sans fiche visible', 'trials with no visible record'),
    },
    {
      initial: 'observed',
      one: t('essai avec des champs masqués', 'trial with hidden fields'),
      many: t('essais avec des champs masqués', 'trials with hidden fields'),
    },
  ].flatMap((kind) => {
    const count = rows.filter((r) => r.initial === kind.initial).length;
    return count ? [count + ' ' + (count === 1 ? kind.one : kind.many)] : [];
  });
  const history = rows.length
    ? t('Au départ · ', 'Initially · ') + problems.join(', ') + '.'
    : t(
        'Seuls les essais éligibles du premier contrôle sont repris.',
        'Only eligible trials from the original check are revisited.',
      );
  return (
    history +
    t(
      ' HumanTest n’a déclenché aucune nouvelle soumission ni écriture.',
      ' HumanTest made no new submissions or writes.',
    )
  );
}

function limits(t: Translate, report: RecheckReport) {
  const restart = t(
    'HumanTest ne peut pas vérifier si l’application a redémarré entre les deux contrôles.',
    'HumanTest cannot verify whether the app restarted between checks.',
  );
  if (report.results.some(stillUnseen))
    return (
      restart +
      t(
        ' Deux lectures sans fiche visible ne permettent pas de savoir si l’écriture a eu lieu.',
        ' Two checks with no visible record cannot establish whether a write occurred.',
      )
    );
  if (!report.results.some((r) => r.outcome === 'missing')) return restart;
  return (
    restart +
    t(
      ' Une fiche absente à la relecture n’est pas nécessairement perdue.',
      ' A record missing now may still exist.',
    )
  );
}

function legend(t: Translate, report: RecheckReport) {
  const baseline = report.results.some(hadIssue)
    ? t(
        'Les deux contrôles comparent chaque fiche à la saisie prévue.',
        'Both checks compare each record with the intended input.',
      )
    : t(
        'Au départ, chaque essai ci-dessus avait une seule fiche conforme.',
        'Each trial above originally had one matching record.',
      );
  const note = report.results.some(partiallyVisible)
    ? hiddenLimit(t)
    : report.results.some((r) => r.initial === 'wrong-value' && r.outcome === 'changed')
      ? t(
          'Un écart aux deux contrôles peut concerner des valeurs différentes.',
          'Mismatches on both checks can involve different values.',
        )
      : '';
  return [
    baseline,
    note,
    t(
      'Un tiret indique une mesure indisponible ou un identifiant non comparable.',
      'A dash means no measurement or no comparable ID.',
    ),
  ]
    .filter(Boolean)
    .join(' ');
}
const coverage = (t: Translate, report: RecheckReport) =>
  report.results.length +
  '/' +
  quantity(report.attempts) +
  (report.attempts === 1
    ? t(' essai d’origine couvert', ' original trial covered')
    : t(' essais d’origine couverts', ' original trials covered'));
const reads = (t: Translate, report: RecheckReport) =>
  quantity(report.reads) +
  (report.reads === 1 ? t(' lecture tentée', ' read attempted') : t(' lectures tentées', ' reads attempted'));
const identity = (t: Translate, r: RecheckResult) =>
  r.initial === 'duplicate' || r.initial === 'unseen'
    ? dash
    : r.sameIdentity === true
      ? t('Identique', 'Same')
      : r.sameIdentity === false
        ? t('Différent', 'Different')
        : dash;

function currentNote(t: Translate, r: RecheckResult): string {
  if (partiallyVisible(r)) return hiddenDescription(t, r);
  if (r.reason) return lookup(t, reasons, r.reason);
  switch (r.outcome) {
    case 'found':
      if (r.initial === 'observed')
        return t(
          'Tous les champs contrôlés sont maintenant lisibles et correspondent à la saisie.',
          'All checked fields are now visible and match the intended input.',
        );
      if (r.initial === 'duplicate' || r.initial === 'unseen')
        return t(
          'Une seule fiche visible correspond maintenant à la saisie.',
          'One visible record now matches the intended input.',
        );
      if (r.initial === 'wrong-value')
        return r.sameIdentity === true
          ? t(
              'La fiche portant le même identifiant correspond maintenant à la saisie.',
              'The record with the same ID now matches the intended input.',
            )
          : t(
              'Les valeurs correspondent maintenant à la saisie. L’identité de la fiche reste à confirmer.',
              'The values now match the intended input. Record identity is unverified.',
            );
      return r.sameIdentity === true
        ? t(
            'Les champs correspondent à la saisie et l’identifiant est le même qu’au contrôle initial.',
            'The values match the intended input and the record ID is the same as on the initial check.',
          )
        : t(
            'Les valeurs correspondent. L’identité de la fiche reste à confirmer.',
            'The values match. Record identity is unverified.',
          );
    case 'missing':
      if (stillUnseen(r))
        return t(
          'Toujours aucune fiche attribuable à cet essai. L’enregistrement reste incertain.',
          'There is still no record in the inspected source. The write is unverified.',
        );
      return t(
        'La fiche n’apparaît pas dans la liste relue. Une absence ne prouve pas une suppression.',
        'The record is absent from the inspected list. This does not establish deletion.',
      );
    case 'changed': {
      const names = r.fields.flatMap((f, i) => (f.state === 'different' ? [fieldLabel(t, r.fields, i)] : []));
      return names.length
        ? t('Champs différents de la saisie à cette lecture', 'Fields differing from input on this read') +
            ' · ' +
            names.join(', ')
        : t('Les valeurs diffèrent de la saisie initiale.', 'Values differ from the original input.');
    }
    case 'multiple':
      return r.initial === 'duplicate'
        ? t(
            'Plusieurs fiches correspondent toujours au même essai.',
            'Multiple records still match the same trial.',
          )
        : t(
            'Plusieurs fiches correspondent maintenant au même essai.',
            'Multiple records now match the same trial.',
          );
    case 'other-identity':
      return t(
        'La fiche retrouvée porte un autre identifiant. On ne peut pas confirmer qu’il s’agit de la fiche initiale.',
        'The matching record has a different ID. It cannot be confirmed as the original record.',
      );
    default:
      return t(
        'Les données disponibles ne permettent pas de conclure.',
        'The available evidence is inconclusive.',
      );
  }
}

function viewOf(report: RecheckReport) {
  const t = translate(report);
  const database = report.lookup === true;
  const history = !database && report.results.some(hadIssue);
  const overview = database
    ? databaseOverview(t, report)
    : {
        title: t('Relecture ultérieure', 'Later check'),
        heading: headline(t, report),
        intro: intro(t, report),
        legend: legend(t, report),
        limits: limits(t, report),
        first: t('Contrôle initial', 'Original check'),
        second: t('Relecture', 'Later check'),
        columns: [
          t('Au départ', 'Initially'),
          t('Maintenant', 'Now'),
          t('Identifiant', 'Record ID'),
          t('Champs', 'Fields'),
        ],
      };
  const rows = report.results.map((r) => {
    const observation = database
      ? databaseResult(t, r)
      : {
          before: originalCount(r),
          current: currentLabel(t, r),
          tone: severity(r),
          explanation: [originalNote(t, r), currentNote(t, r)].filter(Boolean).join(' '),
        };
    return {
      ...observation,
      earlier: history ? originalLabel(t, r) : '',
      alert: database ? r.prior !== 'confirmed' : hadIssue(r),
      trial: r,
      name: lookup(t, gestures, r.gesture),
      values: [
        observation.before,
        quantity(r.count),
        ...(database ? [] : [identity(t, r)]),
        matchingFields([r.fields]),
      ],
      source: lookup(t, levels, r.level),
    };
  });
  const firstIssue = rows.findIndex((r) => r.tone === 'fail');
  const firstUnknown = rows.findIndex((r) => r.tone === 'unknown');
  const earlierIssue = rows.findIndex((r) => r.alert);
  const selected = [firstIssue, firstUnknown, earlierIssue].find((i) => i >= 0) ?? 0;
  return {
    ...overview,
    t,
    database,
    rows,
    selected,
    totals: readbackStats(t, report.results).summary,
    status: lookup(t, statuses, report.status),
    originalDate: utcDate(t, report.initialAt, true),
    currentDate: utcDate(t, report.generatedAt, true),
  };
}
type View = ReturnType<typeof viewOf>;

/** Keep a line per trial in the table, but explain a repeated finding only once.
 * The attribution stays explicit when gestures have different read sources. */
function findingNotes({ t, rows, database }: View): string[] {
  const sources = new Set(rows.map((row) => row.source));
  const notes = new Map<string, Map<string, string[]>>();
  for (const row of rows) {
    if (row.tone === 'pass' && (database || !row.alert)) continue;
    const names = notes.get(row.explanation) ?? new Map<string, string[]>();
    const name = row.name + (sources.size > 1 ? ' · ' + row.source : '');
    const trials = names.get(name) ?? [];
    trials.push(quantity(row.trial.repeat));
    names.set(name, trials);
    notes.set(row.explanation, names);
  }
  const lines = ['Sources · ' + [...sources].join(', ')];
  for (const [note, names] of notes) {
    const labels = Array.from(names, ([name, trials]) => {
      const label = trials.length === 1 ? t('Essai', 'Trial') : t('Essais', 'Trials');
      return name + ' · ' + label + ' ' + trials.join(', ');
    });
    if (labels.length === 1) lines.push('  ' + labels[0] + ' · ' + note);
    else lines.push('  ' + note, ...labels.map((label) => '    ' + label));
  }
  return lines;
}

export function renderRecheckText(report: RecheckReport): string {
  const view = viewOf(report);
  const { t, rows, columns, database } = view;
  const lines = [
    'HumanTest ' + version(report.version) + '  ·  ' + view.title + '  ·  [' + view.status.toUpperCase() + ']',
    view.heading,
    ...(view.totals ? [view.totals] : []),
    view.intro,
    '',
    view.first + '  ·  ' + view.originalDate,
    view.second + '  ·  ' + view.currentDate,
    coverage(t, report) + '  ·  ' + reads(t, report) + '  ·  ' + duration(t, report.elapsedMs),
  ];
  if (rows.length) {
    const headers = [
      t('Geste', 'Gesture'),
      t('Essai', 'Trial'),
      ...(database ? columns : [t('Avant', 'Before'), t('Actuel', 'Now'), 'ID', t('Champs', 'Fields')]),
      t('Diagnostic', 'Finding'),
    ];
    const data = rows.map((row) => {
      const values = [...row.values];
      if (row.earlier) values[0] += ' ' + row.earlier;
      return [row.name, quantity(row.trial.repeat), ...values, row.current];
    });
    const widths = headers.map((h, i) => Math.max(h.length, ...data.map((row) => row[i].length)));
    const line = (values: string[]) =>
      values
        .map((v, i) =>
          i === 0 || (database && i === 2)
            ? v.padEnd(widths[i])
            : i === values.length - 1
              ? v
              : v.padStart(widths[i]),
        )
        .join('  ');
    lines.push('', line(headers), line(widths.map((w) => '-'.repeat(w))), ...data.map(line), '');
    lines.push(...findingNotes(view), '', view.legend);
  }
  lines.push(view.limits);
  return lines.join('\n');
}

function rowHtml(view: View, index: number): string {
  const { t, columns, database } = view;
  const { trial: r, tone, name, values, earlier, alert, current, source, explanation } = view.rows[index];
  return `<details class="check-row" data-print-all${index === view.selected ? ' open' : ''}>
    <summary>
      <span class="check-name"><span class="action-icon">${icon(r.gesture, 18)}</span>
        <span>${name}<small>${t('Essai', 'Trial')} ${quantity(r.repeat)}</small></span>
      </span>
      ${values
        .map(
          (value, i) => `<span class="check-value${database && i === 0 ? ' prior' : ''}">
        <span>${columns[i]}</span><b>${value}</b>${i === 0 && earlier ? `<small class="${alert ? 'warning' : 'pass'}">${earlier}</small>` : ''}</span>`,
        )
        .join('')}
      <span class="state ${tone}">${icon(tone, 15)}${current}${icon('right', 15)}</span>
    </summary>
    <div class="details">
      <div class="between">
        <h3>${icon('source', 16)}${source}</h3>
        <span>${t('Lectures identiques de suite', 'Consecutive identical reads')} · ${quantity(r.stableReads)}</span>
      </div>
      <p>${explanation}</p>
      ${fieldChips(t, r.fields)}
    </div>
  </details>`;
}

export function renderRecheckHtml(report: RecheckReport): string {
  const view = viewOf(report);
  const { t, title, rows, columns } = view;
  const tone = report.status === 'issues' ? 'fail' : report.status === 'pass' ? 'pass' : 'unknown';
  const html = `<article class="recheck${view.database ? ' database-lookup' : ''}" aria-labelledby="headline">
    <div class="eyebrow between"><span class="case-name">${title} / ${t('Lecture seule', 'Read only')}</span>
      <span class="mark ${tone}">${icon(tone, 16)}${view.status}</span></div>
    <h2 id="headline">${view.heading}</h2>
    <p class="intro">${view.intro}</p>
    <div class="stats">
      ${view.totals ? `<span class="readback-total">${view.totals}</span>` : ''}
      <span>${icon('observe', 16)}${coverage(t, report)}</span>
      <span>${icon('source', 15)}${reads(t, report)}</span>
      <span>${icon('clock', 15)}${duration(t, report.elapsedMs)}</span>
    </div>
    <div class="dates">
      <span>${view.first}<time>${view.originalDate}</time></span>
      ${icon('right', 18)}
      <span>${view.second}<time>${view.currentDate}</time></span>
    </div>
    ${
      rows.length
        ? `<section class="comparison" aria-label="${t('Comparaison par essai', 'Comparison by trial')}">
      <div class="check-labels" aria-hidden="true">
        <span>${t('Geste initial', 'Original gesture')}</span>
        ${columns.map((c) => `<span>${c}</span>`).join('')}<span>${t('Diagnostic', 'Finding')}</span>
      </div>
      ${rows.map((_, i) => rowHtml(view, i)).join('')}
      <p class="check-legend">${view.legend}</p>
    </section>`
        : ''
    }
  </article>
  <footer><div class="limits">${icon('info', 16)}<p>${view.limits}</p></div></footer>`;
  return standalone(t, report, title, html);
}
