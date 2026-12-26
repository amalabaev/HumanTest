import type { Language } from '../core/types';
import type { ReviewResult } from '../review/types';
import { makeReviewView, type ReviewView } from '../review/view';
import { el, icon, sampleFile, samples, type Sample } from './dom';

type Group = ReviewView['groups'][number];
type Detail = Group['details'][number];
const symbols = { pass: 'tick', fail: 'close', unknown: 'clock', skip: 'minus' };

function totals(view: ReviewView) {
  const { t, compare, groups, metrics } = view;
  const chart = el('div', 'chart', el('h3', '', t('Essais conformes', 'Verified trials')));
  const names = {
    pass: t('Conforme', 'Verified'),
    fail: t('Anomalie', 'Issue'),
    unknown: t('Incomplet', 'Incomplete'),
    skip: t('Non testé', 'Not tested'),
  };
  const visible = new Set<keyof typeof names>();
  for (const [index, metric] of metrics.entries()) {
    const bars = el('span', 'bars');
    bars.setAttribute('aria-hidden', 'true');
    const key = compare && index === 0 ? 'before' : 'after';
    for (const group of groups) {
      for (const tone of group[key].marks) {
        visible.add(tone);
        bars.append(el('span', 'mark ' + tone, icon(symbols[tone])));
      }
    }
    if (bars.childElementCount > 12) bars.classList.add('dense');
    chart.append(
      el(
        'div',
        'meter',
        el('span', 'meter-name', metric.name),
        bars,
        el('strong', 'ratio', metric.verified + '/' + metric.requested),
        el('span', 'sr', metric.stats.join(' · ')),
      ),
    );
  }
  const legend = el('div', 'legend');
  for (const tone of visible) {
    legend.append(el('span', 'key', el('span', 'mark ' + tone, icon(symbols[tone])), names[tone]));
  }
  chart.append(legend);
  return chart;
}

function observations(view: ReviewView, report: ReviewResult, sample?: Sample) {
  const { t, warning, summary, notes } = view;
  // Explain the supplied fixtures in context. Never infer a personal file's
  // subject from its filename or apply these descriptions to local inputs.
  const enter = report.trials.filter((a) => a.gesture === 'enter-field');
  if (
    sample === 'fix' &&
    report.decision === 'fixed' &&
    !warning &&
    enter.length === 2 &&
    enter.every((a) => a.before?.different.includes('publisher') && a.change === 'resolved')
  )
    return [
      t(
        'Avec Entrée dans le champ, l’éditeur relu différait de celui saisi. Les deux nouveaux essais retrouvent la valeur attendue.',
        'The publisher was wrong after pressing Enter in a field. Both new trials read back the expected value.',
      ),
      ...notes,
    ];
  if (
    sample === 'reduced' &&
    report.gaps.length === 1 &&
    report.gaps[0] === 'trial-removed' &&
    enter.length === 2 &&
    enter.every((a) => a.change === 'removed' && a.before?.status === 'issue') &&
    !warning &&
    notes.length === 1
  )
    return [
      t(
        'Le second rapport omet les deux essais avec Entrée dans le champ, ceux qui révélaient le défaut.',
        'The second report omits the two Enter-in-field trials that exposed the bug.',
      ),
    ];
  if (
    sample === 'error' &&
    report.trials.length === 8 &&
    report.trials.every(
      ({ after }) =>
        after?.writes === 1 &&
        after.httpErrors.includes(500) &&
        after.recheck === 'found' &&
        after.records === 1,
    )
  )
    return [
      t(
        'Les huit requêtes ont reçu une erreur HTTP 500. Une nouvelle session retrouve les huit fiches. Un nouvel envoi risque de créer des doublons.',
        'All eight submissions returned HTTP 500. A fresh session found all eight records. Retrying could create duplicates.',
      ),
      ...notes,
    ];
  return [warning, summary, ...notes].filter(Boolean);
}

function verdict(view: ReviewView, report: ReviewResult, sample?: Sample) {
  const { t, compare, heading, tone } = view;
  const context =
    sample === 'fix'
      ? t('Bibliothèque fictive · Essais réels', 'Demo library · Measured')
      : sample === 'reduced'
        ? t('Bibliothèque fictive · Simulation', 'Demo library · Simulated')
        : sample === 'error'
          ? t('Annuaire fictif · Essais réels', 'Demo directory · Measured')
          : compare
            ? t('Tes deux exports', 'Your two exports')
            : t('Ton export', 'Your export');
  const diagnosis = el(
    'div',
    'diagnosis',
    el('span', 'context', icon(tone === 'pass' ? 'check' : tone === 'unknown' ? 'clock' : 'alert'), context),
    el('h2', '', heading),
  );
  const notes = observations(view, report, sample);
  if (!notes.length && compare && report.sameScenario)
    notes.push(
      t('Même scénario déclaré pour les deux exports.', 'Both exports declared to cover the same scenario.'),
    );
  if (notes.length) {
    diagnosis.append(el('p', '', notes[0]));
    if (notes.length > 1)
      diagnosis.append(el('ul', 'note-list', ...notes.slice(1).map((note) => el('li', '', note))));
  }
  return el('div', 'verdict ' + tone, diagnosis, totals(view));
}

function details(row: Detail, view: ReviewView) {
  const pair = el('div', 'pair');
  const observations = view.compare
    ? ([
        [view.beforeName, row.before],
        [view.afterName, row.after],
      ] as const)
    : ([[view.afterName, row.after]] as const);
  for (const [name, item] of observations) {
    const itemTitle = el('h4', item.tone, icon(symbols[item.tone]), name + ' · ' + item.title);
    const record = el('div', 'facts', itemTitle);
    for (const fact of item.facts) record.append(el('p', '', fact));
    if (item.alerts.length) record.append(el('ul', '', ...item.alerts.map((alert) => el('li', '', alert))));
    pair.append(record);
  }
  return el(
    'div',
    'case-detail',
    el('h3', 'trial-name', [row.label, row.change].filter(Boolean).join(' · ')),
    pair,
    ...row.limits.map((limit) => el('p', 'limit', limit)),
  );
}

function disclosure(group: Group, view: ReviewView) {
  const summary = el('summary', 'row', el('span', 'gesture', icon(group.gesture), group.name));
  for (const [i, metric] of view.metrics.entries()) {
    const score = view.compare && i === 0 ? group.before : group.after;
    summary.append(el('span', 'score', el('span', 'metric-name', metric.name + ' '), score.ratio));
  }
  summary.append(
    el('span', 'badge ' + group.tone, icon(symbols[group.tone]), group.label),
    el('span', 'expander', icon('chevron')),
  );
  const item = el('details', '', summary, ...group.details.map((row) => details(row, view)));
  item.dataset.gesture = group.gesture;
  return item;
}

function saveReview(report: ReviewResult) {
  const link = el('a', '');
  link.download = 'humantest-review.json';
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1500);
}

function breakdown(view: ReviewView, report: ReviewResult) {
  const { t, groups, metrics, compare } = view;
  const download = el('button', 'secondary', icon('down'), t('Bilan JSON', 'Review JSON'));
  download.type = 'button';
  download.addEventListener('click', () => saveReview(report));
  const header = el(
    'div',
    'section-title',
    el('h2', '', t('Résultats par geste', 'Results by gesture')),
    download,
  );
  const labels = el(
    'div',
    'row headings',
    el('span', '', t('Geste', 'Gesture')),
    ...metrics.map((metric) => el('span', '', metric.name)),
    el('span', '', compare ? t('Évolution', 'Change') : t('Diagnostic', 'Finding')),
  );
  const table = el(
    'div',
    compare ? 'rows compare' : 'rows',
    labels,
    ...groups.map((group) => disclosure(group, view)),
  );
  return el('section', 'panel', header, table);
}

function sampleLinks(sample: Sample, view: ReviewView) {
  const row = el('div', 'downloads', el('strong', '', view.t('Exports d’exemple', 'Sample exports')));
  for (const file of samples[sample]) {
    const anchor = el('a', '', icon('doc'), file + '.json');
    anchor.href = sampleFile(file);
    anchor.download = file + '.json';
    row.append(anchor);
  }
  return row;
}

export function renderResults(report: ReviewResult, lang: Language, sample?: Sample) {
  const view = makeReviewView(report, lang, 'web');
  const output = document.createDocumentFragment();
  output.append(verdict(view, report, sample), breakdown(view, report));
  if (sample) output.append(sampleLinks(sample, view));
  output.append(el('p', 'scope', view.limits.slice(-2).join(' ')));
  return { output, title: view.heading };
}
