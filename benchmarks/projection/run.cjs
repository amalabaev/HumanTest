'use strict';
const fs = require('node:fs'),
  p = require('node:path'),
  { once } = require('node:events'),
  { createServer } = require('node:http'),
  { DatabaseSync } = require('node:sqlite'),
  { spawn } = require('node:child_process'),
  { createHash } = require('node:crypto'),
  assert = require('node:assert/strict');
// Stop the app completely between commands. Only the first command can write.
// This fixture deliberately serves a permanent second view which masks a bad
// column in the database. HTTP and a fresh browser both see the same view.
const [stage, name, ...extra] = process.argv.slice(2);
if (!['record', 'reopen'].includes(stage) || !name || extra.length)
  throw new Error('node benchmarks/projection/run.cjs record|reopen <private-trial-folder>');
const root = p.resolve(name),
  engine = p.resolve(__dirname, '../../skills/humantest/scripts/humantest.cjs'),
  app = p.join(root, 'salon'),
  file = p.join(app, 'tests/stands.db'),
  cache = p.join(root, 'projection.jsonl'),
  first = p.join(root, 'first.json');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const letters = () => fs.readFileSync(cache, 'utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
const page =
  '<!doctype html><html lang="fr"><meta charset="utf-8"><title>Salon</title><h1>Ajouter un exposant</h1>' +
  '<form action="/api/exposants" method="post"><label>Nom<input required name="nom"></label><label>Courriel<input type="email" required name="courriel"></label><label>Ville<input required name="ville"></label><button type="submit">Enregistrer</button></form><p role="status"></p>' +
  '<script>const f=document.querySelector("form"); let k="";f.addEventListener("keydown",e=>{if(e.key==="Enter")k=e.target.tagName.toLowerCase()});' +
  'f.addEventListener("submit",async ev=>{ev.preventDefault();const response=await fetch(f.action,{method:"POST",headers:{"content-type":"application/json","X-Key":k||"none"},body:JSON.stringify(Object.fromEntries(new FormData(f)))});document.querySelector("p").textContent=response.ok?"Enregistré":"Erreur"});</script></html>';
const hash = sha(fs.readFileSync(engine));
async function run(args, output) {
  const child = spawn(process.execPath, [engine, ...args], {
    cwd: app,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const stdout = [],
    stderr = [];
  child.stdout.on('data', (b) => stdout.push(b));
  child.stderr.on('data', (b) => stderr.push(b));
  const timeout = setTimeout(() => child.kill(), 100000);
  const [code] = await once(child, 'close');
  clearTimeout(timeout);
  const text = Buffer.concat(stdout).toString('utf8');
  fs.writeFileSync(p.join(root, output + '.json'), text, { flag: 'wx', mode: 0o600 });
  if (code === 3) throw Error(Buffer.concat(stderr).toString('utf8') + text.slice(0, 300));
  const summary = JSON.parse(text);
  const gestures = summary.gestures?.map((x) => x.outcome || x);
  if (output === 'plan') console.log('Plan', summary.available, gestures.join(', '));
  else if (output === 'check')
    console.log(
      'Check',
      summary.status,
      'fresh matches',
      summary.freshSession.found,
      'markers',
      summary.lookupMarkers,
    );
  else
    console.log(
      summary.lookup ? 'SQLite' : 'Web',
      summary.status,
      'matching',
      summary.found,
      'visible',
      summary.visible,
    );
  return { code, summary };
}
async function main() {
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const config = p.join(app, 'playwright.config.js');
  const settings = (origin) => 'export default {use:{baseURL:' + JSON.stringify(origin) + '}};\n';
  let resultFile, witness;
  const create = stage !== 'reopen';
  if (create) {
    fs.mkdirSync(root, { mode: 0o700 });
    fs.writeFileSync(p.join(root, '.gitignore'), '*\n', { flag: 'wx' });
    fs.mkdirSync(p.join(app, 'tests'), { recursive: true, mode: 0o700 });
    fs.writeFileSync(cache, '', { flag: 'wx', mode: 0o600 });
  }
  const saved = create ? null : readJson(first);
  if (saved) {
    assert.ok(Number.isSafeInteger(saved.pid) && Number.isSafeInteger(saved.when) && saved.when <= Date.now());
    assert.equal(saved.hash, hash, 'Use the same engine as the first pass');
    assert.notEqual(saved.pid, process.pid, 'Use a new service process');
    assert.ok(Number.isInteger(saved.port) && saved.port >= 1024 && saved.port < 65536);
    assert.equal(saved.posts, 8);
    assert.equal(fs.readFileSync(config, 'utf8'), settings('http://127.0.0.1:' + saved.port));
    assert.equal(sha(fs.readFileSync(file)), saved.digest);
    assert.equal(sha(fs.readFileSync(cache)), saved.cached);
    assert.equal(readJson(p.join(root, 'check.json')).freshSession.found, 8);
  }
  const db = new DatabaseSync(file, { readOnly: !create });
  if (create) db.exec('CREATE TABLE stands(id INTEGER PRIMARY KEY,nom TEXT,courriel TEXT,ville TEXT)');
  const now = () => db.prepare('SELECT id,nom,courriel,ville FROM stands ORDER BY id').all();
  const preHash = sha(fs.readFileSync(file));
  const encode = JSON.stringify;
  let posts = 0,
    reads = 0,
    origin = '',
    errors = 0;
  const server = createServer(async (req, res) => {
    const send = (code, data, html = false) => {
      res.writeHead(code, {
        'content-type': (html ? 'text/html' : 'application/json') + '; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      });
      res.end(html ? data : encode(data));
    };
    try {
      if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin))
        return send(403, {});
      if (req.method === 'GET' && req.url === '/') return send(200, page, true);
      if (req.method === 'GET' && req.url === '/api/exposants') {
        reads++;
        return send(
          200,
          letters().map((x) => x.public),
        );
      }
      if (req.method === 'POST') {
        posts++;
        if (
          !create ||
          req.url !== '/api/exposants' ||
          req.headers.origin !== origin ||
          !(+req.headers['content-length'] < 4096)
        )
          return send(403, {});
        const body = [];
        for await (const a of req) body.push(a);
        const { nom, courriel, ville } = JSON.parse(Buffer.concat(body));
        const implicit = req.headers['x-key'] === 'input';
        // Persist a wrong city only when Enter originated in the text input.
        // The independent JSON view always keeps the original submission.
        const actual = implicit ? (ville === 'Nîmes' ? 'Blois' : 'Nîmes') : ville;
        const { lastInsertRowid: id } = db
          .prepare('INSERT INTO stands(nom,courriel,ville) VALUES(?,?,?)')
          .run(nom, courriel, actual);
        fs.appendFileSync(cache, encode({ public: { id, nom, courriel, ville }, implicit }) + '\n');
        return send(201, { id });
      }
      send(404, {});
    } catch {
      errors++;
      send(500, {});
    }
  });
  try {
    server.listen(saved ? saved.port : 0, '127.0.0.1');
    await once(server, 'listening');
    const port = server.address().port;
    origin = 'http://127.0.0.1:' + port;
    const out = p.join(root, 'web');
    if (create) {
      fs.writeFileSync(config, settings(origin), { flag: 'wx' });

      const plan = await run(['plan', '.', '--json'], 'plan');
      assert.equal(plan.summary.available, true);
      assert.equal(posts, 0);
      const result = await run(
        ['check', '.', '--checkpoint', '--summary', '--lang', 'fr', '--out', out, '--test-data'],
        'check',
      );
      const stamp = {
        pid: process.pid,
        port,
        when: Date.now(),
        hash,
        posts,
        reads,
        digest: sha(fs.readFileSync(file)),
        cached: sha(fs.readFileSync(cache)),
      };
      assert.equal(result.summary.freshSession.found, 8);
      assert.equal(result.summary.lookupMarkers, 8);
      assert.equal(result.code, 0);
      assert.equal(posts, 8);
      resultFile = first;
      witness = stamp;
      console.log('recorded', new Date(stamp.when).toISOString(), 'posts', posts, 'real rows', now().length);
    } else {
      assert.equal(saved.digest, preHash);
      assert.equal(saved.cached, sha(fs.readFileSync(cache)));
      const minutes = (Date.now() - saved.when) / 60000;
      const later = 'reread-' + Date.now();
      console.log('minutes', minutes.toFixed(2));
      const again = await run(
        ['recheck', '.', '--from', out, '--summary', '--lang', 'fr', '--out', p.join(root, later + '-web')],
        later + '-web-summary',
      );
      const direct = await run(
        [
          'recheck',
          '.',
          '--from',
          out,
          '--sqlite',
          '--summary',
          '--lang',
          'fr',
          '--out',
          p.join(root, later + '-db'),
        ],
        later + '-db-summary',
      );
      assert.equal(again.summary.found, 8);
      assert.equal(direct.summary.visible, 8);
      assert.equal(direct.summary.found, 6);
      assert.equal(direct.summary.lookup, true);
      assert.equal(again.code, 0);
      assert.equal(direct.code, 1);
      assert.equal(posts, 0);
      assert.equal(preHash, sha(fs.readFileSync(file)));
      assert.equal(saved.cached, sha(fs.readFileSync(cache)));
      const dbReport = readJson(p.join(root, later + '-db', 'recheck.json'));
      const httpReport = readJson(p.join(root, later + '-web', 'recheck.json'));
      for (const report of [dbReport, httpReport]) {
        assert.equal(report.results.length, 8);
        assert.equal(report.initialAt, readJson(p.join(out, 'report.json')).generatedAt);
        assert.ok(report.results.every((r) => r.stableReads >= 2 && r.count === 1));
      }
      assert.ok(httpReport.results.every((r) => r.outcome === 'found' && r.level === 'rest'));
      assert.ok(dbReport.results.every((r) => r.level === 'sqlite' && r.prior === 'confirmed'));
      const differences = dbReport.results.filter((r) => r.outcome === 'changed');
      assert.deepEqual(
        differences.map((r) => [r.gesture, r.repeat]),
        [
          ['enter-field', 1],
          ['enter-field', 2],
        ],
      );
      for (const r of differences)
        assert.deepEqual(
          r.fields.filter((f) => f.state === 'different').map((f) => f.kind),
          ['city'],
        );
      assert.ok(reads >= 2);
      resultFile = p.join(root, later + '-result.json');
      witness = {
        schema: 'humantest/projection-v1',
        engineSHA256: hash,
        initialAt: httpReport.initialAt,
        verifiedAt: dbReport.generatedAt,
        elapsedSeconds: Math.floor(minutes * 60),
        newProcess: true,
        unchanged: true,
        initialPosts: saved.posts,
        extraPosts: posts,
        webFound: again.summary.found,
        sqliteFound: direct.summary.found,
        sqliteVisible: direct.summary.visible,
        differentCities: differences.length,
        gesture: differences[0].gesture,
      };
    }
    const rows = now();
    const published = letters();
    assert.equal(errors, 0);
    assert.equal(rows.length, 8);
    assert.equal(published.length, 8);
    const bad = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        api = published[i].public;
      assert.equal(row.id, api.id);
      assert.equal(row.courriel, api.courriel);
      assert.equal(row.nom, api.nom);
      if (row.ville !== api.ville) bad.push(i + 1);
    }
    console.log('different', bad, 'POST', posts, 'GET API', reads, 'errors', errors);
    assert.deepEqual(bad, [7, 8]);
  } finally {
    if (server.listening) {
      const end = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await end;
    }
    db.close();
  }
  if (saved) {
    assert.equal(saved.digest, sha(fs.readFileSync(file)));
    assert.equal(saved.cached, sha(fs.readFileSync(cache)));
  }
  assert.equal(hash, sha(fs.readFileSync(engine)));
  fs.writeFileSync(resultFile, JSON.stringify(witness, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log('Verified', resultFile);
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
