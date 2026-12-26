import type { AuditReport, FieldResult, GestureResult, Reason, Run, Severity, Trial } from '../core/types';
import { severity as severityOf } from '../core/decision';
import {
  english,
  entries,
  explanations,
  french,
  gestures,
  levels,
  lookup,
  sensitiveActions,
  statuses,
  type Translate,
  verdicts,
} from './labels';
import { comparisonNotes, differences, fieldLabel } from './comparison';
import { firstAffected, followUpView } from './followup';
import { hadIssue, hiddenFields, nowReadable, originalCount, partiallyVisible } from './readback';

export const dash = '—';
export const translate = (report: Pick<AuditReport, 'language'>) =>
  report.language === 'fr' ? french : english;
export { severityOf };

/** Never treat labels, key names or a Chromium user agent as public text. */
export function version(value: unknown): string {
  return typeof value === 'string' &&
    /^[0-9]{1,5}(?:\.[0-9]{1,8}){0,3}(?:-(?:beta|rc|alpha|dev|preview)(?:\.?[0-9]{1,4})?)?$/.test(value)
    ? value
    : dash;
}

export function numeric(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER
    ? Math.round(n)
    : null;
}

export function quantity(n: unknown): string {
  return numeric(n)?.toString() ?? dash;
}

export function duration(t: Translate, ms: unknown): string {
  const value = numeric(ms);
  if (value == null) return dash;
  if (value < 1000) return value + ' ms';
  const seconds = value / 1000;
  if (seconds < 60) {
    const raw = String(Math.round(seconds * 10) / 10);
    return t(raw.replace('.', ',') + ' s', raw + ' s');
  }
  return Math.floor(seconds / 60) + ' min ' + Math.floor(seconds % 60) + ' s';
}

export function utcDate(t: Translate, value: string, seconds = false): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return dash;
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) return dash;
  const date = time.toLocaleDateString(t('fr-FR', 'en-GB'), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return date + ' · ' + time.toISOString().slice(11, seconds ? 19 : 16) + ' UTC';
}

export function tone(s: Severity): Severity {
  return s === 'pass' || s === 'fail' || s === 'warning' || s === 'skip' ? s : 'unknown';
}

export function statusTone(run: Run): Severity {
  if (run.status === 'issues') return 'fail';
  if (run.status !== 'pass') return 'unknown';
  return run.results.some(({ severity }) => severity === 'warning') ? 'warning' : 'pass';
}

export function statusLabel(t: Translate, run: Run): string {
  return statusTone(run) === 'warning'
    ? t('Conforme avec réserve', 'Passed with caution')
    : lookup(t, statuses, run.status);
}

function rankedIndex<T>(list: T[], rank: (s: T) => number): number {
  if (!list.length) return -1;
  let selected = 0;
  for (let i = 1; i < list.length; i++) {
    if (rank(list[i]) > rank(list[selected])) selected = i;
  }
  return selected;
}

const priority: Record<Severity, number> = { fail: 5, unknown: 4, warning: 3, skip: 2, pass: 1 };
export const firstRun = (report: AuditReport) => rankedIndex(report.runs, (r) => priority[statusTone(r)]);
export function firstGesture(run: Run): number {
  const affected = firstAffected(run);
  const selected = affected ? run.results.findIndex((g) => g.gesture === affected.gesture) : -1;
  if (selected >= 0) return selected;
  return rankedIndex(run.results, (g) => {
    const retry = g.trials.some((x) => x.retryRisk === true);
    const unresolved = run.followUp?.results.some(
      (row) => row.gesture === g.gesture && hadIssue(row) && row.outcome !== 'found',
    );
    return priority[tone(g.severity)] + (retry ? 0.5 : 0) + (unresolved ? 0.25 : 0);
  });
}
export function firstTrial(g: GestureResult, run?: Run): number {
  const affected = run && firstAffected(run);
  const selected =
    affected?.gesture === g.gesture ? g.trials.findIndex((x) => x.repeat === affected.repeat) : -1;
  if (selected >= 0) return selected;
  return rankedIndex(g.trials, (trial) => {
    const rank =
      trial.retryRisk === true ? 7 : trial.outcome === g.outcome ? 6 : priority[severityOf(trial.outcome)];
    const unresolved = run?.followUp?.results.some(
      (row) =>
        row.gesture === g.gesture && row.repeat === trial.repeat && hadIssue(row) && row.outcome !== 'found',
    );
    return rank + (unresolved ? 0.5 : 0);
  });
}

export function entryLabel(t: Translate, trial: Trial): string {
  const entry = trial.entry;
  return typeof entry === 'string' && Object.hasOwn(entries, entry) ? lookup(t, entries, entry) : '';
}

export function entrySummary(t: Translate, run: Run): string {
  const seen = run.results.flatMap((g) => g.trials.map((x) => entryLabel(t, x))).filter(Boolean);
  return [...new Set(seen)].join(' · ');
}

export function observationLimits(t: Translate, report: AuditReport): string[] {
  const browserStore = report.runs.some((run) =>
    run.results.some((g) =>
      g.trials.some((x) => ['local-storage', 'indexed-db', 'session-storage'].includes(x.evidence.level)),
    ),
  );
  return [
    report.settings.fullWindow === false
      ? t(
          'Mode rapide · L’observation peut s’arrêter dès la stabilisation et manquer une écriture tardive.',
          'Quick mode · Observation may end once readings settle and miss a later write.',
        )
      : '',
    t(
      'La relecture ne prouve pas que les données survivront à un redémarrage.',
      'Readback does not prove that the data will survive a restart.',
    ),
    browserStore
      ? t(
          'Le stockage du navigateur ne confirme pas une sauvegarde côté serveur.',
          'Browser storage does not confirm persistence on the server.',
        )
      : '',
  ].filter(Boolean);
}

/** A submitted value and an absent measurement both differ from a record count of zero. */
export function observedCount(trial: Trial): number | null {
  const { evidence, outcome } = trial;
  if (
    outcome === 'skipped' ||
    ['none', 'form-only'].includes(evidence.level) ||
    evidence.finding === 'unrelated'
  )
    return null;
  return numeric(evidence.count);
}

function range(values: Array<number | null>): string {
  const numbers = values.map(numeric).filter((n): n is number => n !== null);
  if (!numbers.length) return dash;
  const low = Math.min(...numbers),
    high = Math.max(...numbers);
  const value = low === high ? String(low) : low + '–' + high;
  return value + (numbers.length < values.length ? '*' : '');
}

export function matchingFields(observations: (FieldResult[] | undefined)[]): string {
  const fields = observations.map((list) => {
    if (!Array.isArray(list) || !list.some((f) => f.state === 'equal' || f.state === 'different')) return dash;
    return list.filter((f) => f.state === 'equal').length + '/' + list.length;
  });
  return !fields.length ? dash : new Set(fields).size === 1 ? fields[0] : '↕';
}

export function counts(g: GestureResult) {
  const trials = g.trials.filter((x) => x.outcome !== 'skipped');
  return {
    submissions: range(trials.map((x) => x.signals.submissions)),
    writes: range(trials.map((x) => x.signals.writes)),
    records: range(trials.map(observedCount)),
    fields: matchingFields(trials.map((x) => x.evidence.fields)),
    sent: matchingFields(trials.map((x) => x.transmission)),
    different: trials.some((x) => x.evidence.fields.some((f) => f.state === 'different')),
    hidden: trials.some((x) => x.evidence.fields.some((f) => f.state === 'hidden')),
    countAvailable: trials.some((x) => observedCount(x) !== null),
  };
}

/** An interrupted run may not have reached all requested gestures and repeats. */
export function coverage(t: Translate, run: Run, settings: AuditReport['settings']) {
  const trials = run.results.flatMap((g) => g.trials);
  const skipped = trials.filter((trial) => trial.outcome === 'skipped').length;
  const repeats = numeric(settings.repetitions) ?? 0;
  const executed = trials.length - skipped;
  const missing: string[] = [];
  let unstarted = 0;
  for (const gesture of new Set(settings.gestures)) {
    const gap = repeats - trials.filter((trial) => trial.gesture === gesture).length;
    if (gap <= 0) continue;
    unstarted += gap;
    missing.push(lookup(t, gestures, gesture) + (gap > 1 ? ' ×' + gap : ''));
  }
  const total = trials.length + unstarted;
  const count =
    executed +
    '/' +
    total +
    (total === 1 ? t(' essai effectué', ' trial run') : t(' essais effectués', ' trials run'));
  const omissions = [
    skipped
      ? skipped +
        (skipped === 1 ? t(' essai écarté', ' skipped trial') : t(' essais écartés', ' skipped trials'))
      : '',
    unstarted ? t('Essais non lancés', 'Unstarted trials') + ' · ' + missing.join(', ') : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const single = Boolean(repeats === 1 && executed > 0 && !run.results.some((g) => g.trials.length > 1));
  return { count, omissions, single };
}

function byGesture(t: Translate, g: GestureResult): string {
  const name = lookup(t, gestures, g.gesture);
  return t('« ' + name + ' »', '“' + name + '”');
}

function laterTrial(run: Run | undefined, trial: Trial) {
  return run?.followUp?.results.find((r) => r.gesture === trial.gesture && r.repeat === trial.repeat);
}

/** The opening claim never treats a form submit or a write request as an independent read. */
export function lead(
  t: Translate,
  run: Run,
  later = followUpView(t, run),
  risk = retrySummary(t, run),
): { heading: string; description: string; warning?: string } {
  if (later?.opening) return later.opening;
  const g = run.results[firstGesture(run)];
  if (!g || !g.trials.length)
    return {
      heading: t('Aucune mesure disponible', 'No measurements available'),
      description: t(
        'Aucun essai exploitable pour ce parcours.',
        'There are no usable trials for this journey.',
      ),
    };
  const by = byGesture(t, g);
  const trial = g.trials[firstTrial(g, run)];
  const { evidence: e } = trial;
  const c = counts(g);
  const ref = run.results.find((r) => r.gesture === 'click');
  const compared =
    ref &&
    ref !== g &&
    ref.consistent &&
    ref.outcome === 'confirmed' &&
    ref.trials.length > 0 &&
    ref.trials.every((x) => observedCount(x) === 1 && x.evidence.level === e.level);
  const changed = e.fields
    .map((f, i) => (f.state === 'different' ? fieldLabel(t, e.fields, i) : ''))
    .filter(Boolean);
  const name = changed[0];
  const verified = run.results.filter((item) => item.outcome === 'confirmed').length;
  const multiple = run.results.length > 1;
  if (g.outcome === 'unstable' || (!g.consistent && g.trials.length > 1 && g.outcome !== 'skipped')) {
    const findings = [...new Set(g.trials.map((row) => lookup(t, verdicts, row.outcome)))];
    return {
      heading: t('Les résultats varient entre les essais', 'Results vary between trials'),
      description:
        findings.length === 2
          ? t(
              'Avec ' + by + ', le diagnostic varie entre « ' + findings[0] + ' » et « ' + findings[1] + ' ».',
              'Trials of ' + by + ' yielded both “' + findings[0] + '” and “' + findings[1] + '”.',
            )
          : t(
              'Les répétitions de ' + by + ' ne concordent pas. Examine chaque essai avant de conclure.',
              'Repeated runs of ' + by + ' disagree. Check each trial before drawing a conclusion.',
            ),
    };
  }
  if (trial.retryRisk === true && risk) return risk;
  const reread = laterTrial(run, trial);
  if (reread && hadIssue(reread) && reread.outcome === 'found') {
    const target = g.trials.length > 1 ? by + t(' · Essai ', ' · Trial ') + quantity(trial.repeat) : by;
    if (reread.initial === 'observed')
      return {
        heading: nowReadable(t),
        description:
          run.followUp?.status === 'pass'
            ? t(
                'Le contrôle initial reste partiel. À la relecture, toutes les valeurs vérifiées correspondent à la saisie.',
                'The initial check remains partial. All values checked on readback match the intended input.',
              )
            : target +
              t(
                ' · La nouvelle session montre une fiche dont tous les champs contrôlés correspondent à la saisie.',
                ' · The fresh session shows one record with all checked fields matching the intended input.',
              ),
      };
    const initial =
      reread.initial === 'unseen'
        ? t('Aucune fiche n’était visible après l’envoi.', 'No record was visible just after submission.')
        : reread.initial === 'duplicate'
          ? t(
              'Le premier contrôle a relevé ' + originalCount(reread) + ' fiches.',
              'The first check found ' + originalCount(reread) + ' records.',
            )
          : t('Une valeur différait de la saisie au départ.', 'A value initially differed from the input.');
    return {
      heading:
        reread.initial === 'unseen'
          ? t('Une fiche visible seulement au second contrôle', 'A record was visible only on the second check')
          : reread.initial === 'duplicate'
            ? t('Doublon initial, une seule fiche à la relecture', 'Initial duplicate, one record on readback')
            : t(
                'Écart initial, fiche conforme à la relecture',
                'Initial mismatch, matching record on readback',
              ),
      description:
        target +
        ' · ' +
        initial +
        t(
          ' La nouvelle session montre une seule fiche conforme pour cet essai.',
          ' The fresh session returned one matching record for this trial.',
        ),
    };
  }
  if (trial.reasons.includes('sqlite-no-growth'))
    return {
      heading: t('La table n’a pas gagné de ligne', 'No new row in the table'),
      description: reasonText(t, 'sqlite-no-growth', trial),
    };
  if (trial.reasons.includes('no-gesture-effect'))
    return {
      heading: t('Aucun envoi détecté pour ce geste', 'No submission or write detected'),
      description: t(
        'Le clic de référence fonctionne. Avec ' +
          by +
          ', aucune soumission ni requête d’écriture n’a été observée.',
        'The reference click worked. No submission or write request was observed for ' + by + '.',
      ),
    };
  if (trial.reasons.includes('before-submit'))
    return {
      heading: t('La fiche était visible avant la validation', 'The record appeared before submission'),
      description: reasonText(t, 'before-submit', trial),
    };
  switch (g.outcome) {
    case 'confirmed': {
      const allVisible = run.results.every(
        (x) =>
          x.trials.length > 0 &&
          x.trials.every(
            (row) =>
              observedCount(row) === 1 &&
              row.evidence.fields.length > 0 &&
              row.evidence.fields.every((f) => f.state === 'equal'),
          ),
      );
      const browserOnly = run.results.every((x) =>
        x.trials.every((row) => ['local-storage', 'indexed-db'].includes(row.evidence.level)),
      );
      return {
        heading: multiple
          ? t('Les gestes donnent le résultat attendu', 'The gestures produce the expected result')
          : t('Le résultat attendu a été retrouvé', 'The expected result was found'),
        description:
          allVisible && browserOnly
            ? t(
                'Une fiche conforme a été retrouvée dans le navigateur à chaque essai.',
                'Every trial found one matching record in the browser.',
              )
            : allVisible
              ? t(
                  'Une seule fiche a été relue à chaque essai. Les valeurs relues correspondent à la saisie prévue.',
                  'Each trial returned exactly one record. The values read back matched the intended input.',
                )
              : t(
                  'Le contrôle porte sur les données visibles, dans la fenêtre de mesure.',
                  'The check covers visible data within the observation window.',
                ),
      };
    }
    case 'observed':
      return {
        heading: t('La vérification reste partielle', 'Verification is incomplete'),
        description: trial.reasons.length
          ? reasonText(t, trial.reasons[0], trial)
          : t(
              'Une trace est visible pour ' + by + ', mais le résultat complet reste à confirmer.',
              'Evidence was found for ' + by + ', but the full result is still unverified.',
            ),
      };
    case 'extra-signals': {
      const unique = g.trials.every((x) => observedCount(x) === 1 && x.evidence.collection);
      return {
        heading: unique
          ? t('Plusieurs envois, un seul résultat', 'Repeated sends, one result')
          : t('Plusieurs envois ont été observés', 'Repeated sends detected'),
        description: unique
          ? t(
              'Après ' + by + ', la relecture ne montre qu’une fiche associée à cet essai.',
              'After ' + by + ', readback shows one record associated with the trial.',
            )
          : t(
              'Une requête répétée ne suffit pas à prouver une double création.',
              'Repeated requests alone do not prove duplicate creation.',
            ),
      };
    }
    case 'duplicate': {
      if (!c.countAvailable)
        return {
          heading: t('La soumission est répétée', 'Submission repeated'),
          description: t(
            'Plusieurs soumissions sont observées avec ' +
              by +
              '. Le nombre de fiches sauvegardées reste inconnu.',
            'Multiple submissions were observed for ' + by + '. The number of saved records is unknown.',
          ),
        };
      return {
        heading:
          c.records === '2'
            ? t('Un seul geste, deux résultats', 'One gesture, two results')
            : t('Plusieurs résultats pour une seule action', 'Multiple results from a single action'),
        description: compared
          ? t(
              'La relecture retrouve ' +
                c.records +
                ' fiches avec ' +
                by +
                ' et une seule avec le clic de référence.',
              'Readback found ' + c.records + ' records for ' + by + ' and one for the reference click.',
            )
          : t(
              'La relecture retrouve plusieurs fiches associées au même essai pour ' + by + '.',
              'Readback found multiple records linked to the same trial for ' + by + '.',
            ),
      };
    }
    case 'wrong-value': {
      const all = multiple && run.results.every((r) => r.outcome === 'wrong-value');
      return {
        heading:
          name && changed.length === 1
            ? t('La valeur du champ « ' + name + ' » diffère', 'The “' + name + '” value differs')
            : t('Les valeurs diffèrent de celles attendues', 'Values differ from the expected data'),
        description: all
          ? t(
              'Tous les gestes testés présentent un écart. Une simple comparaison entre eux ne suffirait pas.',
              'Every tested gesture shows a mismatch. Comparing gestures alone would not catch this.',
            )
          : t(
              'Le geste ' + by + ' donne une valeur différente de celle prévue pour l’essai.',
              'The gesture ' + by + ' produced a different value from the one expected for the trial.',
            ),
      };
    }
    case 'rejected':
      return {
        heading: t('L’enregistrement a été refusé', 'Save rejected'),
        description: t(
          'Le serveur a refusé la requête après ' + by + '. Vérifie la réponse et les règles de validation.',
          'The server rejected the request after ' + by + '. Check the response and the validation rules.',
        ),
      };
    case 'unseen':
      return {
        heading: t('La fiche reste introuvable', 'No matching record found'),
        description:
          trial.signals.accepted > 0
            ? t(
                'La requête a été acceptée après ' +
                  by +
                  ', mais la relecture ne retrouve aucune fiche associée à cet essai.',
                'The request was accepted after ' + by + ', but readback found no record linked to this trial.',
              )
            : t(
                'La fiche attendue après ' +
                  by +
                  ' reste introuvable pendant la mesure. Une écriture tardive reste possible.',
                'The record expected after ' +
                  by +
                  ' was not seen during observation. A later write is still possible.',
              ),
      };
    case 'skipped':
      return {
        heading: verified
          ? t('Une partie du parcours reste à tester', 'Some gestures still need checking')
          : t('Aucun résultat à comparer', 'No result to compare'),
        description: trial.reasons.length
          ? reasonText(t, trial.reasons[0], trial)
          : t('Le geste ' + by + ' a été écarté.', 'The gesture ' + by + ' was skipped.'),
      };
    default: {
      const accepted = trial.signals.accepted > 0 && ['form-only', 'none'].includes(e.level);
      return {
        heading: accepted
          ? t('Requête acceptée, sauvegarde à confirmer', 'Request accepted, save unverified')
          : t('La sauvegarde reste à confirmer', 'Save not confirmed'),
        description: trial.reasons.length
          ? reasonText(t, trial.reasons[0], trial)
          : t(
              'Les observations disponibles ne permettent pas de conclure pour ' + by + '.',
              'The available evidence is inconclusive for ' + by + '.',
            ),
      };
    }
  }
}

export function reasonText(t: Translate, reason: Reason, trial: Trial): string {
  if (
    reason === 'some-fields-hidden' &&
    trial.evidence.count === 1 &&
    trial.evidence.fields.some((f) => f.state === 'hidden')
  )
    return (
      t('Une fiche était visible au contrôle initial. ', 'One record was visible on the initial check. ') +
      hiddenFields(t, trial.evidence)
    );
  const unchecked = numeric(trial.unchecked);
  if (reason === 'unchecked-fields' && unchecked) {
    return unchecked === 1
      ? t(
          '1 champ visible, prérempli ou non piloté, reste hors du contrôle.',
          '1 visible field was prefilled or not controlled and remains unchecked.',
        )
      : unchecked +
          t(
            ' champs visibles, préremplis ou non pilotés, restent hors du contrôle.',
            ' visible fields were prefilled or not controlled and remain unchecked.',
          );
  }
  if (
    reason === 'sensitive-action' &&
    typeof trial.detail === 'string' &&
    Object.hasOwn(sensitiveActions, trial.detail)
  )
    return lookup(t, sensitiveActions, trial.detail);
  if (reason === 'no-independent-read' && ['local-storage', 'indexed-db'].includes(trial.evidence.level))
    return t(
      'Aucune lecture indépendante du serveur ne confirme cette écriture.',
      'No independent read from the server confirms this write.',
    );
  if (reason === 'submission-only' && trial.signals.accepted > 0)
    return t(
      'Aucune relecture indépendante ne confirme la présence de la fiche.',
      'No independent read confirms the presence of the record.',
    );
  return lookup(t, explanations, reason);
}

export const listAndDetail = (t: Translate) =>
  t(
    'Le nombre vient de la liste. Les champs complémentaires proviennent du détail de la même fiche.',
    'The list establishes the count. Additional fields come from the detail for that same record.',
  );

export const responseList = (t: Translate) =>
  t(
    'Le serveur a indiqué une liste dans sa réponse à la création. HumanTest l’a consultée séparément.',
    'The server linked a list in its creation response. HumanTest checked that list separately.',
  );

/** An HTTP error is not enough to infer a duplicate risk. Only the runner
 * can attribute an independently matched record to this particular trial. */
export function httpErrors(trials: Trial[]): string {
  const codes = trials
    .flatMap((trial) => (Array.isArray(trial.signals.httpErrors) ? trial.signals.httpErrors : []))
    .filter((status) => Number.isInteger(status) && status >= 400 && status <= 599);
  const unique = [...new Set(codes)];
  return (
    unique
      .slice(0, 3)
      .map((status) => 'HTTP ' + status)
      .join(', ') + (unique.length > 3 ? ' …' : '')
  );
}
export function retrySummary(t: Translate, run: Run) {
  const affected = run.results.flatMap((group) => group.trials).filter((trial) => trial.retryRisk === true);
  if (!affected.length) return;
  const code = httpErrors(affected);
  const by = [...new Set(affected.map((trial) => lookup(t, gestures, trial.gesture)))];
  const context =
    affected.length === 1
      ? by[0] + t(' · Essai ', ' · Trial ') + quantity(affected[0].repeat)
      : affected.length +
        t(' essais concernés', ' affected trials') +
        (by.length <= 2 ? ' · ' + by.join(', ') : '');
  const heading =
    t('Une fiche retrouvée malgré une erreur', 'Record found despite a failed request') +
    (code ? t(' ' + code, ' · ' + code) : '');
  const description =
    context +
    t(
      ' · Une fiche conforme a été relue par essai.',
      ' · Readback found one matching record per affected trial.',
    );
  const warning = t('Un nouvel envoi pourrait créer un doublon.', 'Retrying could create a duplicate.');
  return { heading, description, warning };
}
export function trialNotes(t: Translate, trial: Trial, omit: Reason[] = [], riskShown = false): string[] {
  const reasons = new Set(trial.reasons);
  if (numeric(trial.unchecked)) reasons.add('unchecked-fields');
  for (const reason of omit) reasons.delete(reason);
  const surface = trial.database?.surface;
  const extras: string[] = [];
  if (trial.retryRisk === true) {
    reasons.delete('disagreement');
    const code = httpErrors([trial]);
    if (!riskShown)
      extras.push(
        (code ? code + ' · ' : '') +
          t(
            'L’envoi a signalé une erreur. Une lecture indépendante a retrouvé une fiche conforme.',
            'The request reported an error. An independent read found a matching record.',
          ),
      );
  }
  if (trial.database?.growth === 'one')
    extras.push(
      t(
        'La table SQLite a gagné une ligne pendant cet essai.',
        'The SQLite table gained one row during this attempt.',
      ),
    );
  if (trial.afterExit === 'verified')
    extras.push(
      t(
        'Les mêmes données restent lisibles dans ce navigateur après avoir quitté la page du formulaire.',
        'The same data is still readable in this browser after leaving the form page.',
      ),
    );
  if (trial.afterExit === 'changed')
    extras.push(
      t(
        'Les données locales ont changé après avoir quitté la page du formulaire.',
        'Local data changed after leaving the form page.',
      ),
    );
  if (trial.afterExit === 'unavailable')
    extras.push(
      t(
        'Impossible de retrouver les mêmes données locales après avoir quitté la page du formulaire.',
        'The same local data could not be found after leaving the form page.',
      ),
    );
  if (trial.evidence.origin === 'list-and-detail') extras.push(listAndDetail(t));
  if (trial.evidence.origin === 'response-list') extras.push(responseList(t));
  if (surface) {
    const label = lookup(t, levels, surface.level);
    const mismatch = surface.fields
      .map((f, i) =>
        trial.evidence.fields.some(
          (d) =>
            d.key === f.key &&
            d.kind === f.kind &&
            d.state !== 'hidden' &&
            f.state !== 'hidden' &&
            f.state !== d.state,
        )
          ? fieldLabel(t, surface.fields, i)
          : '',
      )
      .filter(Boolean);
    const labelFr =
      surface.level === 'html'
        ? 'la page HTML'
        : surface.level === 'rest' || surface.level === 'graphql'
          ? 'l’' + label
          : label;
    if (mismatch.length) {
      extras.push(
        t(
          'SQLite et ' + labelFr + ' divergent pour ' + mismatch.join(', ') + '.',
          'SQLite and ' + label + ' disagree on ' + mismatch.join(', ') + '.',
        ),
      );
      reasons.delete('disagreement');
    } else if (
      surface.collection &&
      numeric(surface.count) !== null &&
      numeric(trial.evidence.count) !== null &&
      surface.count !== trial.evidence.count
    ) {
      extras.push(
        t(
          'Le nombre de fiches diffère entre SQLite et ' + labelFr + '.',
          'The record count differs between SQLite and ' + label + '.',
        ),
      );
      reasons.delete('disagreement');
    }
  }
  return [
    ...comparisonNotes(t, trial),
    ...extras,
    ...[...reasons].map((reason) => reasonText(t, reason, trial)),
  ];
}

export function readLevels(t: Translate, g: GestureResult): string {
  const sources = g.trials.flatMap((trial) =>
    trial.database?.surface ? [trial.evidence.level, trial.database.surface.level] : [trial.evidence.level],
  );
  return [...new Set(sources.map((level) => lookup(t, levels, level)))].join(' / ') || dash;
}

/** Point to the boundary to inspect, without attributing a cause to the app. */
export function suggestion(t: Translate, trial: Trial, run?: Run): string {
  const { outcome, signals, evidence, reasons } = trial;
  if (reasons.includes('no-gesture-effect'))
    return t(
      'Vérifie où se trouve le focus et quel événement déclenche la validation.',
      'Check which control has focus and which event triggers submission.',
    );
  if (reasons.includes('before-submit'))
    return t(
      'Vérifie si le formulaire enregistre automatiquement pendant la saisie.',
      'Check whether the form saves automatically during input.',
    );
  if (outcome === 'duplicate' || outcome === 'extra-signals') {
    if (signals.submissions > 1)
      return t(
        'Vérifie si le geste et le formulaire déclenchent chacun un envoi.',
        'Check whether the gesture and the form each trigger a submission.',
      );
    if (signals.writes > 1)
      return t(
        'Suis le traitement du geste pour repérer l’origine des requêtes répétées.',
        'Trace the gesture to find where repeated requests originate.',
      );
    if (signals.writes === 1)
      return t(
        'Vérifie si le doublon apparaît pendant l’écriture ou lors de la lecture de la liste.',
        'Check whether the duplicate appears during the write or when reading the list.',
      );
    if (['local-storage', 'indexed-db'].includes(evidence.level))
      return t(
        'Compare le contenu du stockage local avant et après le geste.',
        'Compare the browser’s stored data before and after this gesture.',
      );
  }
  if (outcome === 'wrong-value') {
    const { early, late } = differences(t, trial);
    if (early && !late)
      return t(
        'Vérifie les conversions et la préparation des champs avant l’envoi.',
        'Check field conversions and how the request is prepared before sending.',
      );
    if (late && !early)
      return t(
        'Vérifie les transformations appliquées lors de l’écriture puis de la lecture.',
        'Check how values are transformed during the write and when read back.',
      );
    const different = evidence.fields.flatMap((f, i) =>
      f.state === 'different' ? [fieldLabel(t, evidence.fields, i)] : [],
    );
    if (different.length === 1)
      return t(
        'Compare « ' + different[0] + ' » à la saisie, à l’écriture puis à la relecture.',
        'Compare “' + different[0] + '” at input, write and readback.',
      );
    return t(
      'Vérifie la correspondance des champs et les conversions avant l’écriture.',
      'Check field mapping and any conversions before the write.',
    );
  }
  const later = laterTrial(run, trial);
  if (outcome === 'unseen' && later && later.outcome !== 'unknown')
    return t(
      'Vérifie le délai de traitement et les filtres de la liste avant tout nouvel envoi.',
      'Check processing time and list filters before resubmitting.',
    );
  if (outcome === 'unseen')
    return t(
      'Vérifie si le traitement est terminé, puis relis la liste sans renvoyer le formulaire.',
      'Check that processing has finished, then read the list again without resubmitting.',
    );
  if (reasons.includes('browser-session'))
    return t(
      'Si la fiche doit être conservée, cherche-la dans une nouvelle session.',
      'If the record should persist, check for it in a new session.',
    );
  if (later?.outcome === 'missing' && later.level !== 'sqlite')
    return t(
      'Vérifie les filtres et les autorisations de lecture de chaque session.',
      'Check list filters and read permissions in each session.',
    );
  if (later && partiallyVisible(later) && !later.initial && later.level !== 'sqlite')
    return t(
      'Vérifie si les deux sessions autorisent la lecture des mêmes champs.',
      'Check whether both sessions allow the same fields to be read.',
    );
  if (later?.initial === 'observed' && later.outcome === 'found') return '';
  if (later?.initial === 'observed' && later.outcome === 'changed')
    return t(
      'Compare la saisie, les champs transmis et les valeurs visibles à la relecture.',
      'Compare the original input, the submitted fields and the values returned on readback.',
    );
  if (reasons.includes('some-fields-hidden') && evidence.level === 'sqlite')
    return t(
      'Vérifie la correspondance entre les champs saisis et les colonnes de la base de test.',
      'Check how the input fields map to the columns in the test database.',
    );
  if (reasons.includes('some-fields-hidden'))
    return t(
      'Cherche les champs non vérifiables dans la vue détaillée de la fiche.',
      'Look for the unverified fields in a detailed view of the record.',
    );
  if (reasons.includes('filtered'))
    return t(
      'Vérifie si la fiche est visible dans la liste complète, sans filtre.',
      'Check whether the record appears in the full, unfiltered list.',
    );
  return '';
}
