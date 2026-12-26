import { createHash } from 'node:crypto';
import type { Language } from '../core/types';
import { icon, logo, symbols } from '../report/icons';
import { script } from '../report/client';
import type { ReviewResult } from './types';
import { makeReviewView, type ReviewView } from './view';
import { reviewStyles } from './view-styles';

type Row = ReviewView['groups'][number];
type Entry = Row['details'][number];
type Observation = Entry['after'];

const join = (parts: string[]) => parts.filter(Boolean).join(' · ');

export { renderReviewText } from './text';

function metrics(v: ReviewView): string {
  const { t } = v;
  const rows = v.metrics.map(
    (m) =>
      `<div class="metric"><dt>${m.name}</dt>
      <dd><span class="number">${m.verified}<span> / ${m.requested}</span></span>
        ${m.label}</dd>
      <dd class="info">${m.stats.map((text) => `<span>${text}</span>`).join('')}</dd>
    </div>`,
  );
  return `<dl class="metrics" aria-label="${t('Essais vérifiés sur les essais prévus', 'Verified out of planned trials')}">${rows.join('')}</dl>`;
}

function observation(name: string, a: Observation): string {
  return `<div class="observation ${a.tone}">
    <p class="caption">${name}<span class="state">${icon(a.tone, 16)}${a.title}</span></p>
    ${a.facts.map((line) => `<p>${line}</p>`).join('')}
    ${a.alerts.length ? `<ul>${a.alerts.map((line) => `<li>${line}</li>`).join('')}</ul>` : ''}
  </div>`;
}

function trial(v: ReviewView, entry: Entry, row: Row): string {
  return `<section class="trial">
    <h3>${join([entry.label, entry.change === row.label ? '' : entry.change])}</h3>
    ${entry.limits.length ? `<p class="trial-gaps">${join(entry.limits)}</p>` : ''}
    <div class="pair">
      ${v.compare ? observation(v.beforeName, entry.before) : ''}
      ${observation(v.afterName, entry.after)}
    </div>
  </section>`;
}

function score(name: string, data: Row['after']): string {
  const marks = data.marks.map((tone) => `<span class="${tone}">${icon(tone, 16)}</span>`).join('');
  return `<span class="score">
    <span class="column">${name}</span><b>${data.ratio}</b>
    <span class="marks" aria-hidden="true">${marks}</span>
  </span>`;
}

function gestures(v: ReviewView) {
  const { t } = v;
  if (!v.groups.length) return `<p>${t('Aucun essai à afficher.', 'No trials to show.')}</p>`;
  const rows = v.groups.map(
    (row, index) =>
      `<details data-print-all${index === v.active ? ' open' : ''}>
      <summary class="grid">
        <span class="gesture">${icon(row.gesture, 18)}${row.name}</span>
        ${v.compare ? score(v.beforeName, row.before) : ''}
        ${score(v.afterName, row.after)}
        <span class="state ${row.tone}">${icon(row.tone, 16)}${row.label}</span>
        ${icon('down', 16)}
      </summary>
      <div class="body">${row.details.map((entry) => trial(v, entry, row)).join('')}</div>
    </details>`,
  );
  return `<section aria-labelledby="trials">
    <div class="section-heading"><h2 id="trials">${t('Résultats par geste', 'Results by gesture')}</h2>
      <p>${t('Essais vérifiés / prévus', 'Verified / planned trials')}</p></div>
    <div class="table">
      <div class="grid labels" aria-hidden="true"><span>${t('Geste', 'Gesture')}</span>
        ${v.compare ? `<span>${v.beforeName}</span>` : ''}<span>${v.afterName}</span>
        <span>${v.compare ? t('Évolution', 'Change') : t('Bilan', 'Result')}</span>
      </div>
      ${rows.join('')}
    </div>
  </section>`;
}

function notices(v: ReviewView): string {
  const { t } = v;
  return [
    v.warning && `<p class="warning">${icon('warning', 18)}<span>${v.warning}</span></p>`,
    v.notes.length
      ? `<section class="notes" aria-labelledby="scope"><h2 id="scope">${t('Limites du contrôle', 'Limits of this check')}</h2>
      <ul>${v.notes.map((note) => `<li>${note}</li>`).join('')}</ul></section>`
      : '',
  ].join('');
}

/** Only the fixed, hashed assets run. Details and the complete text also work without JavaScript. */
export function renderReviewHtml(result: ReviewResult, lang: Language): string {
  const v = makeReviewView(result, lang);
  const { t } = v;
  const digest = (source: string) => createHash('sha256').update(source, 'utf8').digest('base64');
  const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${digest(reviewStyles)}'; script-src 'sha256-${digest(script)}'`;
  return `<!doctype html>
<html lang="${t('fr', 'en')}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HumanTest · ${v.mode} · ${v.heading}</title>
<style>${reviewStyles}</style><script>${script}</script>
</head>
<body>
${symbols}
<a class="skip-link" href="#results">${t('Aller aux résultats', 'Skip to results')}</a>
<div class="frame ${v.compare ? 'compare' : 'audit'}">
  <header>
    <div class="brand">${logo} HumanTest</div>
    <button id="print">${icon('print', 16)}${t('Imprimer', 'Print')}</button>
  </header>
  <main id="results" tabindex="-1">
    <p class="eyebrow">${v.mode}</p>
    <h1 class="${v.tone}">${icon(v.tone, 32)}${v.heading}</h1>
    ${v.summary ? `<p class="finding">${v.summary}</p>` : ''}
    ${metrics(v)}
    ${notices(v)}
    ${gestures(v)}
  </main>
  <footer>${icon('info', 16)}<div>${v.limits.map((line) => `<p>${line}</p>`).join('')}</div></footer>
</div>
</body></html>`;
}
