/** Public vocabulary is deliberately closed. Never interpolate a field name or raw trial value. */
import type { Basis, Finding } from '../evidence/types';
import type { RecheckOutcome, RecheckReason } from '../core/checkpoint';
import type { FieldKind, Gesture, SensitiveDetail } from '../form/types';
import type { Entry, FieldResult, Level, ReadOrigin, Reason, Run, Verdict } from '../core/types';

export type Translate = (fr: string, en: string) => string;
export const french: Translate = (fr) => fr;
export const english: Translate = (_, en) => en;
type Pair = readonly [string, string];
type Dictionary<T extends string> = Record<T, Pair>;

export function lookup(t: Translate, dictionary: Record<string, Pair>, key: string): string {
  return typeof key === 'string' && Object.hasOwn(dictionary, key)
    ? t(...dictionary[key])
    : t('Inconnu', 'Unknown');
}

export const cases = {
  'fluent-avant': ['Fluent UI · rc.21', 'Fluent UI · rc.21'],
  'fluent-apres': ['Fluent UI · rc.22', 'Fluent UI · rc.22'],
  'masque-avant': ['Inputmask · 5.0.2', 'Inputmask · 5.0.2'],
  'masque-apres': ['Inputmask · 5.0.3', 'Inputmask · 5.0.3'],
  contacts: ['Carnet de contacts', 'Contact list'],
  doublon: ['Double création', 'Duplicate creation'],
  ecrasement: ['Une seule fiche visible', 'Only the last record is visible'],
  erreur: ['Erreur après enregistrement', 'Error after saving'],
  sqlite: ['SQLite sans liste publique', 'SQLite without a list view'],
  dedoublonne: ['Envoi dédoublonné', 'Deduplicated write'],
  altere: ['Donnée altérée', 'Changed value'],
  retard: ['Écriture différée', 'Delayed write'],
  brouillons: ['Brouillons locaux', 'Local drafts'],
  fantome: ['Confirmation sans trace', 'Unverified success'],
  classique: ['Formulaire HTML', 'HTML form'],
  incomplet: ['Lecture indisponible', 'Unavailable read'],
} as const satisfies Record<string, Pair>;

export function caseTitle(t: Translate, run: Run): string {
  if (run.kind !== 'demo') return t('Formulaire local', 'Local form');
  return typeof run.label === 'string' && Object.hasOwn(cases, run.label)
    ? lookup(t, cases, run.label)
    : t('Démo locale', 'Local demo');
}

export const gestures = {
  click: ['Clic', 'Click'],
  type: ['Frappe puis clic', 'Type then click'],
  'enter-button': ['Entrée sur le bouton', 'Enter on button'],
  'enter-field': ['Entrée dans le champ', 'Enter in field'],
} as const satisfies Dictionary<Gesture>;

export const entries = {
  'new-link': ['Lien de création suivi', 'Followed a creation link'],
  dialog: ['Fenêtre de création ouverte', 'Opened a creation dialog'],
} as const satisfies Dictionary<Entry>;

export const gestureHints = {
  click: ['Remplissage direct, puis clic sur le bouton.', 'Fill the field directly, then click the button.'],
  type: [
    'Saisir caractère par caractère, puis cliquer sur le bouton.',
    'Type one character at a time, then click the button.',
  ],
  'enter-button': [
    'Appuyer sur Entrée avec le focus sur le bouton.',
    'Press Enter while the button has focus.',
  ],
  'enter-field': ['Appuyer sur Entrée avec le focus dans le champ.', 'Press Enter while the field has focus.'],
} as const satisfies Dictionary<Gesture>;

export const verdicts = {
  confirmed: ['Conforme', 'Verified'],
  observed: ['Observé', 'Observed'],
  'extra-signals': ['Envois répétés', 'Repeated sends'],
  'wrong-value': ['Valeur différente', 'Value differs'],
  duplicate: ['Doublon', 'Duplicate'],
  rejected: ['Rejeté', 'Rejected'],
  unseen: ['Introuvable', 'Not found'],
  inconclusive: ['Indéterminé', 'Inconclusive'],
  skipped: ['Écarté', 'Skipped'],
  unstable: ['Instable', 'Inconsistent'],
} as const satisfies Dictionary<Verdict>;

export const recheckOutcomes = {
  found: ['Retrouvée', 'Found'],
  missing: ['Introuvable', 'Missing now'],
  changed: ['Valeur différente', 'Value differs'],
  multiple: ['Plusieurs fiches', 'Multiple records'],
  'other-identity': ['Autre identifiant', 'Different ID'],
  unknown: ['Indéterminé', 'Inconclusive'],
} as const satisfies Dictionary<RecheckOutcome>;

export const recheckReasons = {
  'form-changed': [
    'Le formulaire actuel ne permet plus de reconstituer la saisie initiale.',
    'The current form cannot reproduce the original input.',
  ],
  'query-unavailable': [
    'La requête de lecture initiale n’a pas été retrouvée dans l’application.',
    'The original read query was not observed in the app.',
  ],
  limited: [
    'La lecture ne couvre pas toutes les fiches ou tous les champs nécessaires.',
    'The read does not cover every required record or field.',
  ],
  unstable: [
    'Les lectures successives ne donnent pas de résultat stable.',
    'Repeated reads did not produce a stable result.',
  ],
  unreadable: [
    'La source initiale n’a pas pu être relue de façon fiable.',
    'The original source could not be read reliably.',
  ],
  conflict: ['Les sources donnent des résultats contradictoires.', 'The available sources disagree.'],
  'wrong-scope': [
    'La source initiale ne fait pas partie du périmètre autorisé.',
    'The original source is outside the allowed scope.',
  ],
  stale: ['La source semble présenter un état antérieur.', 'The source appears to show an earlier state.'],
  'not-located': [
    'Aucune ligne de la base consultée ne peut être attribuée à cet essai.',
    'No row in the inspected database could be linked to this trial.',
  ],
  'scope-ambiguous': [
    'La base est inaccessible ou plusieurs sources sont possibles. La lecture ne permet pas de conclure.',
    'The database is unavailable or more than one source is possible. The read is inconclusive.',
  ],
  'hidden-fields': [
    'Les champs masqués ne peuvent pas être comparés à la saisie.',
    'Hidden fields cannot be compared with the intended input.',
  ],
  'no-identity': [
    'La relecture ne fournit pas d’identifiant comparable.',
    'The current read provides no comparable record ID.',
  ],
} as const satisfies Dictionary<RecheckReason>;

export const statuses = {
  pass: ['Conforme', 'Passed'],
  partial: ['Contrôle partiel', 'Partial coverage'],
  issues: ['Anomalie', 'Issue found'],
} as const satisfies Dictionary<Run['status']>;

export const levels = {
  sqlite: ['SQLite de test', 'Test SQLite database'],
  rest: ['API REST', 'REST API'],
  graphql: ['API GraphQL', 'GraphQL API'],
  html: ['Page HTML', 'HTML page'],
  'local-storage': ['Stockage local', 'Local storage'],
  'indexed-db': ['IndexedDB', 'IndexedDB'],
  'session-storage': ['Session du navigateur', 'Browser session'],
  'form-only': ['Formulaire seul', 'Form only'],
  none: ['Aucune source', 'No source'],
} as const satisfies Dictionary<Level>;

export const scopes = {
  sqlite: [
    'HumanTest a ouvert la base SQLite de test en lecture seule et recherché le marqueur de cet essai.',
    'HumanTest opened the test SQLite database in read-only mode and searched for this trial’s marker.',
  ],
  rest: [
    'HumanTest a interrogé l’API REST pour retrouver la fiche.',
    'HumanTest queried the REST API to look for the record.',
  ],
  graphql: [
    'HumanTest a recherché la fiche avec une requête GraphQL.',
    'HumanTest searched for the record with a GraphQL query.',
  ],
  html: [
    'HumanTest a recherché la fiche dans une nouvelle lecture de la page.',
    'HumanTest looked for the record in a fresh read of the page.',
  ],
  'local-storage': [
    'Le contrôle porte sur le stockage local de ce navigateur. La sauvegarde côté serveur reste inconnue.',
    'This check covers the browser’s local storage. Server persistence is unknown.',
  ],
  'indexed-db': [
    'Le contrôle porte sur la base IndexedDB du navigateur. La sauvegarde côté serveur reste inconnue.',
    'This check covers the browser’s IndexedDB. Server persistence is unknown.',
  ],
  'session-storage': [
    'Le contrôle se limite à la session courante. La conservation après fermeture reste inconnue.',
    'This check covers the current session. Persistence after closing it is unknown.',
  ],
  'form-only': [
    'Le formulaire a émis un événement de soumission. Une soumission ne prouve pas une sauvegarde.',
    'The form emitted a submit event. A submit event does not prove persistence.',
  ],
  none: [
    'Aucune relecture exploitable ne permet de confirmer la sauvegarde.',
    'No usable readback was available to confirm the save.',
  ],
} as const satisfies Dictionary<Level>;

export const origins = {
  'list-and-detail': ['Liste et détail du même identifiant', 'List and detail with the same ID'],
  'test-database': ['Base SQLite de test autorisée', 'Authorized SQLite test database'],
  navigation: ['Page consultée', 'Visited page'],
  'observed-list': ['Liste consultée par l’application', 'List read by the app'],
  'linked-list': ['Liste reliée au formulaire', 'List linked from the form'],
  'response-list': ['Liste indiquée par le serveur', 'List linked by the server'],
  'observed-detail': ['Fiche consultée par l’application', 'Record read by the app'],
  'write-location': ['Emplacement indiqué après écriture', 'Location from write response'],
  collection: ['Collection de la ressource', 'Resource collection'],
  project: ['Indice du projet', 'Project hint'],
  'browser-store': ['Lecture dans le navigateur', 'Browser storage read'],
  query: ['Requête de lecture repérée', 'Observed read query'],
} as const satisfies Dictionary<ReadOrigin>;

export const bases = {
  token: ['Marqueur unique de l’essai', 'Unique trial marker'],
  'distinctive-value': ['Valeur distinctive', 'Distinctive value'],
  'response-id': ['Identifiant de la réponse', 'Response identifier'],
  'new-identity': ['Nouvel identifiant', 'New identifier'],
  none: ['Aucun lien établi', 'No reliable link'],
} as const satisfies Dictionary<Basis>;

export const findings = {
  match: ['Valeurs concordantes', 'Matching values'],
  different: ['Valeurs différentes', 'Different values'],
  multiple: ['Plusieurs résultats', 'Multiple results'],
  unseen: ['Aucune correspondance', 'No match'],
  unrelated: ['Données sans lien', 'Unrelated data'],
  insufficient: ['Preuve insuffisante', 'Insufficient evidence'],
} as const satisfies Dictionary<Finding>;

export const kinds = {
  email: ['E-mail', 'Email'],
  name: ['Nom', 'Name'],
  first: ['Prénom', 'First name'],
  last: ['Nom de famille', 'Last name'],
  title: ['Titre', 'Title'],
  author: ['Auteur', 'Author'],
  publisher: ['Éditeur', 'Publisher'],
  company: ['Entreprise', 'Company'],
  phone: ['Téléphone', 'Phone'],
  city: ['Ville', 'City'],
  postal: ['Code postal', 'Postal code'],
  address: ['Adresse', 'Address'],
  note: ['Note', 'Note'],
  number: ['Nombre', 'Number'],
  date: ['Date', 'Date'],
  url: ['Lien', 'Link'],
  text: ['Texte', 'Text'],
  choice: ['Choix', 'Choice'],
  boolean: ['Case à cocher', 'Checkbox'],
} as const satisfies Dictionary<FieldKind>;

export const fieldStates = {
  equal: ['Concordant', 'Matches'],
  different: ['Différent', 'Different'],
  hidden: ['Non vérifiable', 'Not verifiable'],
} as const satisfies Dictionary<FieldResult['state']>;

/** A blocked operation is described only by category, never by page text. */
export const sensitiveActions = {
  account: [
    'L’action pourrait créer ou modifier un compte utilisateur.',
    'The action could create or change a user account.',
  ],
  communication: [
    'Le formulaire pourrait envoyer un message à un tiers.',
    'The form could send a message to a third party.',
  ],
  payment: ['L’action pourrait déclencher un paiement.', 'The action could initiate a payment.'],
  destructive: [
    'L’action pourrait supprimer ou réinitialiser des données.',
    'The action could remove or reset data.',
  ],
  'external-target': [
    'La destination du formulaire sort du périmètre autorisé.',
    'The form destination falls outside the allowed scope.',
  ],
  privileged: [
    'L’action semble nécessiter des droits élevés.',
    'The action appears to require elevated privileges.',
  ],
  credentials: [
    'Le formulaire semble demander des identifiants ou un secret.',
    'The form appears to request credentials or a secret.',
  ],
  consent: [
    'Le formulaire semble exiger un consentement personnel.',
    'The form appears to require personal consent.',
  ],
  editing: [
    'Le formulaire semble modifier une fiche existante.',
    'The form appears to edit an existing record.',
  ],
} as const satisfies Dictionary<SensitiveDetail>;

export const explanations = {
  'no-form': ['Aucun formulaire compatible n’a été trouvé.', 'No supported form was found.'],
  'multiple-forms': [
    'Plusieurs formulaires sont possibles. Précise celui à vérifier.',
    'Multiple forms are eligible. Select one to verify.',
  ],
  'ambiguous-submit': [
    'Plusieurs actions pourraient valider le formulaire.',
    'The primary submit action is unclear.',
  ],
  'sensitive-action': ['Une action sensible a été écartée.', 'A sensitive action was excluded.'],
  'unsupported-control': [
    'Un contrôle ne peut pas être manipulé automatiquement.',
    'A form control cannot be handled automatically.',
  ],
  'required-input': [
    'Un champ obligatoire ne peut pas être rempli de façon fiable.',
    'A required field cannot be filled reliably.',
  ],
  'ambiguous-gesture': [
    'Le geste peut avoir une autre fonction, par exemple sélectionner une suggestion.',
    'The gesture may do something else, such as selecting a suggestion.',
  ],
  'validation-failed': [
    'La validation du formulaire a interrompu le parcours.',
    'Form validation stopped the journey.',
  ],
  'changed-form': ['Le formulaire a changé pendant le contrôle.', 'The form changed during verification.'],
  navigation: ['La page attendue n’a pas pu être ouverte.', 'The expected page could not be opened.'],
  deadline: ['La durée prévue pour l’essai est écoulée.', 'The trial reached its time limit.'],
  'blocked-origin': [
    'Une destination hors du périmètre autorisé a été bloquée.',
    'A destination outside the allowed scope was blocked.',
  ],
  'unfit-target': [
    'La cible ne convient pas à une vérification automatique.',
    'The target is not suitable for automatic verification.',
  ],
  'browser-session': [
    'Un état de session ne suffit pas à confirmer une sauvegarde durable.',
    'Session state does not establish lasting persistence.',
  ],
  'no-independent-read': [
    'Aucune relecture indépendante n’a pu être effectuée.',
    'No independent readback was available.',
  ],
  filtered: [
    'Les filtres ou la pagination limitent les résultats visibles.',
    'Filters or pagination restrict the visible results.',
  ],
  'single-record': [
    'La lecture d’une seule fiche ne permet pas d’exclure un doublon.',
    'Reading a single record cannot rule out duplicates.',
  ],
  disagreement: ['Les sources consultées donnent des résultats différents.', 'The available sources disagree.'],
  'error-with-records': [
    'L’envoi a signalé une erreur. Des données portant le marqueur sont déjà visibles. Vérifie-les avant tout nouvel envoi.',
    'The request reported an error. Data carrying this marker is already visible. Inspect it before retrying.',
  ],
  'no-write': [
    'Aucune requête d’écriture liée au formulaire n’a été observée.',
    'No form-related write request was observed.',
  ],
  'unchecked-fields': [
    'Certains champs visibles sont préremplis ou non pilotés et restent hors du contrôle.',
    'Some visible fields were prefilled or not controlled and remain unchecked.',
  ],
  'no-gesture-effect': [
    'Aucune soumission ni requête d’écriture détectée pour ce geste. Le clic de référence a fonctionné.',
    'No submission or write request was detected for this gesture. The reference click worked.',
  ],
  'before-submit': [
    'Une trace de la fiche existait déjà pendant la saisie. Son enregistrement ne peut pas être attribué au geste de validation.',
    'The record was already visible during input. The save cannot be attributed to the submit gesture.',
  ],
  'no-observable-result': [
    'Le résultat n’est pas visible dans les sources consultées.',
    'The result is not visible in the inspected sources.',
  ],
  'some-fields-hidden': [
    'La relecture ne permet pas de comparer tous les champs.',
    'Some fields could not be compared during readback.',
  ],
  'no-identifier': [
    'Aucun identifiant fiable ne relie les données à cet essai.',
    'No reliable identifier links the data to this trial.',
  ],
  'sqlite-absent': [
    'Le marqueur est introuvable dans les colonnes de test consultées. Une transformation ou une écriture différée reste possible.',
    'The marker was not found in the inspected test columns. Transformation or delayed storage remains possible.',
  ],
  'sqlite-unavailable': [
    'HumanTest n’a pas pu ouvrir un instantané fiable de la base de test.',
    'HumanTest could not open a reliable snapshot of the test database.',
  ],
  'sqlite-unsupported': [
    'Le schéma, les limites de lecture ou les champs du formulaire ne permettent pas de vérifier ce marqueur dans SQLite.',
    'The schema, read limits or form fields prevent verifying this marker in SQLite.',
  ],
  'sqlite-ambiguous': [
    'Plusieurs interprétations des données SQLite sont possibles. Aucune ne suffit pour conclure.',
    'The SQLite data permits multiple interpretations. None supports a reliable conclusion.',
  ],
  'sqlite-prior': [
    'Le marqueur était déjà présent dans SQLite avant la saisie. Aucune nouvelle fiche ne peut lui être attribuée.',
    'The marker already existed in SQLite before input. No new record can be attributed to it.',
  ],
  'sqlite-no-growth': [
    'La fiche est visible, mais le nombre de lignes dans la table SQLite n’a pas augmenté. Une fiche antérieure a pu être remplacée.',
    'The record is visible, but the SQLite table did not gain a row. An earlier record may have been replaced.',
  ],
  'sqlite-extra-rows': [
    'La table SQLite a gagné plusieurs lignes. Une seule porte le marqueur, les autres peuvent venir d’une opération simultanée.',
    'The SQLite table gained several rows. Only one carries the marker. Other activity may explain the additional rows.',
  ],
  unfinished: [
    'Le traitement n’était pas terminé à la fin de l’observation.',
    'Processing had not finished when observation ended.',
  ],
  'transient-error': [
    'Une erreur temporaire a perturbé les mesures.',
    'A temporary error affected the measurements.',
  ],
  'late-change': [
    'Le résultat a changé après la première observation.',
    'The result changed after the first observation.',
  ],
  'unstable-result': ['Les résultats varient entre les mesures.', 'The measurements disagree.'],
  'invalid-reply': [
    'La réponse ne contient pas de données exploitables.',
    'The response does not contain usable data.',
  ],
  unreadable: ['Impossible de lire la source proposée.', 'The proposed source could not be read.'],
  'changed-intent': [
    'Le geste ne déclenche plus la même action.',
    'The gesture no longer triggers the same action.',
  ],
  'submission-only': [
    'Seule la soumission du formulaire a été constatée.',
    'Only the form submission was observed.',
  ],
  'no-collection': [
    'Aucune liste complète ne permet de compter les résultats.',
    'No complete collection is available to count results.',
  ],
  'limited-sample': [
    'Seule une partie des résultats a pu être examinée.',
    'Only a subset of results could be checked.',
  ],
  'repeated-send': [
    'Des envois répétés ne prouvent pas à eux seuls une double création.',
    'Repeated sends alone do not prove duplicate creation.',
  ],
  'too-many-requests': [
    'Le plafond de requêtes du contrôle a été atteint.',
    'The request limit for this check was reached.',
  ],
  'network-error': [
    'Une requête a échoué avant de fournir une réponse.',
    'A request failed before returning a response.',
  ],
  'reference-unavailable': [
    'Le scénario de référence n’a pas pu être vérifié.',
    'The reference scenario could not be verified.',
  ],
  'not-observed-in-window': [
    'Aucune correspondance pendant la durée d’observation. Une écriture plus tardive reste possible.',
    'No match appeared in the observation window. A later write is still possible.',
  ],
  'method-rejected': [
    'Le serveur a refusé au moins une requête d’écriture.',
    'The server rejected at least one write request.',
  ],
  'stale-data': [
    'La source semble renvoyer un état antérieur.',
    'The source appears to be returning an earlier state.',
  ],
  'unsupported-action': [
    'Cette action ne peut pas être vérifiée automatiquement.',
    'This action cannot be checked automatically.',
  ],
} as const satisfies Dictionary<Reason>;
