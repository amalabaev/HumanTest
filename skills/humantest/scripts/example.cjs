'use strict';
// A disposable application unknown to the engine. Check it by project path
// alone, then verify the transmitted markers in its test database. Run from
// the extracted skill or any installation with the runtime prepared.
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { parseArgs } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const engine = path.join(__dirname, 'humantest.cjs');
const gestures = ['click', 'type', 'enter-button', 'enter-field'];
const page =
  '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Annuaire</title>' +
  '<h1>Ajouter une personne</h1><form method="post" action="/api/personnes/create">' +
  '<label>Nom<input name="nom" required></label><label>Courriel<input type="email" name="courriel" required></label>' +
  '<label>Ville<input name="ville" required></label><button type="submit">Ajouter au carnet</button></form>' +
  '<p role="status"></p><script>const form=document.querySelector("form");let enter="",count=0;' +
  'form.addEventListener("keydown",e=>{if(e.key==="Enter")enter=e.target.tagName==="BUTTON"?"enter-button":"enter-field"});' +
  'form.ville.oninput=()=>count++;form.onsubmit=async e=>{e.preventDefault();' +
  'const body=JSON.stringify(Object.fromEntries(new FormData(form)));' +
  'const response=await fetch(form.action,{method:"POST",headers:{"Content-Type":"application/json","X-Gesture":enter||(count>1?"type":"click")},body});' +
  'document.querySelector("p").textContent=response.ok?"Enregistré":"Une erreur est survenue.";};</script></html>';

function project(root, origin) {
  const put = (name, value) => fs.writeFileSync(path.join(root, name), value, { flag: 'wx' });
  put(
    'playwright.config.ts',
    'import {defineConfig} from "@playwright/test";\nexport default defineConfig({use:{baseURL:' +
      JSON.stringify(origin) +
      '}});\n',
  );
  put(
    'tests/annuaire.spec.ts',
    'import {test,expect} from "@playwright/test";\ntest("Nouvelle fiche",async({page})=>{await page.goto("/annuaire/nouveau");await expect(page.getByRole("heading")).toBeVisible()});\n',
  );
  put(
    'openapi.json',
    JSON.stringify(
      {
        openapi: '3.1.0',
        servers: [{ url: '/api' }],
        paths: {
          '/personnes/all': {
            get: {
              operationId: 'listPeople',
              responses: {
                200: {
                  content: {
                    'application/json': {
                      schema: { type: 'object', properties: { items: { type: 'array' } } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      null,
      2,
    ),
  );
}

async function cli(cwd, args, expected) {
  const proc = spawn(process.execPath, [engine, ...args], {
    cwd,
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const buffer = [];
  proc.stdout.on('data', (b) => buffer.push(b));
  proc.stderr.resume();
  const timeout = setTimeout(() => proc.kill(), 120000);
  try {
    const [code] = await once(proc, 'close');
    assert.equal(code, expected, args[0] + ' exit code');
    return JSON.parse(Buffer.concat(buffer).toString('utf8'));
  } finally {
    clearTimeout(timeout);
  }
}
async function measure({ lang = 'fr', quick = false, progress = () => {} } = {}) {
  const { DatabaseSync } = require('node:sqlite');
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ht-project-'));
  const root = path.join(base, 'carnet');
  fs.mkdirSync(path.join(root, 'tests'), { recursive: true });
  const filename = path.join(root, 'tests', 'annuaire.db');
  const db = new DatabaseSync(filename);
  const posts = [];
  let origin = '',
    webReads = 0;
  const errors = [];
  const server = createServer(async (req, res) => {
    try {
      if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin)) {
        res.writeHead(403);
        res.end();
        return;
      }
      res.setHeader('cache-control', 'no-store');
      res.setHeader(
        'content-security-policy',
        "default-src 'self'; script-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
      const url = new URL(req.url, origin);
      if (url.pathname === '/annuaire/nouveau' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(page);
        return;
      }
      if (url.pathname === '/api/personnes/all' && req.method === 'GET') {
        webReads++;
        const items = db.prepare('SELECT id,nom,courriel FROM personnes ORDER BY id').all();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ items }));
        return;
      }
      if (url.pathname === '/api/personnes/create' && req.method === 'POST') {
        if (
          req.headers.origin !== origin ||
          req.headers['content-type'] !== 'application/json' ||
          !(Number(req.headers['content-length']) <= 8192)
        ) {
          res.writeHead(400);
          res.end();
          return;
        }
        const data = [];
        for await (const chunk of req) data.push(chunk);
        const row = JSON.parse(Buffer.concat(data).toString('utf8'));
        const gesture = req.headers['x-gesture'];
        assert.ok(gestures.includes(gesture));
        const ville = gesture === 'type' ? (row.ville === 'Bruges' ? 'Brest' : 'Bruges') : row.ville;
        db.prepare('INSERT INTO personnes(nom,courriel,ville) VALUES(?,?,?)').run(row.nom, row.courriel, ville);
        const code = gesture === 'enter-button' ? 500 : 204;
        posts.push({ row, gesture, code });
        res.writeHead(code);
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (e) {
      errors.push(e);
      res.writeHead(400);
      res.end();
    }
  });
  try {
    db.exec('CREATE TABLE personnes(id INTEGER PRIMARY KEY,nom TEXT,courriel TEXT,ville TEXT)');
    db.prepare('INSERT INTO personnes(nom,courriel,ville) VALUES(?,?,?)').run(
      'Initial',
      'initial@example.test',
      'Tours',
    );
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    project(root, origin);
    progress(1);
    const plan = await cli(base, ['plan', 'carnet', '--json'], 0);
    assert.ok(plan.available);
    assert.deepEqual(
      plan.fields.map((f) => f.kind),
      ['name', 'email', 'city'],
    );
    assert.deepEqual(plan.gestures, gestures);
    assert.equal(posts.length, 0);
    const timing = quick ? ['--wait-ms', '1100', '--settle-ms', '190'] : [];
    progress(2);
    const summary = await cli(
      base,
      [
        'check',
        'carnet',
        '--test-data',
        '--checkpoint',
        '--summary',
        '--lang',
        lang,
        '--out',
        'initial',
        ...timing,
      ],
      2,
    );
    const web = JSON.parse(fs.readFileSync(path.join(base, 'initial', 'report.json'), 'utf8'));
    const trials = web.runs[0].results.flatMap((g) => g.trials);
    assert.equal(trials.length, 8);
    assert.ok(
      trials.every(
        (t) => t.transmission?.length === 3 && t.transmission.every((field) => field.state === 'equal'),
      ),
    );
    assert.ok(trials.every((t) => t.outcome === 'observed' || t.outcome === 'inconclusive'));
    assert.equal(trials.filter((t) => t.signals.httpErrors?.includes(500)).length, 2);
    assert.ok(
      trials
        .filter((t) => t.gesture !== 'enter-button')
        .every(
          (t) =>
            t.evidence.origin === 'project' &&
            t.evidence.fields.some((f) => f.kind === 'city' && f.state === 'hidden'),
        ),
    );
    assert.equal(summary.lookupMarkers, 8);
    assert.ok(trials.every((t) => t.evidence.fields.some((f) => f.kind === 'city' && f.state === 'hidden')));
    const postCount = posts.length;
    assert.equal(postCount, 8);
    progress(3);
    const after = await cli(
      base,
      ['recheck', 'carnet', '--from', 'initial', '--sqlite', '--json', '--lang', lang, '--no-save', ...timing],
      1,
    );
    assert.equal(posts.length, postCount, 'unexpected repeat submission');
    assert.equal(errors.length, 0);
    assert.ok(after.lookup);
    assert.equal(after.results.length, 8);
    assert.equal(after.reads, 16);
    progress(4);
    const oracle = new DatabaseSync(filename, { readOnly: true });
    const observations = [];
    try {
      const count = oracle.prepare('SELECT count(*) AS n FROM personnes').get().n;
      assert.equal(count, 9);
      const lookup = oracle.prepare('SELECT nom,courriel,ville FROM personnes WHERE courriel=?');
      for (const [i, { row, gesture, code }] of posts.entries()) {
        const found = lookup.all(row.courriel);
        assert.equal(found.length, 1);
        assert.equal(found[0].nom, row.nom);
        assert.equal(found[0].courriel, row.courriel);
        const ok = found[0].ville === row.ville;
        const result = after.results[i];
        assert.equal(gesture, gestures[Math.floor(i / 2)]);
        assert.equal(trials[i].gesture, gesture);
        assert.equal(trials[i].signals.writes, 1);
        assert.equal(trials[i].evidence.origin, 'project');
        assert.equal(!!trials[i].signals.httpErrors?.includes(500), code === 500);
        assert.equal(trials[i].outcome, code === 500 ? 'inconclusive' : 'observed');
        assert.equal(ok, gesture !== 'type');
        assert.equal(result.gesture, gesture);
        assert.equal(result.prior, trials[i].outcome);
        assert.equal(result.outcome, ok ? 'found' : 'changed');
        assert.equal(result.count, 1);
        assert.equal(result.fields.find((f) => f.kind === 'city').state, ok ? 'equal' : 'different');
        observations.push({ gesture, repeat: result.repeat, code, rows: found.length, cityMatch: ok });
      }
    } finally {
      oracle.close();
    }
    const output = {
      schema: 'humantest/lookup-lab-v1',
      version: web.version,
      chromium: web.chromium,
      web,
      after,
      witness: { observations, submissions: postCount, extraSubmissions: posts.length - postCount, webReads },
    };
    const text = JSON.stringify(output, null, 2) + '\n';
    for (const p of posts) for (const value of Object.values(p.row)) assert.ok(!text.includes(value));
    for (const value of [base, origin, '/api/personnes', 'annuaire.db', 'initial@example.test'])
      assert.ok(!text.includes(value));
    return output;
  } finally {
    if (server.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    db.close();
    // This directory was just created by mkdtemp above.
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 4 });
  }
}

/** Only constants and computed counts enter this overview. Never export
 * the app's values, source code, private checkpoints or paths. */
function overview(lab, lang) {
  const t = (fr, en) => (lang === 'fr' ? fr : en);
  const labels = [
    t('Clic', 'Click'),
    t('Frappe puis clic', 'Type then click'),
    t('Entrée sur le bouton', 'Enter on button'),
    t('Entrée dans un champ', 'Enter in a field'),
  ];
  const attempts = lab.witness.observations;
  const total = attempts.length;
  const conforming = lab.after.results.filter((r) => r.outcome === 'found').length;
  const rows = gestures
    .map((gesture, i) => {
      const trial = attempts.filter((r) => r.gesture === gesture);
      const matches = trial.filter((r) => r.cityMatch).length;
      const ok = matches === trial.length;
      const status = trial.map((r) => r.code);
      const error = status.some((code) => code >= 400);
      const label = ok ? t('Conforme', 'Matches') : t('Modifiée', 'Changed');
      const code = [...new Set(status)].join(' / ');
      return (
        '<tr><th scope="row">' +
        labels[i] +
        '</th><td class="' +
        (error ? 'warn' : '') +
        '">' +
        code +
        '</td><td class="' +
        (ok ? 'ok' : 'warn') +
        '">' +
        label +
        '</td><td>' +
        matches +
        ' / ' +
        trial.length +
        '</td></tr>'
      );
    })
    .join('');
  const title = t('Que reste-t-il en base ?', 'What reached the database?');
  return (
    '<!doctype html><html lang="' +
    lang +
    '"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';style-src 'unsafe-inline';base-uri 'none';form-action 'none'\">" +
    '<title>HumanTest · ' +
    title +
    '</title><style>' +
    '*{box-sizing:border-box}body{margin:0;background:#f5f5ef;color:#133e39;font:16px/1.54 system-ui,sans-serif}main{max-width:790px;margin:auto;padding:clamp(19px,5vw,54px) clamp(14px,3vw,32px)}header,nav,section{display:flex;align-items:center;justify-content:space-between;gap:14px}header,footer{font-size:13px}header{border-bottom:1px solid #bacac3;padding-bottom:16px}b{font-size:19px;letter-spacing:-.04em}h1{font:normal clamp(32px,5vw,49px)/1.06 Georgia,serif;letter-spacing:-.04em;margin:28px 0 12px}p{margin:8px 0 18px;max-width:68ch}section{background:#123f39;color:white;border-radius:14px;padding:18px clamp(15px,3.5vw,32px);margin:22px 0 15px;justify-content:space-around}section span{font-size:14px;line-height:1.3}section strong{display:block;color:#e0f6ad;font-size:32px;letter-spacing:-.04em;font-weight:600}table{width:100%;text-align:left;font-size:15px;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:12px 6px;border-bottom:1px solid #cdd7d2}thead th{color:#48625d;font-weight:500;font-size:13px}th:first-child{padding-left:0}tbody th{font-weight:550}th:last-child,td:last-child{text-align:right;padding-right:0}.warn{color:#9f3725;font-weight:650}.ok{color:#127056}aside{padding:18px 0;font-size:15px}nav{flex-wrap:wrap}a{flex:1 0 auto;text-align:center;background:#123f39;color:white;font-weight:600;font-size:15px;padding:12px 15px;border-radius:10px}a:hover,a:focus-visible{background:#24675b;text-decoration-thickness:2px}footer{color:#48625d;margin-top:22px}@media(max-width:520px){header,section span,thead th{font-size:12px}header b{font-size:17px}h1{font-size:32px}table{font-size:13px}td,th{padding:10px 3px}td:last-child{white-space:nowrap}th:first-child{max-width:32vw}section{gap:12px;align-items:baseline}section strong{font-size:25px}nav{display:grid;grid-template-columns:1fr;width:100%;gap:8px}}@media print{main{padding:0}section,section strong{color:#123f39}a{color:#123f39}}' +
    '</style></head><body><main><header><b>HumanTest</b><span>' +
    t('Annuaire de démonstration', 'Demo directory') +
    '</span></header><h1>' +
    title +
    '</h1><p>' +
    t(
      'L’API de cet annuaire renvoie le nom et le courriel. Pour vérifier la ville, HumanTest a retrouvé les mêmes fiches dans la base SQLite de test.',
      'The directory API returns names and email addresses. To check the city, HumanTest located the same records in the test SQLite database.',
    ) +
    '</p>' +
    '<section><span><strong>' +
    total +
    '</strong>' +
    t('fiches créées', 'records saved') +
    '</span><span><strong>' +
    conforming +
    ' / ' +
    total +
    '</strong>' +
    t('conformes', 'matching') +
    '</span><span><strong>' +
    lab.witness.extraSubmissions +
    '</strong>' +
    t('nouvel envoi', 'resubmissions') +
    '</span></section>' +
    '<table><thead><tr><th scope="col">' +
    t('Geste', 'Gesture') +
    '</th><th scope="col">HTTP</th><th scope="col">' +
    t('Ville', 'City') +
    '</th><th scope="col">' +
    t('Conformes', 'Matching') +
    '</th></tr></thead><tbody>' +
    rows +
    '</tbody></table><aside>' +
    t(
      'La frappe progressive déclenche une erreur sur la ville malgré une requête correcte. Entrée sur le bouton renvoie une erreur 500 après la sauvegarde. Réessayer pourrait créer un doublon.',
      'Progressive typing changes the stored city even though the request was correct. Enter on the button returns a 500 error after saving. Trying again could create a duplicate.',
    ) +
    '</aside><nav><a href="web.html">' +
    t('1 · Voir le contrôle web', '1 · View web check') +
    '</a><a href="sqlite.html">' +
    t('2 · Voir la relecture SQLite', '2 · View SQLite readback') +
    '</a></nav><footer>' +
    t(
      'Exemple isolé avec deux défauts volontaires. Deux essais par geste. Le serveur temporaire a été arrêté et ses données de test supprimées.',
      'Isolated example with two intentional defects. Each gesture ran twice. The temporary server has stopped and its test data has been removed.',
    ) +
    '</footer></main></body></html>'
  );
}
const usage = 'node example.cjs [--lang fr|en] [--out <folder>] [--quick]';
async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: false,
      strict: true,
      options: {
        out: { type: 'string' },
        lang: { type: 'string' },
        quick: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    }).values;
  } catch {
    console.error(usage);
    return 3;
  }
  const lang = args.lang ?? (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('fr') ? 'fr' : 'en');
  const t = (fr, en) => (lang === 'fr' ? fr : en);
  if (
    !['fr', 'en'].includes(lang) ||
    (args.out !== undefined &&
      (!args.out.trim() || args.out.startsWith('--') || /^[\\/]{2}|[\r\n\0]/.test(args.out)))
  ) {
    console.error(usage);
    return 3;
  }
  if (args.help) {
    console.log(
      usage +
        '\n' +
        t(
          'Créer un annuaire temporaire, tester quatre gestes et comparer les huit fiches avec la base SQLite de démonstration. Choisis un dossier de sortie neuf.',
          'Create a temporary directory app, test four gestures and compare eight records against the demo SQLite database. Choose a new output folder.',
        ),
    );
    return 0;
  }
  const folder = path.resolve(
    args.out ?? path.join('.humantest', 'example-' + new Date().toISOString().replace(/[:.]/g, '-')),
  );
  if (/^[\\/]{2}/.test(folder) || fs.existsSync(folder)) {
    console.error(t('Choisis un nouveau dossier local avec --out.', 'Use --out with a new local folder.'));
    return 3;
  }
  const steps = [
    t('Détection du formulaire à partir du projet', 'Finding the form from the project folder'),
    t('Huit essais dans Chromium, deux par geste', 'Eight Chromium trials, two per gesture'),
    t('Relecture en base sans nouvelle soumission', 'Checking the database without resubmitting'),
    t('Comparaison avec le journal du serveur', 'Comparing with the server log'),
  ];
  const progress = (i) => console.log(i + '/4  ' + steps[i - 1]);
  try {
    await cli(process.cwd(), ['doctor', '--json'], 0);
  } catch {
    console.error(
      t(
        'Prépare le moteur avec node humantest.cjs setup depuis le dossier scripts.',
        'Run node humantest.cjs setup in the scripts folder first.',
      ),
    );
    return 3;
  }
  try {
    fs.mkdirSync(path.dirname(folder), { recursive: true, mode: 0o700 });
    fs.mkdirSync(folder, { mode: 0o700 });
  } catch {
    console.error(
      t('Impossible de créer le nouveau dossier de sortie.', 'Could not create a new output directory.'),
    );
    return 3;
  }
  try {
    const data = await measure({ lang, quick: args.quick, progress });
    const ht = require(engine);
    const save = (file, content) =>
      fs.writeFileSync(path.join(folder, file), content, { flag: 'wx', mode: 0o600 });
    save('lookup.json', JSON.stringify(data, null, 2) + '\n');
    save('web.html', ht.renderHtml({ ...data.web, language: lang }));
    save('sqlite.html', ht.renderRecheckHtml({ ...data.after, language: lang }));
    save('index.html', overview(data, lang));
    console.log(
      t(
        '8 fiches retrouvées · 6 conformes · 2 villes incorrectes · 0 nouvel envoi',
        '8 records found · 6 matching · 2 incorrect cities · 0 resubmissions',
      ),
    );
    console.log(
      t('Bilan', 'Report') +
        '  ' +
        path.join(folder, 'index.html').replace(/[\u0000-\u001f\u007f-\u009f]/g, '?'),
    );
    return 0;
  } catch {
    console.error(
      t(
        'Le contrôle de démonstration n’a pas pu être validé. Aucune conclusion sur le projet.',
        'The demonstration could not be verified. No conclusion about your project.',
      ),
    );
    return 1;
  }
}
if (require.main === module)
  main().then((code) => {
    process.exitCode = code;
  });
module.exports = { measure, overview };
