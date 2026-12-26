import type { Language, Severity } from '../core/types';
import type { FieldKind, Gesture } from '../form/types';
import {
  english,
  french,
  gestures,
  kinds,
  levels,
  lookup,
  recheckOutcomes,
  type Translate,
  verdicts,
} from '../report/labels';
import type { ReviewCounts, ReviewResult, TrialAssessment, TrialReview } from './types';
import { changes, concerns, gaps, headlines } from './view-labels';

/** Never render an arbitrary value from a supplied file, even on the CLI. */
function quantity(n: number | null) {
  return n !== null && Number.isSafeInteger(n) && n >= 0 ? String(n) : '—';
}

function fieldNames(t: Translate, fields: FieldKind[]) {
  const counts = new Map<string, number>();
  for (const field of fields) {
    const label = lookup(t, kinds, field);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts, ([label, count]) => label + (count > 1 ? ' ×' + count : '')).join(', ');
}

function metric(t: Translate, name: string, c: ReviewCounts) {
  return {
    name,
    verified: quantity(c.verified),
    requested: quantity(c.requested),
    label: c.requested === 1 ? t('essai vérifié', 'trial verified') : t('essais vérifiés', 'trials verified'),
    stats: [
      quantity(c.tested) + ' ' + t(c.tested > 1 ? 'exécutés' : 'exécuté', 'executed'),
      quantity(c.issues) + t(' avec anomalie', ' with issues'),
      quantity(c.incomplete) + ' ' + t(c.incomplete > 1 ? 'incomplets' : 'incomplet', 'incomplete'),
    ],
  };
}

type Tone = Extract<Severity, 'pass' | 'fail' | 'unknown' | 'skip'>;

function assessmentTone(a?: TrialAssessment): Tone {
  if (!a || a.outcome === 'not-tested' || a.outcome === 'skipped') return 'skip';
  return a.status === 'verified' ? 'pass' : a.status === 'issue' ? 'fail' : 'unknown';
}

function statusName(t: Translate, tone: Tone) {
  switch (tone) {
    case 'pass':
      return t('Conforme', 'Verified');
    case 'fail':
      return t('Anomalie', 'Issue');
    case 'unknown':
      return t('Preuve partielle', 'Incomplete evidence');
    case 'skip':
      return t('Non testé', 'Not tested');
  }
}

function http(errors: number[]) {
  const codes = [...new Set(errors.filter((n) => Number.isInteger(n) && n >= 400 && n <= 599))];
  return codes.length ? 'HTTP ' + codes.join(', ') : '';
}

/** A failed fresh-session check must never inherit a green initial verdict. */
function observed(t: Translate, a?: TrialAssessment) {
  const tone = assessmentTone(a);
  const title = !a
    ? t('Hors du plan', 'Not in plan')
    : a.outcome === 'not-tested'
      ? lookup(t, concerns, 'not-tested')
      : a.outcome === 'skipped'
        ? lookup(t, verdicts, 'skipped')
        : statusName(t, tone);
  const facts: string[] = [];
  const alerts: string[] = [];
  if (a) {
    const initial = a.outcome === 'not-tested' ? title : lookup(t, verdicts, a.outcome);
    if (initial !== title) facts.push(t('Contrôle initial', 'Initial check') + ' · ' + initial);
    if (tone !== 'skip' || a.writes || a.httpErrors.length) {
      facts.push(
        [
          lookup(t, levels, a.source),
          quantity(a.writes) +
            ' ' +
            t(
              a.writes > 1 ? 'requêtes d’écriture' : 'requête d’écriture',
              a.writes === 1 ? 'write request' : 'write requests',
            ),
          a.records === null
            ? t('Nombre de fiches inconnu', 'Record count unknown')
            : quantity(a.records) +
              ' ' +
              t(
                a.records > 1 ? 'fiches relues' : 'fiche relue',
                a.records === 1 ? 'record found' : 'records found',
              ),
        ].join(' · '),
      );
    }
    if (a.recheck) {
      facts.push(t('Session neuve', 'Fresh session') + ' · ' + lookup(t, recheckOutcomes, a.recheck));
    }
    const error = http(a.httpErrors);
    if (error) alerts.push(error);
    const describe = (name: string, fields: FieldKind[]) => {
      if (fields.length) alerts.push(name + ' · ' + fieldNames(t, fields));
    };
    describe(t('Écart à l’envoi', 'Mismatch in request'), a.sentDifferent);
    describe(t('Envoi non vérifiable', 'Unverified in request'), a.sentHidden);
    describe(t('Écart à la relecture', 'Readback mismatch'), a.different);
    describe(t('Champ masqué dans au moins une lecture', 'Field hidden in at least one read'), a.hidden);
    for (const key of new Set(a.concerns)) {
      if (key === 'not-tested' || key === 'skipped') continue;
      if (key === 'wrong-value' && a.different.length) continue;
      if (key === 'transmission-differs' && a.sentDifferent.length) continue;
      if (key === 'unverified-fields' && (a.hidden.length || a.sentHidden.length)) continue;
      if (key === 'extra-signals' && a.concerns.includes('duplicate')) {
        alerts.push(t('Envois répétés', 'Repeated sends'));
        continue;
      }
      if (key === 'recheck-changed' && a.recheck === 'changed') continue;
      if (key === 'recheck-missing' && a.recheck === 'missing') continue;
      alerts.push(lookup(t, concerns, key));
    }
  }
  return { tone, title, facts, alerts };
}

function trialDetail(t: Translate, trial: TrialReview) {
  return {
    before: observed(t, trial.before),
    after: observed(t, trial.after),
    change: trial.change ? lookup(t, changes, trial.change) : '',
    limits: trial.gaps.map((gap) => lookup(t, gaps, gap)),
  };
}

/** Group repetitions only when every displayed fact, warning and scope limit agrees. */
function groupTrials(t: Translate, trials: TrialReview[]) {
  const byFact = new Map<string, { numbers: string[]; detail: ReturnType<typeof trialDetail> }>();
  for (const trial of trials) {
    const detail = trialDetail(t, trial);
    const key = JSON.stringify(detail);
    const entry = byFact.get(key) ?? { numbers: [], detail };
    entry.numbers.push(quantity(trial.repeat));
    byFact.set(key, entry);
  }
  return Array.from(byFact.values(), ({ numbers, detail }) => ({
    label:
      numbers.length === 1
        ? t('Essai ', 'Trial ') + numbers[0]
        : t('Essais ', 'Trials ') + numbers.slice(0, -1).join(', ') + t(' et ', ' and ') + numbers.at(-1),
    ...detail,
  }));
}

function score(assessments: (TrialAssessment | undefined)[]) {
  const marks = assessments.map(assessmentTone);
  const requested = assessments.filter(Boolean).length;
  const verified = marks.filter((x) => x === 'pass').length;
  return { marks, ratio: requested ? verified + '/' + requested : '—' };
}

function priority(trial: TrialReview): number {
  if (trial.after?.concerns.includes('retry-risk')) return 6;
  if (trial.change === 'regressed') return 5;
  if (trial.after?.status === 'issue') return 4;
  if (trial.gaps.length || !trial.after) return 3;
  if (trial.change === 'uncertain' && trial.before?.status === 'issue') return 3;
  if (trial.after.status !== 'verified' || trial.change === 'uncertain') return 2;
  if (trial.change === 'resolved' || trial.change === 'added') return 1;
  return 0;
}

/** Put a concrete observation above the fold, without guessing a cause or claiming a permanent fix. */
function highlight(t: Translate, row: TrialReview): string {
  if (row.change === 'removed')
    return t('Essai absent du nouveau contrôle.', 'Trial missing from the new check.');
  const a = row.change === 'resolved' ? row.before : row.after;
  if (!a || !a.concerns.length) return '';
  if (a.concerns.includes('retry-risk')) {
    return t(
      'Une fiche peut avoir été enregistrée malgré l’erreur.',
      'A record may have been saved despite the error.',
    );
  }
  if (a.concerns.includes('duplicate')) return lookup(t, concerns, 'duplicate');
  const differing = a.sentDifferent.length ? a.sentDifferent : a.different;
  if (differing.length) {
    const names = fieldNames(t, differing);
    const phase = a.sentDifferent.length
      ? t('à l’envoi', 'in the request')
      : t('à la relecture', 'on readback');
    return t('Écart ' + phase + ' pour « ' + names + ' ».', 'Mismatch ' + phase + ' for “' + names + '”.');
  }
  if (a.hidden.length) return t('Champ masqué', 'Hidden field') + ' · ' + fieldNames(t, a.hidden);
  return lookup(t, concerns, a.concerns.find((key) => key !== 'quick-mode') ?? a.concerns[0]);
}

function group(t: Translate, gesture: Gesture, trials: TrialReview[], compare: boolean) {
  const before = score(trials.map((trial) => trial.before));
  const after = score(trials.map((trial) => trial.after));
  const rank = Math.max(...trials.map(priority));
  const tone: Tone = rank >= 4 ? 'fail' : rank >= 2 ? 'unknown' : 'pass';
  const labels = new Set(
    trials.map((trial) => {
      const status = assessmentTone(trial.after);
      if (!compare || !trial.change) return statusName(t, status);
      const change = lookup(t, changes, trial.change);
      if (
        (trial.change === 'added' && status !== 'pass') ||
        (trial.change === 'uncertain' && status === 'fail')
      ) {
        return change + ' · ' + statusName(t, status);
      }
      return change;
    }),
  );
  return {
    gesture,
    name: lookup(t, gestures, gesture),
    before,
    after,
    tone,
    rank,
    label: labels.size > 1 ? t('Résultats variés', 'Mixed results') : [...labels][0],
    details: groupTrials(t, trials),
  };
}

export function makeReviewView(result: ReviewResult, lang: Language, client: 'cli' | 'web' | 'mcp' = 'cli') {
  const t = lang === 'fr' ? french : english;
  const compare = result.mode === 'compare';
  const mode = compare
    ? t('Comparaison de rapports', 'Report comparison')
    : t('Analyse du rapport', 'Report audit');
  const tone: Tone = result.exitCode === 0 ? 'pass' : result.exitCode === 1 ? 'fail' : 'unknown';
  const beforeName = t('Avant', 'Before');
  const afterName = compare ? t('Après', 'After') : t('Rapport', 'Report');
  const metrics = [
    ...(compare && result.before ? [metric(t, beforeName, result.before)] : []),
    metric(t, afterName, result.after),
  ];
  const byGesture = new Map<Gesture, TrialReview[]>();
  for (const trial of result.trials) {
    const entries = byGesture.get(trial.gesture) ?? [];
    entries.push(trial);
    byGesture.set(trial.gesture, entries);
  }
  const groups = Array.from(byGesture, ([key, rows]) => group(t, key, rows, compare));
  const maxRank = Math.max(...groups.map((g) => g.rank));
  const active = groups.findIndex((row) => row.rank === maxRank);
  const focus = result.trials.find((row) => priority(row) === maxRank);
  const finding = focus && highlight(t, focus);
  const summary =
    finding && focus
      ? [
          groups[active].name,
          groups[active].details.length > 1 ? t('Essai ', 'Trial ') + quantity(focus.repeat) : '',
          focus.change === 'resolved' ? t('Premier rapport', 'First report') : '',
          finding,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';
  const retryErrors = result.trials.flatMap((row) =>
    row.after?.concerns.includes('retry-risk') ? row.after.httpErrors : [],
  );
  const risk = result.after.retryRisks > 0 || result.concerns.includes('retry-risk') || retryErrors.length > 0;
  const warning = risk
    ? [
        http(retryErrors),
        t(
          'Risque de doublon. Vérifie les fiches existantes avant tout nouvel envoi.',
          'Duplicate risk. Check existing records before resubmitting.',
        ),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const notes = result.gaps.map((key) =>
    key === 'scenario-unconfirmed' && client === 'mcp'
      ? t(
          'La personne qui a fourni les deux rapports doit confirmer qu’ils portent sur le même scénario.',
          'Ask the user to confirm that both reports cover the same scenario.',
        )
      : key === 'scenario-unconfirmed' && client === 'web'
        ? t(
            'Coche la case uniquement si les deux fichiers portent sur le même scénario.',
            'Select the checkbox only if both files cover the same scenario.',
          )
        : lookup(t, gaps, key),
  );
  if (result.before?.incomplete) {
    notes.push(
      t(
        'Le premier rapport contient des essais non vérifiés. Ces essais ne peuvent pas établir une correction.',
        'The first report contains unverified trials. Those trials cannot establish a fix.',
      ),
    );
  }
  const localConcerns = new Set(result.trials.flatMap((row) => row.after?.concerns ?? []));
  for (const key of result.concerns) {
    if (key === 'retry-risk' || (key !== 'quick-mode' && localConcerns.has(key))) continue;
    notes.push(lookup(t, concerns, key));
  }
  if (
    compare &&
    result.decision === 'incomplete' &&
    !notes.length &&
    !result.after.incomplete &&
    !result.after.issues
  ) {
    notes.push(
      t(
        'Les deux rapports ne suffisent pas à confirmer une correction. Vérifie leur cohérence.',
        'The two reports do not establish a fix. Check their consistency.',
      ),
    );
  }
  if (
    result.trials.some((row) =>
      [row.before, row.after].some(
        (a) => a && ['local-storage', 'indexed-db', 'session-storage'].includes(a.source),
      ),
    )
  ) {
    notes.push(
      t(
        'Le stockage du navigateur ne confirme pas une sauvegarde côté serveur.',
        'Browser storage alone cannot verify a server-side save.',
      ),
    );
  }
  const limits = [
    compare && result.sameScenario
      ? t('Scénario commun déclaré par l’utilisateur.', 'Same scenario declared by the user.')
      : '',
    t(
      'Les conclusions portent sur les champs, les sources et les périodes observés. La conservation après redémarrage reste inconnue.',
      'Findings cover the observed fields, sources and time windows. Persistence after restart is unknown.',
    ),
    t(
      'Cette analyse ne vérifie pas la provenance des fichiers et n’effectue aucun nouvel envoi.',
      'This review does not authenticate the files or submit any forms.',
    ),
  ].filter(Boolean);
  return {
    t,
    compare,
    mode,
    tone,
    heading: lookup(t, headlines, result.decision),
    summary,
    beforeName,
    afterName,
    metrics,
    groups,
    active,
    warning,
    notes: [...new Set(notes)],
    limits,
  };
}

export type ReviewView = ReturnType<typeof makeReviewView>;
