import { VERSION, type Language } from '../core/types';
import { demoIds } from '../../demo/apps';
import type { PlanSummary } from '../runner/run';
import { english, french, lookup, sensitiveActions, explanations } from '../report/labels';

const messages: Record<string, [string, string]> = {
  'sqlite-project': [
    'Avec --sqlite, indique un dossier de projet local ou ajoute --project <dossier> à l’URL.',
    'For --sqlite use a local project directory or supply --project <directory> with the URL.',
  ],
  'sqlite-none': [
    'Aucune base SQLite de test clairement identifiée. Seuls les fichiers de test tels que app.test.db ou tests/app.sqlite sont admis.',
    'No clearly identified SQLite test database. Only test files such as app.test.db or tests/app.sqlite qualify.',
  ],
  'sqlite-file': [
    'Base SQLite de test indisponible. Vérifie le format, la taille maximale de 8 Mio, les liens et les fichiers WAL actifs.',
    'Test SQLite file unavailable. Check its header, 8 MiB size limit, file links and live WAL files.',
  ],
  'sqlite-many': [
    'Plusieurs bases de test possibles. Limite --project au dossier de test pertinent.',
    'Multiple candidate test databases. Narrow --project to the relevant test directory.',
  ],
  'sqlite-limit': [
    'Trop de fichiers pour établir une base de test unique. Limite --project à un sous-dossier.',
    'Too many files to choose one test database. Narrow --project to a subdirectory.',
  ],
  'sqlite-recheck': [
    'Cette relecture exige la même base de test. Reprends --sqlite avec le dossier initial.',
    'This recheck needs the same test database. Repeat --sqlite with the original directory.',
  ],
  'bad-checkpoint': [
    'Indique avec --from un dossier de contrôle de cette version contenant checkpoint.private.json.',
    'Pass --from with a check directory from this version containing checkpoint.private.json.',
  ],
  'compare-from': [
    'Indique le rapport après correction puis --from suivi du rapport initial.',
    'Pass the new report followed by --from and the baseline report.',
  ],
  'review-file': [
    'Choisis un fichier JSON local lisible sans lien symbolique, ou un dossier contenant report.json.',
    'Choose a readable local JSON file without a symbolic link, or a folder containing report.json.',
  ],
  'review-destination': [
    'Pour export, donne à --out le nom d’un nouveau fichier .json.',
    'For export, set --out to a new .json file.',
  ],
  'invalid-json': [
    'Fichier illisible. Utilise du JSON en UTF-8 avec des clés uniques.',
    'Unreadable JSON. Use UTF-8 JSON with unique keys.',
  ],
  'too-large': [
    'La taille maximale est de 2 Mio pour un rapport et 512 Kio pour un export.',
    'Reports can be up to 2 MiB and evidence exports up to 512 KiB.',
  ],
  'invalid-report': [
    'Rapport invalide. Utilise le fichier report.json d’un seul contrôle ou un export HumanTest.',
    'Invalid report. Use report.json from a single check or a HumanTest evidence export.',
  ],
  'invalid-evidence': [
    'Export invalide. Recrée le fichier avec la commande export sur le rapport original.',
    'Invalid evidence file. Run export again on the original report.',
  ],
  'private-data': [
    'Données privées refusées. Garde les repères privés en local et utilise report.json.',
    'Private data refused. Keep checkpoints private and use report.json.',
  ],
  'multiple-runs': [
    'Un seul contrôle par rapport est accepté. Choisis un rapport individuel.',
    'Only one run per report is supported. Select a single-run report.',
  ],
  'checkpoint-target': [
    'La route est différente du contrôle initial. Reprends la même page de formulaire.',
    'This route differs from the initial check. Use the same form page.',
  ],
  'checkpoint-form': [
    'La page d’origine ne fournit plus le même formulaire accessible.',
    'The original page no longer exposes an accessible form.',
  ],
  'empty-checkpoint': [
    'Aucun repère exploitable pour ce mode de relecture.',
    'No eligible markers were saved for this readback mode.',
  ],
  'lookup-only': [
    'Aucune collection web relisible. Des marqueurs transmis peuvent être recherchés avec --sqlite si la lecture de la base de test est autorisée.',
    'No eligible web collection. Transmitted markers can be located with --sqlite if reading the test database is authorized.',
  ],
  args: [
    'Option manquante, incompatible ou inconnue. Consulte « help ».',
    'Missing, incompatible or unknown argument. See help.',
  ],
  lang: ['Choisis --lang fr ou --lang en.', 'Use --lang en or --lang fr.'],
  'test-data': [
    'La commande check crée de vraies fiches de test. Lance plan pour inspecter la page ou ajoute --test-data pour une application de test jetable et autorisée.',
    'check creates real test records. Use plan to preview, or pass --test-data for an authorized disposable test app.',
  ],
  limits: ['Valeur numérique hors limites. Consulte « help ».', 'Numeric option out of bounds. See help.'],
  gestures: [
    'Choisis parmi click, type, enter-field, enter-button. Le clic sert de référence.',
    'Choose from click, type, enter-field, enter-button. Click is the reference.',
  ],
  'settle-limit': [
    '--wait-ms doit dépasser --settle-ms d’au moins 100 ms.',
    '--wait-ms must exceed --settle-ms by at least 100 ms.',
  ],
  'local-only': [
    'Seules les adresses HTTP(S) de test sur 127.0.0.1, localhost ou [::1] sans identifiants sont admises.',
    'Use a local HTTP(S) test URL on 127.0.0.1, localhost or [::1] without credentials.',
  ],
  'sensitive-url': [
    'Adresse potentiellement sensible. Utilise un formulaire de création sans paramètre secret.',
    'Potentially sensitive address. Use a create form without secret parameters.',
  ],
  'api-origin': [
    '--api-origin attend uniquement une origine locale avec son port.',
    '--api-origin needs a loopback origin with its port only.',
  ],
  base: [
    '--base attend uniquement une origine locale avec son port.',
    '--base expects a loopback origin with its port only.',
  ],
  'ambiguous-origin': [
    'Plusieurs applications possibles. Donne directement l’URL du formulaire local.',
    'Multiple possible apps. Supply the exact local form URL.',
  ],
  'no-origin': [
    'Aucune origine locale unique détectée. Donne l’URL du formulaire de test déjà démarré.',
    'No unique local origin detected. Provide the running test form URL.',
  ],
  'ambiguous-page': [
    'Plusieurs pages possibles. Choisis l’URL avec inspect, puis lance plan sur cette URL.',
    'Multiple candidate pages. Use inspect to choose an exact URL, then run plan on it.',
  ],
  'incomplete-scan': [
    'Exploration partielle du projet. Utilise l’URL exacte du formulaire.',
    'Project scan was incomplete. Use an explicit form URL.',
  ],
  project: [
    'Chemin introuvable ou non pris en charge. Indique un dossier, un fichier de test ou une URL locale.',
    'Path missing or unsupported. Supply a folder, test file or local URL.',
  ],
  'ambiguous-spec': [
    'Plusieurs tests possibles. Lance spec, puis indique --test-index N.',
    'Several tests are eligible. Run spec, then pass --test-index N.',
  ],
  'no-scenario': [
    'Aucun parcours statique utilisable. Indique directement la page locale du formulaire.',
    'No supported static scenario. Supply the local form URL directly.',
  ],
  spec: ['Fichier Playwright JS/TS local attendu.', 'Expected a local JS/TS Playwright spec.'],
  variant: [
    'Indique --gesture type, enter-button ou enter-field et --out vers un nouveau fichier JS/TS.',
    'Use --gesture type, enter-button or enter-field with --out pointing to a new JS/TS file.',
  ],
  'source-too-large': [
    'Fichier trop grand pour l’analyse statique (512 Kio maximum).',
    'File too large for static analysis (512 KiB maximum).',
  ],
  'demo-id': ['Démonstration inconnue. Consulte « help ».', 'Unknown demo. See help.'],
  'output-exists': [
    'Destination déjà présente. Choisis un nouveau chemin avec --out.',
    'Destination exists. Choose a fresh path with --out.',
  ],
  'output-failed': [
    'Écriture impossible. Vérifie les droits et le chemin de sortie.',
    'Could not write output. Check destination and permissions.',
  ],
  'proof-engine': [
    'Pour --proof, utilise le moteur compilé dans scripts/humantest.cjs.',
    'Use the compiled scripts/humantest.cjs engine for --proof.',
  ],
  'node-version': ['Node.js 22.13 ou ultérieur est requis.', 'Node.js 22.13 or newer is required.'],
  'runtime-missing': [
    'Lance setup une fois pour préparer Playwright et Chromium.',
    'Run setup once to install Playwright and Chromium.',
  ],
  'browser-missing': [
    'Chromium n’a pas démarré. Lance setup et vérifie les bibliothèques système nécessaires à Playwright.',
    'Chromium did not launch. Run setup and check system dependencies for Playwright.',
  ],
  'cache-incomplete': [
    'Cache d’exécution incomplet. Choisis un dossier vide avec HUMANTEST_HOME et relance setup.',
    'Incomplete runtime cache. Select an empty HUMANTEST_HOME and run setup again.',
  ],
  'npm-missing': [
    'Installe npm avec Node.js, puis relance setup.',
    'Install npm with Node.js and run setup again.',
  ],
  'setup-failed': [
    'Installation inachevée. Vérifie npm, le réseau, l’espace libre et les droits du cache.',
    'Setup did not finish. Check npm, network access, free space and cache permissions.',
  ],
  cancelled: [
    'Arrêt demandé. Les éventuelles créations de test sont conservées.',
    'Stopped. Any test records already created remain in the app.',
  ],
  'invalid-syntax': ['Le fichier de test ne peut pas être analysé.', 'Could not parse the test file.'],
  internal: [
    'Opération interrompue. Lance doctor et vérifie que la cible est accessible.',
    'Operation interrupted. Run doctor and check that the target is available.',
  ],
};
export function errorMessage(code: string, lang: Language) {
  const pair = messages[code] ?? [
    'Cette opération n’est pas prise en charge. Consulte le motif indiqué.',
    'This operation is unsupported. Check the reason code.',
  ];
  return pair[lang === 'fr' ? 0 : 1];
}
export function explainPlan(summary: PlanSummary, lang: Language) {
  const t = lang === 'fr' ? french : english;
  const line = summary.available ? t('Formulaire prêt', 'Form ready') : t('Formulaire écarté', 'Form skipped');
  const reason = summary.reason
    ? ' · ' +
      (summary.detail ? lookup(t, sensitiveActions, summary.detail) : lookup(t, explanations, summary.reason))
    : '';
  return [
    line + reason,
    t('Champs détectés', 'Detected fields') + '  ' + (summary.fields.map((f) => f.kind).join(', ') || '—'),
    t('Gestes possibles', 'Available gestures') + '  ' + (summary.gestures.join(', ') || '—'),
    t('Lectures candidates avant saisie', 'Read candidates before input') + '  ' + summary.reads.length,
    ...(summary.database
      ? [t('SQLite de test autorisée · lecture seule', 'Authorized test SQLite · read-only')]
      : []),
    t('Requêtes bloquées', 'Blocked requests') + '  ' + summary.blocked,
    t(
      'Aucune saisie ni validation du formulaire. La preuve se choisit après la création.',
      'No typing or form submission. Evidence is selected after creation.',
    ),
  ].join('\n');
}
export function help(lang: Language) {
  const t = lang === 'fr' ? french : english;
  return [
    'HumanTest  ' +
      VERSION +
      '   ' +
      t('Vérifier ce qu’un formulaire enregistre', 'Verify what a form actually saves'),
    '',
    t('Premiers pas', 'Quick start'),
    '  node humantest.cjs setup',
    '  node humantest.cjs demo doublon',
    '  node humantest.cjs plan http://localhost:3000/contacts/new',
    '  node humantest.cjs check http://localhost:3000/contacts/new --test-data',
    '',
    t('Commandes', 'Commands'),
    '  setup [--offline]     ' +
      t('Préparer le moteur et Chromium une fois', 'Install runtime and Chromium once'),
    '  doctor                ' +
      t('Ouvrir Chromium pour tester le moteur', 'Check runtime by launching Chromium'),
    '  inspect [dir]         ' +
      t('Rechercher les pages et les lectures dans le code local', 'Discover pages and reads in local source'),
    '  spec <file>           ' +
      t('Lister les tests Playwright analysables', 'List supported Playwright scenarios'),
    '  variant <file>        ' +
      t(
        'Copier un test avec --test-index 0 --gesture type --out nouveau.spec.ts',
        'Copy with --test-index 0 --gesture type --out new.spec.ts',
      ),
    '  plan [target]         ' +
      t('Ouvrir la page sans remplir ni valider', 'Preview the page without typing or submitting'),
    '  check [target]        ' +
      t(
        'Tester sur une application locale jetable avec --test-data',
        'Test a disposable local app with --test-data',
      ),
    '  recheck [target]      ' +
      t(
        'Relire sans recréer avec --from <dossier initial>',
        'Read again without creating records with --from <initial folder>',
      ),
    '  demo [id | --all]     ' + t('Exécuter des cas intégrés et isolés', 'Run isolated built-in cases'),
    '  demo restart          ' +
      t(
        'Comparer deux bases SQLite avant et après une vraie relance',
        'Compare two SQLite stores across a real restart',
      ),
    '  serve [id]            ' +
      t('Lancer une démo locale jusqu’à Ctrl+C', 'Serve an interactive demo until Ctrl+C'),
    '  ' + demoIds.join('  '),
    '',
    t(
      'La cible peut être une URL locale, un dossier ou un test Playwright. Dossier courant par défaut.',
      'Target may be a local URL, folder or Playwright test. Defaults to the current folder.',
    ),
    t(
      'Une cible fournie par test sert à repérer la page. Seule variant copie le scénario.',
      'A test target locates its page. Only variant copies the original scenario.',
    ),
    '',
    t('Rapports hors ligne · sans navigateur ni envoi', 'Offline reports · no browser or upload'),
    '  export <report>       ' +
      t(
        'Exporter le JSON minimal sur stdout ou avec --out <nouveau.json>',
        'Export minimal JSON to stdout or --out <new.json>',
      ),
    '  audit <report>        ' + t('Évaluer les preuves disponibles', 'Assess the available evidence'),
    '  compare <after> --from <before> [--same-scenario]',
    '  --same-scenario       ' +
      t(
        'Tu confirmes que les deux contrôles portent sur le même scénario. Sans cette option, la correction reste à confirmer.',
        'You confirm both runs tested the same scenario. Without this flag a fix remains unconfirmed.',
      ),
    '  ' +
      t(
        'Entrées acceptées · report.json, son dossier ou un export HumanTest. Garde checkpoint.private.json en local.',
        'Inputs · report.json, its folder or a HumanTest evidence export. Keep checkpoint.private.json private.',
      ),
    '  ' +
      t(
        'Pour audit et compare, --out <nouveau dossier> écrit review.html et review.json.',
        'For audit and compare, --out <new folder> writes review.html and review.json.',
      ),
    '',
    t('Options', 'Options'),
    '  --lang fr|en  --json  --quiet  --out <' + t('nouveau dossier', 'new directory') + '>  --no-save',
    '  --summary             ' +
      t(
        'Afficher un bilan JSON compact pour check ou recheck. Les rapports détaillés restent disponibles sauf avec --no-save.',
        'Print compact JSON for check or recheck. Full reports remain available unless using --no-save.',
      ),
    '  --gestures click,type,enter-button,enter-field   --repeats 2  (1–6)',
    '  --wait-ms 3200 (400–60000)  --settle-ms 640 (120–59000)  --action-ms 5000 (800–60000)',
    '  --quick               ' +
      t(
        'Terminer dès le premier résultat stable, au risque de manquer un effet tardif',
        'Stop at the first stable result, at risk of missing a late change',
      ),
    '  --sqlite              ' +
      t(
        'Autoriser la lecture de l’unique base SQLite de test du projet (8 Mio max.)',
        'Authorize reading the project’s only SQLite test database (max 8 MiB)',
      ),
    '  --checkpoint          ' +
      t(
        'Conserver localement des repères privés pour recheck, y compris pour un premier contrôle SQLite ultérieur.',
        'Keep private markers locally for recheck, including a later first SQLite lookup.',
      ),
    '  --api-origin http://127.0.0.1:4000  --project <dir>  --base <origin>  --test-index 0',
    '  --form-index 1 | --form <css>   --submit <css>   --proof',
    '',
    t(
      'Le clic de référence est inclus. Le mode check peut laisser des données de test. Aucune suppression automatique.',
      'The reference click is included. check may leave test data behind. No automatic deletion.',
    ),
    t(
      'Sortie check, audit, compare   0 conforme · 1 anomalie · 2 partiel · 3 erreur',
      'check, audit, compare exit   0 pass · 1 issue · 2 partial · 3 error',
    ),
  ].join('\n');
}
