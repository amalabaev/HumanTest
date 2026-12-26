import type { AuditReport, Run } from '../core/types';
import { caseTitle, gestures, lookup, type Translate, verdicts } from './labels';
import { followUpView, type FollowUpView } from './followup';
import {
  counts,
  coverage,
  dash,
  duration,
  entrySummary,
  firstGesture,
  firstTrial,
  lead,
  observationLimits,
  readLevels,
  retrySummary,
  statusLabel,
  statusTone,
  suggestion,
  translate,
  trialNotes,
  version,
} from './presentation';

function sessionLines(t: Translate, view: FollowUpView): string[] {
  const first = '  ' + view.title + '  ·  ' + view.summary;
  if (view.tone === 'pass' && !view.history)
    return [first + t('  ·  Sans nouvel envoi', '  ·  No resubmission')];
  const output = [first];
  for (const row of view.rows) {
    if (row.tone === 'pass' && !row.prior && view.rows.length > 4) continue;
    output.push(
      '    ' + [row.gesture, row.trials, row.source, row.outcome, row.note].filter(Boolean).join(' · '),
    );
  }
  if (view.gap) output.push('  ' + view.gap);
  if (view.scope) output.push('  ' + view.scope);
  if (view.caution) output.push('  ' + view.caution);
  output.push('  ' + view.method + (view.elapsedMs ? ' · ' + duration(t, view.elapsedMs) : ''));
  return output;
}

function textSection(t: Translate, report: AuditReport, run: Run, id: number): string[] {
  const multi = report.runs.length > 1;
  const status = statusLabel(t, run).toUpperCase();
  const title = (multi ? String(id + 1).padStart(2, '0') + '  ' : '') + '[' + status + '] ' + caseTitle(t, run);
  const { count, omissions, single } = coverage(t, run, report.settings);
  const sections = [title + '  ·  ' + count + '  ·  ' + duration(t, run.elapsedMs)];
  const entry = entrySummary(t, run);
  if (entry) sections.push('  ' + entry);
  if (single) sections.push(t('  Un seul essai par geste.', '  One trial per gesture.'));
  if (omissions) sections.push('  ' + omissions);
  const later = followUpView(t, run);
  const risk = retrySummary(t, run);
  const { heading, description, warning } = lead(t, run, later, risk);
  const focus = run.results[firstGesture(run)];
  if (!focus) return [...sections, '  ' + description];
  const observed = readLevels(t, focus);
  const trial = focus.trials[firstTrial(focus, run)];
  const notes = trial
    ? trialNotes(t, trial, multi ? [] : ['method-rejected', 'no-gesture-effect'], Boolean(risk))
    : [];
  const leadAbove = Boolean(risk || later?.opening || (later && !multi && run.status !== 'pass'));
  if (leadAbove) sections.push('', '  ' + heading);
  if (warning) sections.push('  ' + warning);
  if (leadAbove) sections.push('  ' + description);
  if (risk && !warning) sections.push('  ' + risk.heading, '  ' + risk.warning, '  ' + risk.description);
  if (multi) {
    const sameOutcome = run.results.every((g) => g.outcome === focus.outcome);
    const highlight = run.results
      .filter((g) => g.outcome !== 'confirmed')
      .map((g) => lookup(t, gestures, g.gesture) + ' (' + lookup(t, verdicts, g.outcome) + ')');
    const summary = sameOutcome || highlight.length > 2 ? heading : highlight.join(', ');
    if (!leadAbove) sections.push('  ' + observed + '  ·  ' + summary);
    if (
      !later?.opening &&
      (trial?.afterExit ||
        trial?.database?.surface ||
        trial?.unchecked ||
        trial?.transmission ||
        trial?.reasons.includes('no-gesture-effect') ||
        trial?.reasons.includes('before-submit'))
    )
      sections.push(...notes.map((note) => '  ' + note));
    if (later) sections.push(...sessionLines(t, later));
    return sections;
  }
  const hasTransmission = run.results.some((g) => g.trials.some((x) => x.transmission?.length));
  const rows = run.results.map((g) => {
    const c = counts(g);
    return [
      lookup(t, gestures, g.gesture),
      c.submissions,
      c.writes,
      c.records,
      ...(hasTransmission ? [c.sent] : []),
      c.fields,
      lookup(t, verdicts, g.outcome),
    ];
  });
  const labels = [
    t('Geste', 'Gesture'),
    t('Soum.', 'Submit'),
    t('Req.', 'Write'),
    ...(hasTransmission
      ? [t('Fiches', 'Records'), t('Envoi', 'Sent'), t('Relus', 'Read')]
      : [t('Relus', 'Found'), t('Champs', 'Fields')]),
    t('Diagnostic', 'Finding'),
  ];
  const widths = labels.map((label, i) => Math.max(label.length, ...rows.map((r) => r[i].length)));
  const line = (values: string[]) =>
    '  ' +
    values
      .map((value, i) =>
        i === 0 ? value.padEnd(widths[i]) : i === values.length - 1 ? value : value.padStart(widths[i]),
      )
      .join('  ');
  const sources = new Set(run.results.filter((g) => g.outcome !== 'skipped').map((g) => readLevels(t, g)));
  const source = [...sources].join(' / ') || observed;
  if (later) {
    sections.push(...sessionLines(t, later), '', t('  Contrôle initial', '  Initial check') + '  ·  ' + source);
  } else sections.push('');
  sections.push(line(labels), line(widths.map((n) => '-'.repeat(n))), ...rows.map(line));
  if (!leadAbove) sections.push('', '  ' + (later ? '' : source + '  ·  ') + heading, '  ' + description);
  const hint = trial && suggestion(t, trial, run);
  const additional = notes.filter((note) => !description.includes(note));
  if (leadAbove && (additional.length || hint)) sections.push('');
  sections.push(...additional.map((note) => '  ' + note));
  if (hint) sections.push(t('  Piste · ', '  Check · ') + hint);
  sections.push(
    '',
    hasTransmission
      ? t(
          'Envoi et Relus · Champs conformes / champs contrôlés à chaque essai.',
          'Sent and Read · Matching fields / checked fields for each trial.',
        )
      : t(
          'Par essai · Soumissions, requêtes d’écriture, fiches relues, champs conformes/total.',
          'Per trial · Form submits, write requests, records found, matching/total fields.',
        ),
  );
  if (rows.some((row) => row.includes(dash))) {
    sections.push(t('— Mesure indisponible.', '— Measurement unavailable.'));
  }
  if (rows.some((row) => row.some((v) => v.includes('*') || v.includes('↕')))) {
    sections.push(
      t(
        '* Mesure manquante sur certains essais. ↕ Le nombre de champs concordants varie.',
        '* Some trials lack a measurement. ↕ Matching field counts vary.',
      ),
    );
  }
  return sections;
}

export function renderText(report: AuditReport): string {
  const t = translate(report);
  const lines = [
    'HumanTest ' +
      version(report.version) +
      '  ·  Chromium ' +
      version(report.chromium) +
      '  ·  ' +
      duration(t, report.elapsedMs),
  ];
  if (!report.runs.length) lines.push(t('Aucun parcours enregistré.', 'No recorded journeys.'));
  for (const [index, run] of report.runs.entries()) {
    lines.push('', ...textSection(t, report, run, index));
  }
  if (report.runs.length > 1) {
    const count = (s: Run['status']) => report.runs.filter((r) => r.status === s).length;
    const warnings = report.runs.filter((r) => statusTone(r) === 'warning').length;
    lines.push(
      '',
      t('Parcours conformes', 'Passed journeys') +
        ' ' +
        count('pass') +
        ' / ' +
        report.runs.length +
        (warnings ? t(' dont ', ' including ') + warnings + t(' avec réserve', ' with cautions') : '') +
        '  ·  ' +
        t('Avec anomalie', 'With issues') +
        ' ' +
        count('issues') +
        '  ·  ' +
        t('Partiels', 'Partial') +
        ' ' +
        count('partial'),
    );
  }
  if (report.runs.length) lines.push('', ...observationLimits(t, report));
  return lines.join('\n');
}
