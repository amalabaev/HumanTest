import type { Language } from '../core/types';

/** Fixed editorial text. Never interpolate a request URL, locale, filename or report. */
const repo = 'https://github.com/amalabaev/HumanTest';
const home = 'https://github.com/amalabaev';
const sdk = '<a href="/notices.txt">HumanTest · MIT</a>';
const github = '<a href="' + repo + '/issues">GitHub Issues</a>';
const policy = '<a href="https://openai.com/policies/privacy-policy/">OpenAI</a>';
const runner = '<code>skills/humantest/scripts/humantest.cjs</code>';

const privacy = {
  en: {
    title: 'Privacy',
    intro: 'HumanTest offers three ways to review test evidence. Your choice determines where the files go.',
    sections: [
      [
        'In this browser',
        'Opening an export in this page runs the analysis in the tab. HumanTest does not upload your selection or save it in browser storage. The site fetches its own code and public examples. Close the tab to clear the active review. Delete any downloaded files separately.',
      ],
      [
        'Through a connected AI assistant',
        'An attachment shared in a chat leaves your device. The assistant provider processes it under its own terms. When the assistant calls HumanTest, the remote service receives the tool arguments, temporary file links, identifiers and any supplied file names and types. It reads up to two selected exports to compare field categories, test settings, response codes and readback outcomes. It returns the findings to the assistant.',
      ],
      [
        'Retention and providers',
        'The HumanTest service processes exports in memory for the request only, including files it rejects. It has no report database, analytics, advertising or application logs of file content. This site runs on ChatGPT Sites and Cloudflare infrastructure. Hosting and assistant providers may process network and account information and keep their own operational or conversation records under their policies. HumanTest ignores incoming account identity headers. Manage chat files and deletion with your provider. See ' +
          policy +
          '.',
      ],
      [
        'On your own computer',
        'The CLI and local MCP run on your machine. The local tools can leave reports, private markers and synthetic test records behind. A coding assistant may receive summaries according to its settings. See the <a href="' +
          repo +
          '/blob/main/PRIVACY.md">local privacy notice</a>.',
      ],
      [
        'Your choices',
        'Use synthetic data. Share only the reviewed export when you have permission. Keep databases, code, logs, original reports and checkpoints private. For questions contact the maintainer through ' +
          github +
          '. Issues are public. Never post personal information or private files.',
      ],
    ],
  },
  fr: {
    title: 'Confidentialité',
    intro:
      'HumanTest propose trois façons de vérifier un rapport. Le choix détermine où tes fichiers sont traités.',
    sections: [
      [
        'Dans ce navigateur',
        'Lorsque tu ouvres un export ici, le calcul a lieu dans cet onglet. HumanTest ne téléverse pas tes fichiers et ne les inscrit pas dans le stockage du navigateur. Le site charge son code et les exemples publics. Ferme l’onglet pour quitter l’analyse et supprime séparément les éventuels téléchargements.',
      ],
      [
        'Dans un assistant connecté',
        'Une pièce jointe partagée dans un chat quitte ton appareil. Le fournisseur de l’assistant la traite selon ses propres conditions. Lorsque l’assistant appelle HumanTest, le service distant reçoit les paramètres, les liens temporaires, les identifiants, les noms et les types de fichiers fournis. Il lit un ou deux exports pour confronter les catégories de champs, les réglages de test, les codes HTTP et les valeurs comparées à la relecture. Il renvoie son bilan à l’assistant.',
      ],
      [
        'Conservation et prestataires',
        'Le service HumanTest traite les exports en mémoire le temps de la requête, même en cas de refus. Il ne conserve aucune base de rapports ni journal applicatif des contenus. Il n’utilise ni publicité ni mesure d’audience. Le site utilise ChatGPT Sites et l’infrastructure Cloudflare. Les prestataires d’hébergement et d’IA peuvent traiter les informations réseau et de compte et conserver leurs propres traces techniques ou conversations. HumanTest ignore les en-têtes d’identité. Gère tes fichiers et la suppression de tes chats auprès de ton fournisseur. Voir ' +
          policy +
          '.',
      ],
      [
        'Sur ton ordinateur',
        'La ligne de commande et le MCP local peuvent conserver des rapports, des repères privés et des fiches fictives dans l’application testée. L’assistant de programmation peut recevoir les synthèses selon ses paramètres. Voir la <a href="' +
          repo +
          '/blob/main/PRIVACY.md">notice du moteur local</a>.',
      ],
      [
        'Tes choix',
        'Utilise des données fictives. Partage uniquement un export contrôlé et autorisé. Garde les bases, les sources, les journaux, les rapports complets et les repères privés sur ta machine. Contact via ' +
          github +
          '. Les demandes sont publiques. N’y dépose jamais de données personnelles ou de fichiers privés.',
      ],
    ],
  },
};
const terms = {
  en: {
    title: 'Terms of use',
    intro: 'HumanTest is a free, open-source tool maintained by <a href="' + home + '">amalabaev</a>.',
    sections: [
      [
        'Authorized tests',
        'Use only test evidence you are authorized to analyze and share. Use synthetic inputs in isolated environments. Keep real user data, credentials, payments and live communications out of the test. Do not use the service to retrieve unrelated files or to disrupt its availability.',
      ],
      [
        'Scope and limits',
        'HumanTest compares recorded observations. It cannot authenticate an uploaded file, confirm that two forms are the same or guarantee lasting storage. The hosted service cannot inspect your source code, website or database. Verify important conclusions independently before changing production systems.',
      ],
      [
        'Software and availability',
        'The source code is provided under the ' +
          sdk +
          ' license. The service is provided as available, without a promise of uninterrupted access or error-free results. The software license includes its warranty disclaimer. Local analysis is available independently of this website.',
      ],
      [
        'Support and data',
        'Read the <a href="/privacy?lang=en">privacy notice</a> before sharing files. For help, use ' +
          github +
          ' with a small synthetic example.',
      ],
    ],
  },
  fr: {
    title: 'Conditions d’utilisation',
    intro: 'HumanTest est un outil gratuit et open source maintenu par <a href="' + home + '">amalabaev</a>.',
    sections: [
      [
        'Tests autorisés',
        'Analyse et partage uniquement les résultats pour lesquels tu disposes des autorisations nécessaires. Utilise des données fictives en environnement isolé. Écarte données personnelles réelles, identifiants, paiements et communications réelles. N’utilise pas ce service pour récupérer des fichiers sans rapport avec les tests ou perturber sa disponibilité.',
      ],
      [
        'Portée des résultats',
        'HumanTest compare des observations enregistrées. Il ne peut pas authentifier un fichier, établir que deux formulaires sont identiques ou garantir la conservation des données. Le service distant n’accède ni à ton code, ni au site testé, ni à sa base. Vérifie les conclusions importantes avant toute modification en production.',
      ],
      [
        'Logiciel et disponibilité',
        'Le code est distribué sous licence ' +
          sdk +
          '. Le service est fourni selon sa disponibilité, sans promesse de fonctionnement ininterrompu ou de résultats exempts d’erreurs. La licence précise les limites de garantie. L’analyse locale fonctionne indépendamment de ce site.',
      ],
      [
        'Aide et données',
        'Consulte la <a href="/privacy?lang=fr">notice de confidentialité</a> avant de partager un fichier. Pour obtenir de l’aide, utilise ' +
          github +
          ' avec un petit exemple fictif.',
      ],
    ],
  },
};
const run = '<pre>node skills/humantest/scripts/humantest.cjs export report.json --out evidence.json</pre>';
const samples = ['library-before', 'library-after', 'library-reduced', 'directory-500']
  .map((name) => '<li><a download href="/examples/' + name + '.json">' + name + '.json</a></li>')
  .join('');
const demo = {
  en: {
    title: 'Did the form save every field?',
    intro:
      'Watch the two read-only tools inspect a failed save, a fix and a regression. The video uses four public examples with synthetic data.',
    sections: [
      [
        'What the recording shows',
        'The video follows an MCP client calling the public service, then the in-browser comparator. It is silent, runs for 1 min 42 s and includes the expected handling of three requests outside the tools’ scope. <a href="/demo.mp4">Open the MP4</a>.',
      ],
      [
        'Six passes can hide the same bug',
        'In the <a href="/?lang=en&example=fix">library example</a>, pressing Enter in a field leaves the publisher invisible in the request and the stored value differs from the input. After the fix all eight checks pass. Reverse the files to see a regression. <a href="/?lang=en&example=reduced">Removing those two trials</a> gives six passes but leaves the fix unproven.',
      ],
      [
        'An error does not rule out a write',
        'In the <a href="/?lang=en&example=error">directory example</a>, eight requests returned HTTP 500. Eight records were found. Check existing records before retrying.',
      ],
      [
        'Try it yourself',
        '<a href="/guide?lang=en">Download the four exports</a> and compare them in your browser. The remote tools need a selected evidence export. They cannot inspect a private database, delete records or read private checkpoints.',
      ],
    ],
  },
  fr: {
    title: 'Le formulaire a-t-il enregistré chaque champ ?',
    intro:
      'Les deux outils en lecture seule analysent une erreur, une correction et une régression. Cette vidéo utilise quatre exemples publics avec des données fictives.',
    sections: [
      [
        'Dans la vidéo',
        'La démonstration en anglais montre les réponses du service public dans un client MCP, puis le comparateur dans le navigateur. Cette vidéo sans son dure 1 min 42 s et présente aussi les réponses attendues à trois demandes hors périmètre. <a href="/demo.mp4">Ouvrir le MP4</a>.',
      ],
      [
        'Six réussites peuvent masquer le même défaut',
        'Dans la <a href="/?lang=fr&example=fix">bibliothèque</a>, quand on appuie sur Entrée dans un champ, l’éditeur est invisible dans la requête et la valeur relue diffère de la saisie. Après correction, les huit essais passent. Inverser les fichiers montre une régression. <a href="/?lang=fr&example=reduced">Supprimer les deux essais concernés</a> donne six réussites sans prouver la correction.',
      ],
      [
        'Une erreur peut cacher une écriture',
        'Dans <a href="/?lang=fr&example=error">l’annuaire</a>, huit requêtes renvoient une erreur HTTP 500. Huit fiches sont pourtant retrouvées. Mieux vaut les vérifier avant de réessayer.',
      ],
      [
        'Essayer les exemples',
        '<a href="/guide?lang=fr">Télécharge les quatre exports</a> et compare-les dans ton navigateur. Les outils distants ont besoin d’un export sélectionné. Ils ne peuvent ni ouvrir une base privée, ni supprimer des fiches, ni lire des repères privés.',
      ],
    ],
  },
};
const guide = {
  en: {
    title: 'Review your first export',
    intro:
      'Use HumanTest 0.3 or later to prepare a report for this page. Opening an export here does not send it to a server.',
    sections: [
      [
        'Create an export',
        'In a single-run HumanTest 0.3 report, open <code>report.html</code> and choose <strong>Export initial report (JSON)</strong>. In the local directory demo, use <code>web.html</code>. This export covers the initial run. A separate SQLite check stays local.<br><br>For a command-line export from a <a href="' +
          repo +
          '">checkout of HumanTest</a>, run this command with the path to one local report. It uses Node.js 22.13 or later. No browser installation is needed for this step.' +
          run +
          'The portable skill includes the same runner at ' +
          runner +
          '. You can also use a single-run report from version 0.2.',
      ],
      [
        'Compare the right files',
        'Open one export to audit it. For a comparison, select the baseline first, then the candidate. Only confirm the same scenario if both concern the same form and workflow. An omitted trial, a weaker source or missing fields can prevent a conclusion. Review which observations changed.',
      ],
      [
        'Try the examples',
        'The library files come from a disposable test. The reduced example simulates the loss of the Enter-in-field checks. The directory example shows HTTP 500 responses that still produced records.<ul>' +
          samples +
          '</ul>',
      ],
      [
        'Use a connected assistant',
        'The <a href="' +
          repo +
          '/blob/main/docs/mcp.md">MCP guide</a> describes the two read-only operations. The public endpoint is <code>/api/mcp</code>. If you attach an export to an AI assistant, its provider and the connected service process it. Never send a checkpoint. Maximum size per export is 512 KiB. See the <a href="/evidence.schema.json">structural schema</a>.',
      ],
    ],
  },
  fr: {
    title: 'Analyser un premier export',
    intro:
      'Prépare un rapport avec HumanTest 0.3 ou une version ultérieure. L’ouverture d’un export sur cette page s’effectue dans ton navigateur.',
    sections: [
      [
        'Créer un export',
        'Dans le <code>report.html</code> d’une campagne HumanTest 0.3, choisis <strong>Exporter le bilan initial (JSON)</strong>. Pour la démonstration locale de l’annuaire, ouvre <code>web.html</code>. L’export couvre la campagne initiale. Une relecture SQLite distincte reste locale.<br><br>Pour utiliser la ligne de commande depuis le <a href="' +
          repo +
          '">dépôt HumanTest</a>, remplace report.json par le chemin d’un rapport local. Cette commande nécessite Node.js 22.13 ou plus récent. Aucun navigateur à installer pour cette étape.' +
          run +
          'Le moteur est aussi disponible dans le skill à l’emplacement ' +
          runner +
          '. Un rapport de la version 0.2 contenant une seule campagne convient.',
      ],
      [
        'Comparer les bons fichiers',
        'Ouvre un export pour l’analyser. Pour une comparaison, choisis la référence, puis la nouvelle version. Confirme le scénario commun uniquement pour le même formulaire et le même parcours. Un essai supprimé, une preuve plus faible ou un champ masqué peuvent empêcher de conclure.',
      ],
      [
        'Essayer les exemples',
        'Les fichiers de bibliothèque proviennent d’une application de test jetable. La variante réduite simule le retrait du test avec Entrée dans le champ. L’exemple d’annuaire montre des fiches créées malgré une erreur HTTP 500.<ul>' +
          samples +
          '</ul>',
      ],
      [
        'Utiliser un assistant connecté',
        'Le <a href="' +
          repo +
          '/blob/main/docs/mcp.md">guide MCP</a> décrit les deux opérations de lecture. Le service public est disponible au chemin <code>/api/mcp</code>. Si tu joins un export à un assistant, son fournisseur et le service connecté le traitent. N’envoie jamais de repères privés. Chaque export est limité à 512 Kio. Voir le <a href="/evidence.schema.json">schéma de structure</a>.',
      ],
    ],
  },
};

export const pageCss = `
body {font: 1rem/1.6 "Segoe UI Variable", "Segoe UI", system-ui, sans-serif; color:#103c36;background:#f5f7f3;margin:auto;padding:0 22px 56px;max-width:770px;overflow-wrap:anywhere}
a {color:#155c49;text-underline-offset:0.2em}
header,footer,nav,.brand {display:flex;align-items:center;flex-wrap:wrap;gap:1rem}
header,footer {justify-content:space-between;padding-block:20px;border-block-end:1px solid #c9d8cf}
.brand{gap:.65rem;font-size:1.28rem;font-weight:700;letter-spacing:-.04em;text-decoration:none;color:inherit}
nav,footer {font-size:.925rem}
h1,h2 {text-wrap:balance;line-height:1.15;margin:1.7em 0 .6em;letter-spacing:-.03em}
h1{font-size:clamp(2.1rem,5vw,3rem);margin-top:1.1em}h2{font-size:1.28rem}
p{margin:0 0 1rem}main>p:first-of-type {font-size:1.2rem;color:#345b51}
pre{background:#103c36;color:#f0ffe6;border-radius:12px;padding:1em;white-space:pre-wrap;word-break:break-word}
pre,code {font: .94rem/1.5 Consolas,monospace}
video{display:block;width:100%;aspect-ratio:16/9;height:auto;border-radius:16px;background:#103c36;margin:1.5rem 0}
footer {margin-top:3rem;border-block-end:none;border-block-start:1px solid #c9d8cf}
:focus-visible{outline:3px solid #186a4d;outline-offset:4px}
`;
export function information(path: '/guide' | '/terms' | '/privacy' | '/demo', lang: Language) {
  const p = { '/guide': guide, '/terms': terms, '/privacy': privacy, '/demo': demo }[path][lang];
  const fr = lang === 'fr';
  const switcher = fr ? 'en' : 'fr';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${p.title} · HumanTest</title><link rel="stylesheet" href="/info.css"><link rel="icon" href="/icon.svg"></head><body>
<header><a class="brand" href="/?lang=${lang}"><img src="/icon.svg" width="36" height="36" alt="">HumanTest</a><nav>
<a href="/?lang=${lang}">${fr ? 'Comparateur' : 'Compare reports'}</a><a href="${path}?lang=${switcher}" lang="${switcher}">${fr ? 'English' : 'Français'}</a></nav></header>
<main><h1>${p.title}</h1><p>${p.intro}</p>
${path === '/demo' ? '<video controls playsinline preload="metadata" width="1280" height="720" src="/demo.mp4" aria-label="' + (fr ? 'Démonstration HumanTest en anglais sans son' : 'Silent HumanTest demonstration') + '"><track kind="subtitles" src="/demo.fr.vtt" srclang="fr" label="Français"' + (fr ? ' default' : '') + '><track kind="subtitles" src="/demo.en.vtt" srclang="en" label="English"></video>' : ''}
${p.sections.map(([h, text]) => '<section><h2>' + h + '</h2><div>' + text + '</div></section>').join('')}</main>
<footer><nav><a href="/guide?lang=${lang}">Guide</a><a href="/demo?lang=${lang}">${fr ? 'Démo vidéo' : 'Video demo'}</a><a href="/privacy?lang=${lang}">${privacy[lang].title}</a><a href="/terms?lang=${lang}">${terms[lang].title}</a></nav>
<time datetime="2026-12-26">${fr ? '26 décembre 2026' : '26 December 2026'}</time></footer></body></html>`;
}
