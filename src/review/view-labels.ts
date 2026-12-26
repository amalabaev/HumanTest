import type { Concern, CoverageGap, ReviewDecision, TrialReview } from './types';

type Labels<T extends string> = Record<T, readonly [string, string]>;

/** Closed vocabulary shared by the terminal and the standalone review. */
export const headlines = {
  fixed: ['Correction observée sur les essais comparés', 'Fix observed in the compared trials'],
  regression: ['Une nouvelle anomalie est apparue', 'A new issue appeared'],
  issue: ['Le contrôle révèle une anomalie', 'The check found an issue'],
  verified: ['Résultat conforme sur le périmètre testé', 'Verified within the tested scope'],
  incomplete: ['Les preuves ne suffisent pas pour conclure', 'More evidence is needed'],
} as const satisfies Labels<ReviewDecision>;

export const changes = {
  added: ['Ajouté', 'Added'],
  removed: ['Retiré', 'Removed'],
  regressed: ['Nouvelle anomalie', 'New issue'],
  resolved: ['Écart non reproduit', 'Issue not reproduced'],
  persistent: ['Anomalies dans les deux essais', 'Issues in both trials'],
  uncertain: ['Comparaison limitée', 'Limited comparison'],
  unchanged: ['Inchangé', 'Unchanged'],
} as const satisfies Labels<NonNullable<TrialReview['change']>>;

export const concerns = {
  'not-tested': ['Essai non lancé', 'Trial not run'],
  skipped: ['Essai écarté', 'Skipped trial'],
  'quick-mode': ['Observation en mode rapide', 'Quick observation mode'],
  'not-confirmed': ['Enregistrement non confirmé', 'Save unconfirmed'],
  unstable: ['Résultats instables', 'Inconsistent results'],
  'wrong-value': ['Valeur différente de la saisie prévue', 'Value differs from the intended input'],
  duplicate: ['Plusieurs fiches liées au même essai', 'Multiple records linked to the same trial'],
  'request-failed': ['Échec d’une requête d’écriture', 'Write request failed'],
  'retry-risk': ['Risque de doublon en cas de nouvel envoi', 'Resubmitting risks a duplicate'],
  'extra-signals': ['Envois répétés, doublon non établi', 'Repeated sends, duplicate unconfirmed'],
  'transmission-differs': ['Écart dès l’envoi', 'Mismatch in the request'],
  'unverified-fields': ['Champs non vérifiés', 'Unverified fields'],
  'partial-collection': ['Lecture limitée à une partie des fiches', 'Partial collection read'],
  'weak-evidence': ['Preuve de sauvegarde insuffisante', 'Limited evidence of a save'],
  'missing-recheck': ['Relecture en session neuve absente', 'No fresh-session check'],
  'recheck-incomplete': ['Relecture en session neuve partielle', 'Partial fresh-session check'],
  'recheck-changed': ['Écart lors du contrôle ultérieur', 'Mismatch on a later check'],
  'recheck-missing': ['Fiche introuvable en session neuve', 'Record not found in a fresh session'],
  'identity-changed': ['Identifiant différent à la relecture', 'Different ID on readback'],
  'database-unverified': ['Lecture de la base de test non concluante', 'Inconclusive test database read'],
  'table-growth': ['Variation inattendue du nombre de lignes', 'Unexpected change in the row count'],
  'surface-disagrees': ['La vue web et la base divergent', 'Web and database results disagree'],
  'browser-unverified': ['Conservation dans le navigateur non confirmée', 'Browser persistence unconfirmed'],
  'inconsistent-evidence': ['Mesures contradictoires', 'Conflicting evidence'],
} as const satisfies Labels<Concern>;

export const gaps = {
  'scenario-unconfirmed': [
    'Vérifie que les deux rapports portent sur le même scénario avant d’utiliser --same-scenario.',
    'Check that both reports cover the same scenario before using --same-scenario.',
  ],
  'shorter-window': ['Fenêtre d’observation raccourcie', 'Shorter observation window'],
  'shorter-settle': ['Délai de stabilisation raccourci', 'Shorter settling time'],
  'timing-changed': [
    'Observation prolongée, résultat au délai initial inconnu',
    'Longer observation, outcome at the original deadline unknown',
  ],
  'sequence-changed': [
    'Séquence différente avant la relecture finale',
    'Different sequence before the final readback',
  ],
  'submission-lost': ['Événement de soumission non retrouvé', 'Form submission event no longer observed'],
  'pagination-lost': ['Fin de la liste paginée non vérifiée', 'End of the paginated list no longer verified'],
  'reduced-mode': ['Passage au mode rapide', 'Switched to quick mode'],
  'entry-changed': ['Accès au formulaire modifié', 'Different path to the form'],
  'trial-removed': [
    'Au moins un essai du premier rapport n’a pas été rejoué.',
    'At least one trial from the first report was not repeated.',
  ],
  'field-removed': ['Champ précédemment suivi absent', 'Previously tracked field missing'],
  'field-order-changed': ['Ordre des champs modifié', 'Field order changed'],
  'field-hidden': ['Champ auparavant lisible désormais masqué', 'Previously visible field now hidden'],
  'source-changed': ['Source de relecture différente', 'Different readback source'],
  'collection-lost': ['Lecture complète de la collection perdue', 'Full collection read no longer available'],
  'transmission-lost': ['Données envoyées moins vérifiables', 'Reduced visibility into the request'],
  'recheck-lost': ['Couverture réduite en session neuve', 'Reduced fresh-session coverage'],
  'identity-lost': ['Identité de la fiche moins vérifiable', 'Less evidence of record identity'],
  'database-lost': ['Contrôle de la base réduit', 'Reduced database coverage'],
  'surface-lost': ['Lecture web complémentaire perdue', 'Additional web read lost'],
  'browser-check-lost': ['Contrôle du stockage navigateur réduit', 'Reduced browser storage coverage'],
} as const satisfies Labels<CoverageGap>;
