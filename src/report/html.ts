import { createHash } from 'node:crypto';
import type { AuditReport, FieldResult, GestureResult, Run, Severity, Trial } from '../core/types';
import {
  bases,
  caseTitle,
  fieldStates,
  findings,
  gestureHints,
  gestures,
  levels,
  lookup,
  origins,
  scopes,
  type Translate,
  verdicts,
} from './labels';
import {
  counts,
  coverage,
  dash,
  duration,
  entryLabel,
  entrySummary,
  firstGesture,
  firstRun,
  firstTrial,
  httpErrors,
  lead,
  listAndDetail,
  numeric,
  observationLimits,
  observedCount,
  quantity,
  responseList,
  retrySummary,
  severityOf,
  statusLabel,
  statusTone,
  suggestion,
  tone,
  translate,
  trialNotes,
  utcDate,
  version,
} from './presentation';
import { fieldComparisons, fieldLabel } from './comparison';
import { followUpView, type FollowUpView } from './followup';
import { icon, logo, symbols } from './icons';
import { script } from './client';
import { styles } from './styles';
import { exportAction, exportScript } from './export';

/** Only translated labels, counters, safe metadata and the validated evidence projection.
 * Never embed the original report, event payloads or file paths. */
const digest = (source: string) => createHash('sha256').update(source, 'utf8').digest('base64');
const mark = (s: Severity, label: string) => `<span class="mark ${s}">${icon(s, 16)}${label}</span>`;
const term = (name: string, value: string) => `<div><dt>${name}</dt><dd>${value}</dd></div>`;
const idx = (n: number) => String(n + 1).padStart(2, '0');
const badge = (s: Severity, label: string) =>
  `<span class="state ${s}">${icon(s, 15)}<span>${label}</span></span>`;

function timeline(t: Translate, trial: Trial): string {
  const before = trial.reasons.includes('before-submit');
  const start = before ? null : numeric(trial.firstSeenMs);
  const end = numeric(trial.observedMs);
  if (!end) return '';
  const valid = start !== null && start <= end;
  const x = valid ? Math.max(0.5, Math.min(99.5, Math.round((start / end) * 1000) / 10)) : null;
  return `<div class="timeline">
    <div class="between"><span>${t('Observation après le geste', 'Observation after action')}</span>
      <b>${duration(t, end)}</b></div>
    <svg aria-hidden="true" width="100%" height="14">
      <rect x="0" y="5" height="4" width="100%" rx="2" fill="#54736e"/>
      ${
        x === null
          ? ''
          : `<rect x="0" y="5" height="4" width="${x}%" rx="2" fill="#a9eac3"/>
      <circle cx="${x}%" cy="7" r="5" stroke="#173e39" stroke-width="1.8" fill="#d7ffa5"/>`
      }
    </svg>
    <span>${
      before
        ? t('Fiche visible avant la validation', 'Record visible before submission')
        : t('Première trace de la fiche', 'Record first seen') + ' · ' + (valid ? duration(t, start) : dash)
    }</span>
  </div>`;
}

function fields(t: Translate, trial: Trial): string {
  const compared = fieldComparisons(t, trial);
  if (compared.length) {
    const value = (state: 'equal' | 'different' | 'hidden') => {
      const s = state === 'equal' ? 'pass' : state === 'different' ? 'fail' : 'skip';
      const text = state === 'hidden' ? t('Non vérifié', 'Unverified') : lookup(t, fieldStates, state);
      return `<span role="cell" class="${s}">${icon(s, 14)}${text}</span>`;
    };
    return `<div role="table" class="field-matrix" aria-label="${t('Comparaison avec la saisie prévue', 'Comparison against intended input')}">
      <div role="row">
        <span role="columnheader">${t('Champ', 'Field')}</span>
        <span role="columnheader">${t('À l’envoi', 'In request')}</span>
        <span role="columnheader">${t('À la relecture', 'On readback')}</span>
      </div>
      ${compared
        .map(
          (row) => `<div role="row"><span role="rowheader">${row.name}</span>
        ${value(row.sent)}${value(row.read)}</div>`,
        )
        .join('')}
    </div>`;
  }
  return fieldChips(t, trial.evidence.fields);
}

export function fieldChips(t: Translate, list: FieldResult[]): string {
  if (!list.length) return '';
  return `<ul class="fields" aria-label="${t('Champs contrôlés', 'Checked fields')}">${list
    .map((f, i) => {
      const s = f.state === 'different' ? 'fail' : f.state === 'equal' ? 'pass' : 'skip';
      const state = lookup(t, fieldStates, f.state);
      return `<li class="${s}" title="${state}">${icon(s, 15)}${fieldLabel(t, list, i)}
        <span class="${s === 'skip' ? 'unreadable' : 'sr'}"> · ${state}</span></li>`;
    })
    .join('')}</ul>`;
}

function technical(t: Translate, trial: Trial): string {
  const e = trial.evidence,
    s = trial.signals;
  const pages = numeric(e.pages);
  const errors = httpErrors([trial]);
  const entry = entryLabel(t, trial);
  return `<details class="technical">
    <summary>${icon('down', 15)}${t('Détail des mesures', 'Measurement details')}</summary>
    <dl>
      ${term(t('Source découverte', 'Discovery method'), e.origin ? lookup(t, origins, e.origin) : dash)}
      ${trial.database ? term(t('Lectures SQLite, contrôle initial inclus', 'SQLite reads including baseline'), quantity(trial.database.reads)) : ''}
      ${term(t('Lien avec l’essai', 'Linked by'), lookup(t, bases, e.basis))}
      ${term(t('Lecture', 'Readback'), lookup(t, findings, e.finding))}
      ${term(t('Soumissions', 'Submits'), quantity(s.submissions))}
      ${term(t('Requêtes d’écriture', 'Write requests'), quantity(s.writes))}
      ${term(t('Résultats relus', 'Results read back'), quantity(observedCount(trial)))}
      ${term(t('Acceptées', 'Accepted'), quantity(s.accepted))}
      ${term(t('Refusées', 'Rejected'), quantity(s.rejected))}
      ${term(t('En erreur', 'Failed'), quantity(s.failed))}
      ${errors ? term(t('Erreurs à l’envoi', 'Write errors'), errors) : ''}
      ${term(t('Relectures tentées', 'Attempted reads'), quantity(s.readAttempts))}
      ${term(t('Lectures identiques de suite', 'Consecutive identical reads'), quantity(e.stableReads))}
      ${pages !== null && pages > 1 ? term(t('Pages parcourues', 'Pages checked'), quantity(pages)) : ''}
      ${term(t('Requêtes bloquées', 'Blocked requests'), quantity(s.blocked))}
      ${entry ? term(t('Accès au formulaire', 'Form entry'), entry) : ''}
    </dl>
    <p>${t(
      'Les mesures décrivent cet essai dans sa fenêtre d’observation. Un accusé de réception ne garantit pas une sauvegarde durable.',
      'Measurements describe this trial during its observation window. An acknowledgement does not guarantee lasting persistence.',
    )}</p>
  </details>`;
}

function discovery(t: Translate, trial: Trial): string {
  const e = trial.evidence;
  if (e.level === 'rest' || e.level === 'graphql' || e.level === 'html') {
    switch (e.origin) {
      case 'list-and-detail':
        return listAndDetail(t);
      case 'observed-list':
        return t(
          'HumanTest a relu la liste consultée par l’application.',
          'HumanTest rechecked the list accessed by the app.',
        );
      case 'linked-list':
        return t(
          'HumanTest a suivi un lien du formulaire vers la liste des fiches.',
          'HumanTest followed a link from the form to the list of records.',
        );
      case 'response-list':
        return responseList(t);
      case 'observed-detail':
        return t(
          'HumanTest a relu une fiche consultée par l’application.',
          'HumanTest rechecked a record accessed by the app.',
        );
      case 'write-location':
        return t(
          'HumanTest a consulté la ressource indiquée par la réponse à l’écriture.',
          'HumanTest checked the resource identified by the write response.',
        );
      case 'collection':
        return t(
          'HumanTest a déduit la liste à consulter de la requête de création.',
          'HumanTest inferred the list to check from the creation request.',
        );
      case 'project':
        return t(
          'Un indice du projet a permis de retrouver la source à consulter.',
          'A project hint identified the source to check.',
        );
      case 'query':
        return t(
          'HumanTest a relancé la requête de lecture observée dans l’application.',
          'HumanTest repeated the read query observed in the app.',
        );
    }
  }
  return lookup(t, scopes, e.level);
}

function trialDetail(t: Translate, run: Run, trial: Trial, prefix: string, i: number, active: boolean): string {
  const e = trial.evidence;
  const skipped = trial.outcome === 'skipped';
  const why = trialNotes(t, trial);
  const hint = suggestion(t, trial, run);
  const note = skipped
    ? why.shift() ||
      t('Ce geste est exclu de la comparaison.', 'This gesture was excluded from the comparison.')
    : discovery(t, trial);
  if (why.includes(note)) why.splice(why.indexOf(note), 1);
  const source = skipped ? t('Contrôle préalable', 'Preflight check') : lookup(t, levels, e.level);
  const collection =
    skipped || e.level === 'none' || e.level === 'form-only'
      ? ''
      : e.collection
        ? t('Collection', 'Collection')
        : t('Vue limitée', 'Limited view');
  const showFacts = !skipped || trial.signals.submissions || trial.signals.writes;
  const secondary = trial.database?.surface;
  return `<section id="${prefix}-trial-${i}" data-trial data-active="${active}" class="trial"
      aria-label="${t('Essai', 'Trial')} ${i + 1}">
    <h4 class="plain-label">${t('Essai', 'Trial')} ${i + 1}</h4>
    <div class="proof">
      <div class="source">
        <h4>${icon(skipped ? 'skip' : 'source', 18)}${source}${collection ? `<small>${collection}</small>` : ''}</h4>
        ${note ? `<p>${note}</p>` : ''}
        ${showFacts ? fields(t, trial) : ''}
      </div>
      <div class="reading">
        <div class="between">${badge(severityOf(trial.outcome), lookup(t, verdicts, trial.outcome))}
          <span class="duration">${icon('clock', 14)}${duration(t, trial.elapsedMs)}</span></div>
        ${showFacts ? timeline(t, trial) : ''}
        ${
          showFacts && secondary
            ? `<section class="source also-read" aria-label="${t('Source complémentaire', 'Additional source')}">
          <h4>${icon('source', 16)}${lookup(t, levels, secondary.level)}<small>${lookup(t, findings, secondary.finding)}</small></h4>
          <p>${t('Fiches retrouvées', 'Records found')} · ${quantity(secondary.count)} &nbsp; ${t('Lectures stables', 'Stable reads')} · ${quantity(secondary.stableReads)}</p>
          ${fieldChips(t, secondary.fields)}
        </section>`
            : ''
        }
      </div>
    </div>
    ${
      why.length || hint
        ? `<ul class="reasons">
      ${why.map((text) => `<li>${icon('info', 16)}<span>${text}</span></li>`).join('')}
      ${hint ? `<li>${icon('probe', 16)}<span><b>${t('Piste', 'Check')}</b> · ${hint}</span></li>` : ''}
    </ul>`
        : ''
    }
    ${showFacts ? technical(t, trial) : ''}
  </section>`;
}

function detail(t: Translate, run: Run, group: GestureResult, prefix: string, active: boolean): string {
  const selected = firstTrial(group, run);
  const tabs =
    group.trials.length > 1
      ? `<div role="group" class="switch" aria-label="${t('Comparer les essais', 'Compare trials')}">
      ${group.trials
        .map(
          (trial, i) => `<button class="pick-trial" data-choice="trial" aria-pressed="${i === selected}"
        title="${lookup(t, verdicts, trial.outcome)}" aria-controls="${prefix}-trial-${i}">
        ${!group.consistent ? icon(severityOf(trial.outcome), 15) : ''}${t('Essai', 'Trial')} ${i + 1}</button>`,
        )
        .join('')}
    </div>`
      : '';
  return `<section class="details" id="${prefix}" data-gesture data-active="${active}" aria-labelledby="${prefix}-label">
    <div class="between detail-head">
      <h3 id="${prefix}-label">${icon(group.gesture, 19)}${lookup(t, gestures, group.gesture)}</h3>${tabs}
    </div>
    ${
      group.trials.map((trial, i) => trialDetail(t, run, trial, prefix, i, selected === i)).join('') ||
      `<p>${t('Aucun essai disponible.', 'No trial available.')}</p>`
    }
  </section>`;
}

function table(t: Translate, run: Run, key: string, selected: number): string {
  const form = t('Soumissions', 'Submits');
  const writes = t('Req. d’écriture', 'Write requests');
  const records = t('Fiches relues', 'Records found');
  const fields = t('Champs', 'Fields');
  const label = run.followUp
    ? t('Comparer les gestes du contrôle initial', 'Compare gestures from the initial check')
    : t('Comparer les gestes', 'Compare gestures');
  const legend = [
    [form, t('Événements de soumission observés sur le formulaire.', 'Submit events observed on the form.')],
    [
      writes,
      t(
        'Requêtes d’écriture liées au formulaire, indépendamment de leur acceptation.',
        'Write requests associated with the form, including rejected attempts.',
      ),
    ],
    [
      records,
      t(
        'Résultats liés à l’essai dans la source relue. Un tiret signifie que la mesure manque.',
        'Results linked to the trial in the inspected source. A dash means the measurement is unavailable.',
      ),
    ],
    [
      fields,
      t(
        'Champs conformes à la relecture sur le nombre de champs suivis. Les champs non pilotés sont exclus.',
        'Matching fields on readback out of all tracked fields. Uncontrolled fields are excluded.',
      ),
    ],
  ];
  const cell = (name: string, count: string, kind = '') => `<td role="cell" class="value ${kind}">
      <span aria-hidden="true" class="mini">${name}</span><b>${count}</b></td>`;
  let differs = false;
  const rows = run.results
    .map((g, i) => {
      const prefix = key + '-gesture-' + i;
      const c = counts(g);
      if (
        [c.submissions, c.writes, c.records, c.fields].some(
          (s) => s.includes('*') || s.includes('↕') || s.includes('–'),
        )
      )
        differs = true;
      return `<tr role="row" data-row data-active="${i === selected}">
      <th scope="row" role="rowheader"><button class="pick-gesture" data-choice="gesture"
        title="${lookup(t, gestureHints, g.gesture)}" aria-pressed="${i === selected}" aria-controls="${prefix}">
        <span class="action-icon">${icon(g.gesture, 18)}</span>${lookup(t, gestures, g.gesture)}</button></th>
      ${cell(form, c.submissions)}${cell(t('Requêtes', 'Writes'), c.writes)}
      ${cell(t('Fiches', 'Found'), c.records, g.outcome === 'duplicate' ? 'alert' : '')}
      ${cell(fields, c.fields, c.different ? 'alert' : c.hidden ? 'hidden-field' : '')}
      <td role="cell" class="verdict">${badge(tone(g.severity), lookup(t, verdicts, g.outcome))}${icon('right', 15)}</td>
    </tr>`;
    })
    .join('');
  return `<section class="comparison" aria-label="${label}">
    <table role="table" aria-label="${label}">
      <thead role="rowgroup"><tr role="row">
        <th role="columnheader" scope="col">${t('Geste testé', 'Gesture')}</th>
        ${legend.map(([name]) => `<th role="columnheader" scope="col">${name}</th>`).join('')}
        <th role="columnheader" scope="col">${run.followUp ? t('Diagnostic initial', 'Initial finding') : t('Diagnostic', 'Finding')}</th>
      </tr></thead>
      <tbody role="rowgroup">${rows}</tbody>
    </table>
    <div class="legend">
      <details><summary>${icon('info', 15)}${t('Lire les mesures', 'How to read this table')}</summary>
        <dl>${legend.map(([name, description]) => term(name, description)).join('')}</dl>
      </details>
      <span>${t('Mesures par essai', 'Per-trial values')}</span>
    </div>
    ${
      differs
        ? `<p class="varies">${t(
            'Une plage indique des variations, * une mesure manquante et ↕ des champs variables selon l’essai.',
            'A range marks variation, * a missing measurement, and ↕ field counts that vary by trial.',
          )}</p>`
        : ''
    }
  </section>`;
}

/** This list is independent of the selectable rows for the original gestures. */
function sessionPanel(t: Translate, view: FollowUpView): string {
  const { tone, title, summary, rows, method, caution, gap, scope } = view;
  const elapsed = numeric(view.elapsedMs);
  return `<details class="follow-up ${tone}" data-print-all${tone === 'pass' && !view.history ? '' : ' open'}>
    <summary>
      <span class="session-title">${icon(tone, 17)}${title}</span>
      <span class="session-count">${summary}</span>${icon('down', 16)}
    </summary>
    <div class="session-body">
      ${
        rows.length
          ? `<ul aria-label="${t('Résultat de la nouvelle session par geste', 'Fresh-session result by gesture')}">
        ${rows
          .map(
            (row) => `<li>
          <span class="session-gesture"><b>${row.gesture}</b>${row.trials ? ' · ' + row.trials : ''}</span>
          <span class="session-source">${row.source}</span>
          <span class="session-result">${badge(row.tone, row.outcome)}${row.note ? ` <span>· ${row.note}</span>` : ''}</span>
        </li>`,
          )
          .join('')}
      </ul>`
          : ''
      }
      ${gap ? `<p class="session-gap">${gap}</p>` : ''}
      ${scope ? `<p>${scope}</p>` : ''}
      ${caution ? `<p>${caution}</p>` : ''}
      <p class="session-method">${method}${elapsed ? ' · ' + duration(t, elapsed) : ''}</p>
    </div>
  </details>`;
}

function section(
  t: Translate,
  run: Run,
  settings: AuditReport['settings'],
  n: number,
  active: boolean,
): string {
  const key = 'case-' + n,
    title = caseTitle(t, run);
  const later = followUpView(t, run);
  const risk = retrySummary(t, run);
  const selection = firstGesture(run),
    message = lead(t, run, later, risk);
  const { count, omissions, single } = coverage(t, run, settings);
  const entry = entrySummary(t, run);
  return `<article id="${key}" data-case data-active="${active}" tabindex="-1"
        aria-labelledby="${key}-title">
    <div class="eyebrow between">
      <span class="case-name">${run.kind === 'demo' ? t('Démo', 'Demo') + ' ' + idx(n) + ' / ' : ''}${title}</span>
      ${mark(statusTone(run), statusLabel(t, run))}
    </div>
    <h2 id="${key}-title">${message.heading}</h2>
    <p class="intro">${message.description}</p>
    ${message.warning ? `<p class="retry-warning warning">${icon('warning', 17)}${message.warning}</p>` : ''}
    <div class="stats">
      <span>${icon('observe', 16)}${count}</span>
      <span>${icon('clock', 15)}${duration(t, run.elapsedMs)}</span>
      ${entry ? `<span>${icon('entry', 16)}${entry}</span>` : ''}
      ${settings.fullWindow === false ? `<span>${icon('info', 15)}${t('Mode rapide', 'Quick mode')}</span>` : ''}
      ${single ? `<span>${icon('info', 15)}${t('Un seul essai par geste', 'One trial per gesture')}</span>` : ''}
    </div>
    ${omissions ? `<p class="coverage">${icon('info', 16)}<span>${omissions}</span></p>` : ''}
    ${risk && !message.warning ? `<p class="retry-summary warning">${icon('warning', 17)}<span><b>${risk.heading}</b> ${risk.description} <strong>${risk.warning}</strong></span></p>` : ''}
    ${later ? sessionPanel(t, later) : ''}
    ${later && (later.tone !== 'pass' || later.history || risk) && run.results.length ? `<h3 class="initial-check">${t('Contrôle initial', 'Initial check')}</h3>` : ''}
    ${run.results.length ? table(t, run, key, selection) : ''}
    ${run.results.map((g, j) => detail(t, run, g, key + '-gesture-' + j, j === selection)).join('')}
  </article>`;
}

function menu(t: Translate, runs: Run[], current: number): string {
  if (runs.length < 2) return '';
  const title = t('Parcours', 'Journeys');
  return `<aside>
    <nav aria-label="${title}">
      <div class="between"><h2>${title}</h2><span class="total">${runs.length}</span></div>
      ${runs
        .map(
          (r, i) => `<a href="#case-${i}" data-nav="${i}" aria-current="${i === current ? 'page' : 'false'}">
        <span class="number">${idx(i)}</span><span>${caseTitle(t, r)}</span>
        <span class="nav-status ${statusTone(r)}" title="${statusLabel(t, r)}">${icon(statusTone(r), 17)}<span class="sr">${statusLabel(t, r)}</span></span>
      </a>`,
        )
        .join('')}
    </nav>
    <label class="compact-menu"><span class="sr">${title}</span>
      <select id="cases">${runs.map((r, i) => `<option value="${i}" ${i === current ? 'selected' : ''}>${idx(i)} / ${caseTitle(t, r)} · ${statusLabel(t, r)}</option>`).join('')}</select>
      ${icon('down', 18)}
    </label>
  </aside>`;
}

function footer(t: Translate, report: AuditReport): string {
  const config = report.settings;
  return `<footer>
    <div class="limits">${icon('info', 16)}<div>${observationLimits(t, report)
      .map((line) => `<p>${line}</p>`)
      .join('')}</div></div>
    <time>${utcDate(t, report.generatedAt)}</time>
    <span>${t('Observation max.', 'Observation limit')} ${duration(t, config.observationMs)}
      · ${t('Stabilisation', 'Settling time')} ${duration(t, config.settleMs)}</span>
    <span>Chromium ${version(report.chromium)} · ${t('Durée totale', 'Total duration')} ${duration(t, report.elapsedMs)}</span>
  </footer>`;
}

export function renderHtml(report: AuditReport): string {
  const t = translate(report),
    current = firstRun(report);
  const documentTitle = t('Rapport de vérification', 'Verification report');
  const body =
    report.runs.map((run, i) => section(t, run, report.settings, i, i === current)).join('') ||
    `<article><h2>${t('Aucun parcours enregistré', 'No recorded journeys')}</h2></article>`;
  return standalone(
    t,
    report,
    documentTitle,
    body + footer(t, report),
    menu(t, report.runs, current),
    exportAction(t, report),
  );
}

/** Internal document shell. All markup and CSS come from the two static report renderers. */
export function standalone(
  t: Translate,
  report: Pick<AuditReport, 'version' | 'generatedAt'>,
  documentTitle: string,
  body: string,
  navigation = '',
  action = '',
): string {
  // A preview replacing a document in place retains its earlier CSP. Keep the
  // hashes identical across reports, even when the download script is absent.
  const csp = `default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'sha256-${digest(styles)}'; script-src 'sha256-${digest(script)}' 'sha256-${digest(exportScript)}'`;
  return `<!doctype html>
<html lang="${t('fr', 'en')}"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>HumanTest · ${documentTitle}</title>
<style>${styles}</style><script>${script}</script>
${action ? `<script>${exportScript}</script>` : ''}
</head>
<body>
${symbols}
<a class="skip-link" href="#results">${t('Aller aux résultats', 'Skip to results')}</a>
<div class="frame${navigation ? ' multi' : ''}">
  <header>
    <div class="brand">${logo} HumanTest <span>v${version(report.version)}</span></div>
    <h1 class="sr">${documentTitle}</h1>
    <div class="tools"><time>${utcDate(t, report.generatedAt)}</time>
      <button id="print" aria-label="${navigation ? t('Imprimer ce parcours', 'Print this journey') : t('Imprimer le rapport', 'Print report')}">${icon('print', 16)}<span>${t('Imprimer', 'Print')}</span></button>
      ${action}
    </div>
  </header>
  <div class="workbench">
    ${navigation}
    <main id="results" tabindex="-1">
      ${body}
    </main>
  </div>
</div>
<div id="live" class="sr" role="status" aria-live="polite" aria-atomic="true"></div>
</body></html>`;
}
