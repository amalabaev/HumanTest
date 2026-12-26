'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const all = (s) => [...document.querySelectorAll(s)];
  const flags = all('[data-en]').map((node) => [node, node.textContent, node.dataset.en]);
  const t = (fr, en) => (language === 'fr' ? fr : en);
  const languageButton = $('language');
  const online = Boolean($('install-methods'));
  const query = new URLSearchParams(location.search);
  const fromQuery = (key, choices, fallback) => (choices.includes(query.get(key)) ? query.get(key) : fallback);
  let language = fromQuery('lang', ['fr', 'en'], online ? 'en' : 'fr');
  let method = online ? fromQuery('install', ['skills', 'zip'], 'skills') : 'zip';
  let gesture = fromQuery(
    'gesture',
    all('[data-gesture]').map((b) => b.dataset.gesture),
    'enter-field',
  );
  let lookup = fromQuery('source', ['web', 'sqlite'], 'web');
  const cases = [
    ['doublon', 'Double création', 'Duplicate creation'],
    ['dedoublonne', 'Deux envois, une fiche', 'Two sends, one record'],
    ['erreur', 'Erreur après écriture', 'Error after saving'],
    ['ecrasement', 'Fiches écrasées', 'Overwritten records'],
    ['altere', 'Ville remplacée', 'Changed city'],
    ['fantome', 'Succès sans trace', 'Save with no visible record'],
    ['sqlite', 'SQLite sans liste publique', 'SQLite with no list API'],
    ['brouillons', 'Brouillons locaux', 'Local drafts'],
    ['classique', 'Liste HTML', 'HTML list'],
    ['retard', 'Écriture différée', 'Delayed write'],
    ['incomplet', 'Lecture indisponible', 'Read unavailable'],
    ['contacts', 'Cas de référence', 'Baseline'],
  ];
  let scenario = fromQuery(
    'case',
    cases.map(([id]) => id),
    'doublon',
  );
  // Only public scenario identifiers belong in shareable URLs.
  function share() {
    if (!online || !/^https?:$/.test(location.protocol)) return;
    const url = new URL(location.pathname, location.origin);
    if (language !== 'en') url.searchParams.set('lang', language);
    if (scenario !== 'doublon') url.searchParams.set('case', scenario);
    if (gesture !== 'enter-field') url.searchParams.set('gesture', gesture);
    if (lookup !== 'web') url.searchParams.set('source', lookup);
    if (method !== 'skills') url.searchParams.set('install', method);
    url.hash = location.hash;
    history.replaceState(null, '', url);
  }
  function install() {
    const zip = method === 'zip';
    for (const b of all('[data-method]')) b.setAttribute('aria-pressed', String(b.dataset.method === method));
    if (online)
      $('install-methods').setAttribute('aria-label', t('Mode d’installation', 'Installation method'));
    $('step-one').textContent = zip
      ? t('Extrais le ZIP et lance le test', 'Unzip the skill and run the test')
      : t('Ajoute le skill au projet', 'Add the skill to your project');
    $('install-hint').textContent = zip
      ? t(
          'Avec Node.js 22.13+ et npm, ouvre un terminal dans le dossier qui contient humantest. L’installation est personnelle pour Codex.',
          'Use Node.js 22.13+ and npm in the directory containing humantest. This installs the skill for your Codex user.',
        )
      : t(
          'Avec Git, npm et Node.js 22.20+, utilise un dépôt de test neuf. Choisis le projet si la CLI le demande.',
          'Use Git, npm and Node.js 22.20+ in a fresh test repository. Choose project scope if prompted.',
        );
    $('install-command').textContent = zip
      ? 'node humantest/scripts/install.cjs --demo --lang ' + language
      : 'npx skills add amalabaev/HumanTest --skill humantest -a codex';
    $('step-two').textContent = zip
      ? t('Consulte le bilan', 'Read the report')
      : t('Prépare Chromium et lance le test', 'Set up Chromium and run the test');
    $('demo-hint').textContent = zip
      ? t(
          'Pour rejouer la démo plus tard, utilise cette commande.',
          'To repeat the demo later, use this command.',
        )
      : t('Exécute ces deux lignes dans le même dossier.', 'Run both lines from the same folder.');
    $('demo-command').textContent = zip
      ? 'node humantest/scripts/example.cjs --lang ' + language
      : 'node .agents/skills/humantest/scripts/humantest.cjs setup --lang ' +
        language +
        '\nnode .agents/skills/humantest/scripts/example.cjs --lang ' +
        language;
  }
  const source = (key) =>
    ({
      rest: t('API REST', 'REST API'),
      html: 'HTML',
      sqlite: 'SQLite',
      'local-storage': 'localStorage',
      'form-only': t('Formulaire', 'Form only'),
      none: t('Sans lecture', 'No read'),
    })[key] || '';
  const term = (n, one, many) => (n === 1 ? one : many);
  const testFolder = () => 'examples/' + language + '/';
  function describe(mode, fact, sample) {
    if (mode === 'ecrasement')
      return [
        'failure',
        t('Seule la dernière fiche reste visible', 'Only the last record stays visible'),
        t(
          'Chaque geste semblait réussi. Dans une session neuve, HumanTest ne retrouve que ' +
            sample.fresh.found +
            ' des ' +
            sample.fresh.total +
            ' fiches.',
          'Each gesture appeared to work. A fresh session finds just ' +
            sample.fresh.found +
            ' of the ' +
            sample.fresh.total +
            ' records.',
        ),
      ];
    if (mode === 'erreur')
      return [
        'warning',
        t('Erreur ' + fact.errors[0] + ', fiche retrouvée', 'HTTP ' + fact.errors[0] + ', record found'),
        t(
          'Malgré l’erreur, les trois champs sont présents. Un nouvel envoi pourrait créer un doublon.',
          'All three fields are present despite the error. Sending the form again could create a duplicate.',
        ),
      ];
    if (fact.result === 'duplicate')
      return [
        'failure',
        t('Une action, deux fiches', 'One action, two records'),
        t(
          'Entrée dans le champ provoque deux envois. La liste contient deux fiches avec les trois valeurs attendues.',
          'Enter in the field triggers two requests. The list contains two records with all three expected values.',
        ),
      ];
    if (fact.result === 'extra-signals')
      return [
        'warning',
        t('Deux envois, une seule fiche', 'Two requests, just one record'),
        t(
          'Le serveur dédoublonne les envois. La liste ne contient qu’une fiche, malgré les deux requêtes acceptées.',
          'The server deduplicates the writes. Only one record appears in the list despite two accepted requests.',
        ),
      ];
    if (fact.result === 'wrong-value')
      return [
        'failure',
        t('La ville a changé', 'The city changed'),
        mode === 'sqlite'
          ? t(
              'La ville est correcte dans la requête. Dans la base SQLite de test, deux champs sur trois correspondent.',
              'The correct city was sent. In the test SQLite database, two of three fields match.',
            )
          : t(
              'La ville envoyée diffère de celle retrouvée dans l’API. Le nom et l’e-mail correspondent.',
              'The city in the request differs from the stored city returned by the API. Name and email match.',
            ),
      ];
    if (fact.result === 'unseen')
      return [
        'partial',
        t('Fiche introuvable pendant le test', 'No record seen during the test'),
        t(
          'Le serveur a accepté la requête. La liste ne montre aucune fiche correspondante pendant la période observée.',
          'The server accepted the request. No matching record appeared in the list during the observation window.',
        ),
      ];
    if (fact.result === 'inconclusive')
      return [
        'partial',
        t('Enregistrement impossible à confirmer', 'Save could not be confirmed'),
        t(
          'La création est acceptée, puis la lecture échoue. Le nombre de fiches reste inconnu.',
          'The creation request succeeded but the read failed. The number of records is unknown.',
        ),
      ];
    if (mode === 'brouillons')
      return [
        'ok',
        t('Le brouillon reste dans ce navigateur', 'Draft retained in this browser'),
        t(
          'Après fermeture du formulaire, les deux champs correspondent toujours dans localStorage. Aucune écriture serveur.',
          'Both fields still match in localStorage after closing the form. There was no server write.',
        ),
      ];
    if (mode === 'retard')
      return [
        'ok',
        t('La fiche apparaît après un délai', 'The record appears after a delay'),
        t(
          'La réponse HTTP 202 précède l’écriture. Les relectures suivantes retrouvent les trois champs attendus.',
          'The HTTP 202 response precedes the write. Later reads found all three expected fields.',
        ),
      ];
    if (mode === 'sqlite')
      return [
        'ok',
        t('Une fiche confirmée dans SQLite', 'One record verified in SQLite'),
        t(
          'Aucune liste de lecture sur le site. La base de test autorisée contient les trois valeurs attendues.',
          'The app exposes no list view. The authorized test database holds all three expected values.',
        ),
      ];
    if (mode === 'classique')
      return [
        'ok',
        t('Une fiche dans la liste HTML', 'One record in the HTML list'),
        t(
          'HumanTest recharge la page du serveur et vérifie les trois champs dans la liste, scripts désactivés.',
          'HumanTest reloads the server page and checks all three fields in the list with scripts disabled.',
        ),
      ];
    return [
      'ok',
      t('Une seule fiche conforme', 'One matching record'),
      t(
        'Les ' +
          fact.total +
          ' champs relus correspondent à la saisie. ' +
          (['doublon', 'dedoublonne'].includes(mode)
            ? 'Compare avec Entrée dans le champ.'
            : 'La fiche reste visible en session neuve.'),
        'All ' +
          fact.total +
          ' fields match the intended input. ' +
          (['doublon', 'dedoublonne'].includes(mode)
            ? 'Compare with Enter in the field.'
            : 'The record remains visible in a fresh session.'),
      ),
    ];
  }
  function draw(f) {
    const start = 84,
      mid = 252,
      end = 420,
      center = 53;
    const many = (n) => (n === 2 ? [29, 77] : [center]);
    const writes = many(f.writes),
      rows = many(f.records);
    const rail = (x, y, X, Y, dashed = false) => {
      const d = 'M' + x + ' ' + y + ' C' + (x + 48) + ' ' + y + ' ' + (X - 48) + ' ' + Y + ' ' + X + ' ' + Y;
      return (
        '<path class="rail" d="' +
        d +
        '" ' +
        (dashed ? 'stroke-dasharray="4 5"' : '') +
        '/>' +
        (dashed ? '' : '<path class="motion" d="' + d + '"/>')
      );
    };
    const box = (x, y, content, tone = false, ghost = false) => {
      const color = tone ? 'var(--tone)' : '#d1efe1';
      return (
        '<g transform="translate(' +
        x +
        ' ' +
        y +
        ')" stroke="' +
        color +
        '" stroke-width="1.65" fill="none" stroke-linejoin="round" stroke-linecap="round">' +
        '<rect x="-26" y="-19" width="52" height="38" rx="9" fill="' +
        (ghost ? '#103d37' : tone ? 'var(--soft)' : '#1c534b') +
        '" stroke="' +
        (tone ? 'var(--tone)' : '#73a89a') +
        '" stroke-width="1.15"' +
        (ghost ? ' stroke-dasharray="4 4"' : '') +
        '/>' +
        content +
        '</g>'
      );
    };
    const request = '<path d="m-13 -4 17 -5 9 9-9 9-17 -5Z"/><path d="M-7 0H6m-3-3 3 3-3 3"/>';
    const record = '<circle cx="-7" cy="-3" r="3"/><path d="M-12 6c0-6 10-6 10 0M2 -4h10M2 1h10M2 6h7"/>';
    const question = '<path d="M-4-5a4 4 0 1 1 6 4Q0 0 0 3M0 8h.1"/>';
    const action = '<use href="#' + f.gesture + '" x="-12" y="-12" width="24" height="24" />';
    let s = '<svg viewBox="0 0 504 106" xmlns="http://www.w3.org/2000/svg">';
    for (const y of writes) s += rail(start + 26, center, mid - 26, y, !f.writes);
    for (const [i, y] of writes.entries()) s += rail(mid + 26, y, end - 26, rows[i] ?? center, !f.records);
    s += box(start, center, action);
    for (const y of writes)
      s += box(
        mid,
        y,
        f.writes ? request : '<path d="M-7 0H7"/>',
        f.writes > 1 || !!f.errors.length,
        !f.writes,
      );
    for (const y of rows)
      s += box(
        end,
        y,
        f.records === null ? question : f.records === 0 ? '<path d="M-8 0H8"/>' : record,
        true,
        !f.records,
      );
    $('diagram').innerHTML = s + '</svg>';
  }
  function display() {
    const sample = DATA.samples[scenario];
    const fact = sample.trials.find((f) => f.gesture === gesture);
    const [status, title, explanation] = describe(scenario, fact, sample);
    $('demo').dataset.state = status;
    $('scenario').value = scenario;
    const current = cases.findIndex((c) => c[0] === scenario) + 1;
    $('case-index').textContent = String(current).padStart(2, '0') + '/' + cases.length;
    for (const b of all('[data-gesture]'))
      b.setAttribute('aria-pressed', String(b.dataset.gesture === gesture));
    $('writes').textContent = fact.writes;
    $('records').textContent = fact.records === null ? '?' : fact.records;
    $('write-label').textContent =
      fact.writes === 0
        ? t('Envoi serveur', 'Server writes')
        : t(term(fact.writes, 'Requête', 'Requêtes'), term(fact.writes, 'Request', 'Requests'));
    $('row-label').textContent =
      fact.records === null
        ? t('Fiches visibles', 'Records read')
        : t(
            fact.records < 2 ? 'Fiche relue' : 'Fiches relues',
            term(fact.records, 'Record read', 'Records read'),
          );
    $('finding').textContent = title;
    $('explanation').textContent = explanation;
    $('lab-meta').textContent =
      fact.attempts + t(' essais identiques · ', ' identical trials · ') + source(fact.channel);
    $('report').href = testFolder() + scenario + '.html';
    draw(fact);
  }
  function showLookup() {
    const web = lookup === 'web';
    const labels = {
      click: t('Clic', 'Click'),
      type: t('Frappe', 'Typing'),
      'enter-button': t('Entrée · bouton', 'Enter · button'),
      'enter-field': t('Entrée · champ', 'Enter · field'),
    };
    $('lookup-choice').setAttribute('aria-label', t('Source de vérification', 'Verification source'));
    for (const b of all('[data-lookup]')) b.setAttribute('aria-pressed', String(b.dataset.lookup === lookup));
    $('lookup-report').href = testFolder() + 'lookup-' + lookup + '.html';
    $('lookup-link-label').textContent = web
      ? t('Voir le contrôle web', 'View web check')
      : t('Voir le contrôle SQLite', 'View SQLite check');
    $('lookup-rows').replaceChildren(
      ...DATA.inspection.map((item) => {
        const tr = document.createElement('tr');
        const name = document.createElement('th');
        name.scope = 'row';
        name.textContent = labels[item.gesture];
        tr.append(name);
        const code = tr.insertCell();
        code.textContent = item.code;
        if (item.code >= 400) code.dataset.bad = '';
        const result = tr.insertCell();
        result.dataset[web ? 'unknown' : item.ok ? 'good' : 'bad'] = '';
        result.textContent = web
          ? t('Inconnue', 'Unknown')
          : item.count + ' × ' + (item.ok ? t('conforme', 'matched') : t('différente', 'different'));
        return tr;
      }),
    );
    $('lookup-note').textContent = web
      ? t(
          'Deux essais par geste. La réponse 500 ne dit pas si la fiche a été créée. Passe à SQLite pour le vérifier.',
          'Two trials per gesture. HTTP 500 leaves the save uncertain. Select SQLite to check what was stored.',
        )
      : t(
          'Deux villes diffèrent après la frappe. Les deux fiches associées aux erreurs 500 sont en base.',
          'Two cities differ after typing. Both records associated with HTTP 500 are in the database.',
        );
  }
  function translate() {
    document.documentElement.lang = language;
    document.title = 'HumanTest · ' + t('Du geste à la fiche enregistrée', 'From input to saved record');
    languageButton.lang = t('en', 'fr');
    languageButton.title = t('View in English', 'Voir en français');
    languageButton.textContent = t('EN', 'FR');
    $('demo').setAttribute('aria-label', t('Comparaison des gestes', 'Compare gestures'));
    $('choose').setAttribute('aria-label', t('Geste à comparer', 'Gesture to compare'));
    $('scenario').setAttribute('aria-label', t('Choisir un scénario', 'Choose a scenario'));
    for (const [node, fr, en] of flags) node.textContent = t(fr, en);
    for (const a of all('[data-report]')) a.href = testFolder() + a.dataset.report;
    $('scenario').replaceChildren(...cases.map(([id, fr, en]) => new Option(t(fr, en), id)));
    install();
    if (DATA.sizes.skill)
      $('archive-size').textContent = Math.round(DATA.sizes.skill / 1024) + t(' Kio', ' KiB');
    $('trial-total').textContent = DATA.attempts;
    const size = (value) => value.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-US');
    $('context-size').textContent = t(
      'Le moteur fonctionne localement, sans clé d’API. Sur les douze exemples, les bilans --summary totalisent ' +
        size(DATA.context.summaryBytes) +
        ' octets contre ' +
        size(DATA.context.reportBytes) +
        ' pour les rapports complets. Les deux formats sont mesurés en JSON compact. Les détails restent disponibles sur le disque.',
      'The runner works locally without an API key. Across the twelve examples, --summary totals ' +
        size(DATA.context.summaryBytes) +
        ' bytes versus ' +
        size(DATA.context.reportBytes) +
        ' for full reports. Both are measured as compact JSON. Full details stay available on disk.',
    );
    $('engine').textContent = 'Chromium ' + DATA.chromium;
    for (const b of all('[data-copy]'))
      b.setAttribute(
        'aria-label',
        b.dataset.copy === 'prompt'
          ? t('Copier la demande', 'Copy prompt')
          : b.dataset.copy === 'install-command'
            ? t('Copier la commande d’installation', 'Copy installation command')
            : t('Copier la commande de démonstration', 'Copy demo command'),
      );
    display();
    showLookup();
  }
  if (online) {
    document.querySelector('.actions .primary').addEventListener('click', () => {
      method = 'zip';
      install();
      share();
      $('installer').scrollIntoView();
    });
    document.querySelector('.actions .secondary').addEventListener('click', () => {
      method = 'skills';
      install();
      share();
    });
  }
  for (const button of all('[data-method]'))
    button.addEventListener('click', () => {
      method = button.dataset.method;
      install();
      share();
    });
  for (const button of all('[data-lookup]'))
    button.addEventListener('click', () => {
      lookup = button.dataset.lookup;
      showLookup();
      share();
    });
  $('scenario').addEventListener('change', (event) => {
    scenario = event.target.value;
    display();
    share();
  });
  for (const button of all('[data-gesture]'))
    button.addEventListener('click', () => {
      gesture = button.dataset.gesture;
      display();
      share();
    });
  languageButton.addEventListener('click', () => {
    language = t('en', 'fr');
    translate();
    share();
  });
  for (const b of all('[data-copy]'))
    b.addEventListener('click', async () => {
      const text = $(b.dataset.copy).textContent,
        status = $('copy-status');
      let success = false;
      try {
        await navigator.clipboard.writeText(text);
        success = true;
      } catch {}
      if (!success) {
        const range = document.createRange(),
          selection = window.getSelection();
        range.selectNodeContents($(b.dataset.copy));
        selection.removeAllRanges();
        selection.addRange(range);
        try {
          success = document.execCommand('copy');
        } catch {}
        if (success) selection.removeAllRanges();
      }
      const label = success ? t('Copié', 'Copied') : t('Sélectionné', 'Selected');
      status.textContent = label;
      b.querySelector('span').textContent = label;
      if (success) b.querySelector('use').setAttribute('href', '#done');
      setTimeout(() => {
        b.querySelector('span').textContent = t('Copier', 'Copy');
        b.querySelector('use').setAttribute('href', '#copy');
        status.textContent = '';
      }, 2200);
    });
  translate();
})();
