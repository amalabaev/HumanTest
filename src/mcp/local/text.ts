import type { Language } from '../../core/types';
import {
  english,
  explanations,
  french,
  gestures,
  kinds,
  levels,
  lookup,
  recheckOutcomes,
  recheckReasons,
  verdicts,
} from '../../report/labels';
import { messages } from './state';
import type { workflow } from './workflow';

type Checks = ReturnType<typeof workflow>;
export type CheckResult = Awaited<ReturnType<Checks[keyof Checks]>>;
type Code = keyof typeof messages;

const errorsFr: Record<Code, string> = {
  'bad-config': 'Consultez --help et choisissez un projet de test fiable ou une adresse locale.',
  'bad-storage': 'Choisissez pour HUMANTEST_MCP_HOME un dossier privé hors du projet, sans lien symbolique.',
  'scope-changed': 'Le projet ou la cible a changé. Aucun nouveau contrôle n’a été lancé.',
  'plan-changed':
    'Le formulaire ou ses sources de relecture ont changé. Aucun essai n’a été lancé. Vérifiez le formulaire avant de créer un nouveau plan.',
  'unknown-plan': 'Ce plan est introuvable dans le registre local.',
  'unknown-run': 'Cette campagne est introuvable dans le registre local.',
  'plan-expired': 'Le plan a expiré. Préparez un nouveau plan pour vérifier le formulaire actuel.',
  'writes-disabled':
    'L’écriture de données de test est désactivée. Seule la personne qui démarre le serveur peut l’autoriser.',
  'sqlite-disabled':
    'La lecture d’une base de test nécessite un projet autorisé et l’option --allow-test-sqlite.',
  'not-ready':
    'Les repères de relecture ne sont pas disponibles. Ne renvoyez pas le formulaire pour obtenir un résultat.',
  'runtime-missing': 'Préparez d’abord le moteur local de HumanTest et Chromium.',
  'target-unavailable':
    'Démarrez une application de test jetable et choisissez-la avec --project ou --url au lancement du serveur.',
  'engine-error': 'Le moteur local n’a pas pu terminer cette opération. Vérifiez l’installation locale.',
  'no-markers': 'Aucun repère ne permet cette relecture. Le formulaire n’a pas été renvoyé.',
  'database-unavailable':
    'Impossible d’identifier et de lire une base SQLite de test unique. Le formulaire n’a pas été renvoyé.',
  'readback-unavailable':
    'Le formulaire ou la cible ne correspond plus aux repères enregistrés. Le formulaire n’a pas été renvoyé.',
  'invalid-input': 'Utilisez uniquement les paramètres et les identifiants demandés par l’outil.',
  'local-error':
    'Impossible de confirmer l’opération. Consultez la campagne existante avant tout nouvel envoi.',
};

export function errorText(code: Code, lang: Language) {
  return lang === 'fr' ? errorsFr[code] : messages[code];
}

/** Keep existing English codes for clients that display only the text copy.
 * Both translations use the closed report vocabulary, including field ordinals. */
export function describe(result: CheckResult, lang: Language) {
  const t = lang === 'fr' ? french : english;
  const label = (dictionary: Parameters<typeof lookup>[1], key: string) =>
    lang === 'en' && Object.hasOwn(dictionary, key) ? key : lookup(t, dictionary, key);
  const fields = (names: string[]) =>
    names
      .map((name) => {
        const match = /^([a-z]+)(#[1-9]\d?)?$/.exec(name);
        return match ? label(kinds, match[1]) + (match[2] ?? '') : t('Inconnu', 'Unknown');
      })
      .join(', ');
  const duplicateRisk = t(
    'Un nouvel envoi risque de créer un doublon. Vérifiez d’abord les fiches existantes.',
    'Retrying may create duplicates. Check existing records before retrying failed requests.',
  );
  if ('available' in result) {
    if (!('planId' in result))
      return t(
        (result.reason ? lookup(french, explanations, result.reason) : 'Aucun formulaire compatible.') +
          ' Aucune donnée de test n’a été envoyée.',
        'No eligible form' +
          (result.reason ? ' (' + label(explanations, result.reason) + ')' : '') +
          '. No test data was submitted.',
      );
    const actions = result.gestures.map((g) => label(gestures, g)).join(', ');
    const expires =
      lang === 'fr'
        ? new Date(result.expiresAt).toLocaleString('fr-FR', {
            dateStyle: 'short',
            timeStyle: 'medium',
            timeZone: 'UTC',
          }) + ' UTC'
        : result.expiresAt;
    return [
      t('Le plan ' + result.planId + ' expire le ', 'Plan ' + result.planId + ' expires at ') + expires + '.',
      result.attempts + t(' essais prévus · ', ' planned attempts using ') + actions + '.',
      t('Champs détectés · ', 'Field categories include ') + fields(result.fields) + '.',
      result.canReadSqlite
        ? t(
            'La relecture de la base de test est autorisée sur demande.',
            'Test database readback is enabled on request.',
          )
        : t('L’accès à la base est désactivé.', 'Database access is disabled.'),
      result.canWrite
        ? t(
            'Ce plan peut créer des fiches qui resteront dans l’application de test.',
            'Starting the plan may create records that stay in the test app.',
          )
        : t('L’écriture est désactivée.', 'Writes are disabled.'),
    ].join(' ');
  }
  const run = t('Campagne ', 'Run ') + result.runId;
  if (result.status === 'uncertain')
    return t(
      run +
        ' · résultat incertain. Vérifiez les fiches existantes avant tout nouvel envoi pour éviter les doublons.',
      run +
        ' has no confirmed outcome. Inspect existing records before any new submission to avoid duplicates.',
    );
  if (result.status === 'running')
    return t(
      run + ' en cours. Consultez get_check_result avec cet identifiant runId.',
      run + ' is running. Poll get_check_result with this runId.',
    );

  const outcome =
    result.summary.status === 'partial'
      ? t('Le contrôle reste partiel.', 'The result is partial.')
      : result.summary.status === 'issues'
        ? t('Des anomalies ont été détectées.', 'Issues were found.')
        : '';
  if ('sqlite' in result) {
    const summary = result.summary;
    const source = result.sqlite
      ? t('consultation SQLite', 'SQLite lookup')
      : t('relecture web', 'web readback');
    const trials = summary.attempts + (summary.attempts > 1 ? ' essais' : ' essai');
    const heading = [
      t(run + ' · ' + source + ' terminée.', run + ' completed a ' + source + '.'),
      outcome,
      t(
        'Sur ' +
          trials +
          ', la relecture montre au moins une fiche dans ' +
          summary.visible +
          ' cas et une correspondance exacte dans ' +
          summary.found +
          ' cas. Le formulaire n’a pas été renvoyé.',
        summary.found +
          ' of ' +
          summary.attempts +
          ' attempts matched. ' +
          summary.visible +
          ' visible. No form was submitted.',
      ),
    ]
      .filter(Boolean)
      .join(' ');
    const risk = summary.groups.some(
      (g) => g.outcome === 'found' && ['inconclusive', 'rejected', 'unseen'].includes(g.prior ?? ''),
    );
    return [
      heading,
      risk ? duplicateRisk : '',
      ...summary.groups
        .filter((g) => g.outcome !== 'found')
        .map((g) =>
          [
            label(gestures, g.gesture),
            g.attempts.join(', '),
            label(recheckOutcomes, g.outcome),
            g.reason === 'form-changed' ? lookup(t, recheckReasons, g.reason) : '',
            g.read?.different?.length ? t('écart dans ', 'mismatch in ') + fields(g.read.different) : '',
            g.read?.hidden?.length ? t('champs masqués · ', 'hidden ') + fields(g.read.hidden) : '',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
    ]
      .filter(Boolean)
      .join('\n');
  }

  const counts = result.review.after;
  const heading = [
    run + t(' terminée.', ' completed.'),
    outcome,
    t(
      counts.verified +
        (counts.verified > 1 ? ' essais vérifiés' : ' essai vérifié') +
        ' sur ' +
        counts.requested +
        ', ' +
        counts.issues +
        ' avec anomalie et ' +
        counts.incomplete +
        ' sans conclusion.',
      counts.verified +
        ' of ' +
        counts.requested +
        ' verified, ' +
        counts.issues +
        ' with issues, ' +
        counts.incomplete +
        ' incomplete.',
    ),
  ]
    .filter(Boolean)
    .join(' ');
  let changed = false;
  const details = result.summary.gestures.flatMap((g) => {
    const rows = 'groups' in g ? g.groups : [g];
    return rows.map((row) => {
      if (row.reasons?.includes('changed-form')) changed = true;
      return [
        label(gestures, g.gesture),
        'attempts' in row ? row.attempts.join(', ') : '',
        label(verdicts, row.outcome),
        label(levels, row.source),
        row.httpErrors?.length ? 'HTTP ' + row.httpErrors.join(', ') : '',
        row.sent?.different?.length
          ? t('écart à l’envoi dans ', 'request mismatch in ') + fields(row.sent.different)
          : '',
        row.read.different?.length
          ? t('écart à la relecture dans ', 'readback mismatch in ') + fields(row.read.different)
          : '',
        row.read.hidden?.length ? t('champs masqués · ', 'hidden ') + fields(row.read.hidden) : '',
      ]
        .filter(Boolean)
        .join(' · ');
    });
  });
  const fresh = result.summary.freshSession;
  return [
    heading,
    changed
      ? t(
          'Le formulaire a changé (changed-form). HumanTest a arrêté la campagne et annulé les essais restants.',
          'The form changed (changed-form). HumanTest stopped the campaign and skipped any remaining attempts.',
        )
      : '',
    counts.retryRisks
      ? t(
          'Une fiche a été retrouvée malgré une erreur d’envoi. ',
          'A record was observed despite a failed request. ',
        ) + duplicateRisk
      : '',
    ...details,
    fresh
      ? t('Nouvelle session · ', 'Fresh session · ') +
        fresh.found +
        '/' +
        fresh.attempts +
        t(' correspondances.', ' matched.')
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}
