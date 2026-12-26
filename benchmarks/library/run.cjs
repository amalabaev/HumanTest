'use strict';
// Independent observation of an ordinary HTML creation form. The runner gets
// a folder. The witness alone reads SQLite and inspects the raw POSTs.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('node:url');
const { parseArgs } = require('node:util');
const { chromium } = require('playwright');
const { values: flags } = parseArgs({
  options: { quick: { type: 'boolean' }, engine: { type: 'string' }, out: { type: 'string' } },
});
const engine = flags.engine
  ? path.resolve(flags.engine)
  : path.join(__dirname, '../../skills/humantest/scripts/humantest.cjs');
const rounds = flags.quick ? 1 : 2;
const timing = flags.quick ? ['--repeats', '1', '--wait-ms', '1450', '--settle-ms', '270'] : [];
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const digest = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const gestures = ['click', 'type', 'enter-button', 'enter-field'];
const attempts = gestures.flatMap((g) => Array(rounds).fill(g));
const count = attempts.length;
const skillsSHA = digest(engine);

async function execute(cwd, program, args, expected, json = true) {
  const proc = spawn(process.execPath, [program, ...args], {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = [],
    err = [];
  proc.stdout.on('data', (c) => out.push(c));
  proc.stderr.on('data', (c) => err.push(c));
  const stop = setTimeout(() => proc.kill(), 130000);
  try {
    const [code] = await once(proc, 'close');
    assert.equal(
      code,
      expected,
      'Unexpected exit for ' + path.basename(program) + ' · ' + Buffer.concat(err).toString('utf8').slice(-440),
    );
    return json ? JSON.parse(Buffer.concat(out).toString('utf8')) : code;
  } finally {
    clearTimeout(stop);
  }
}

async function withLibrary(broken, task) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ht-books-'));
  let server, db;
  try {
    const app = path.join(root, 'projet');
    fs.cpSync(path.join(__dirname, 'fixture'), app, { recursive: true, errorOnExist: true, force: false });
    const js = path.join(app, 'public/creation.js');
    const original = fs.readFileSync(js, 'utf8');
    assert.ok(original.includes('evenement.submitter'));
    if (broken) fs.writeFileSync(js, original.replace('evenement.submitter', 'document.activeElement'));
    const mod = await import(pathToFileURL(path.join(app, 'application.mjs')).href);
    server = mod.creerApplication();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    fs.writeFileSync(
      path.join(app, 'playwright.config.js'),
      'export default {use:{baseURL:' + JSON.stringify(origin) + '}};\n',
      { flag: 'wx' },
    );
    const file = path.join(app, 'donnees/bibliotheque.sqlite');
    db = new DatabaseSync(file, { readOnly: true });
    const inspect = db.prepare('SELECT id,titre,auteur,editeur FROM livres ORDER BY id');
    const posts = [];
    server.on('request', (req, res) => {
      if (req.method !== 'POST') return;
      const event = { url: req.url };
      posts.push(event);
      const chunks = [];
      req.on('data', (block) => chunks.push(Buffer.from(block)));
      res.once('finish', () => {
        event.code = res.statusCode;
        event.params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      });
    });
    assert.equal(inspect.all().length, 0);
    const result = await task({ app, origin, posts, rows: () => inspect.all(), root });
    const rows = inspect.all();
    assert.equal(rows.length, posts.length);
    const omitted = [];
    for (const [i, p] of posts.entries()) {
      const previous = rows[i];
      assert.equal(p.url, '/livres');
      assert.equal(p.code, 303);
      for (const key of ['titre', 'auteur', 'editeur']) {
        if (!p.params.has(key)) {
          assert.equal(key, 'editeur');
          assert.equal(previous.editeur, 'Non renseigné');
          omitted.push(i + 1);
        } else {
          assert.equal(p.params.getAll(key).length, 1);
          assert.ok(p.params.get(key));
          assert.equal(previous[key], p.params.get(key));
        }
      }
    }
    const expected = broken
      ? rows.length === 1
        ? [1]
        : attempts.flatMap((g, i) => (g === 'enter-field' ? [i + 1] : []))
      : [];
    assert.deepEqual(omitted, expected);
    return { ...result, posts: posts.length, stored: rows.length, omittedAt: omitted };
  } finally {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    db?.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function shallow() {
  return withLibrary(true, async ({ origin, posts }) => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ serviceWorkers: 'block' });
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
      );
      await page.goto(origin);
      await page.getByRole('link', { name: 'Ajouter un livre' }).click();
      for (const [label, value] of [
        ['Titre', 'Un livre de test'],
        ['Auteur', 'Lou Martin'],
        ['Éditeur', 'Éditions du Parc'],
      ]) {
        await page.getByLabel(label).fill(value);
      }
      await page.getByLabel('Éditeur').press('Enter');
      await page.getByRole('status').waitFor({ timeout: 5000 });
      assert.equal(await page.getByRole('status').innerText(), 'Livre ajouté au catalogue.');
      assert.equal(posts.length, 1);
      return { confirmationVisible: true };
    } finally {
      await browser.close();
    }
  });
}

async function evaluate(broken, output) {
  const stage = broken ? 'before' : 'after';
  const check = path.join(output, stage);
  const later = path.join(output, stage + '-later');
  const code = broken ? 1 : 0;
  return withLibrary(broken, async ({ app, posts, rows, root }) => {
    const plan = await execute(app, engine, ['plan', '.', '--json'], 0);
    assert.equal(plan.entry, 'new-link');
    assert.deepEqual(
      plan.fields.map((f) => f.kind),
      ['title', 'author', 'publisher'],
    );
    assert.equal(posts.length, 0);
    const folder = path.join(root, 'private');
    const summary = await execute(
      app,
      engine,
      [
        'check',
        '.',
        '--test-data',
        '--checkpoint',
        '--summary',
        '--proof',
        '--lang',
        'fr',
        '--out',
        folder,
        ...timing,
      ],
      code,
    );
    assert.equal(posts.length, count);
    assert.equal(summary.checkpoints, count);
    assert.equal(summary.freshSession.visible, count);
    const snapshot = rows();
    const recheck = await execute(
      app,
      engine,
      ['recheck', '.', '--from', folder, '--out', later, '--summary', '--lang', 'fr'],
      code,
    );
    assert.deepEqual(rows(), snapshot);
    assert.equal(recheck.visible, count);
    assert.equal(posts.length, count);
    const report = read(path.join(folder, 'report.json'));
    const trials = report.runs[0].results.flatMap((g) => g.trials);
    const reread = read(path.join(later, 'recheck.json')).results;
    assert.equal(trials.length, count);
    assert.equal(reread.length, count);
    for (const [i, t] of trials.entries()) {
      const error = broken && attempts[i] === 'enter-field';
      assert.equal(t.gesture, attempts[i]);
      assert.equal(t.outcome, error ? 'wrong-value' : 'confirmed');
      assert.equal(t.signals.writes, 1);
      assert.equal(t.evidence.level, 'html');
      assert.equal(t.evidence.collection, true);
      assert.equal(t.evidence.count, 1);
      assert.deepEqual(
        t.transmission.map((f) => f.state),
        ['equal', 'equal', error ? 'hidden' : 'equal'],
      );
      assert.deepEqual(
        t.evidence.fields.map((f) => f.state),
        ['equal', 'equal', error ? 'different' : 'equal'],
      );
      assert.equal(reread[i].outcome, error ? 'changed' : 'found');
    }
    assert.equal(recheck.found, broken ? count - rounds : count);
    assert.equal(summary.freshSession.found, recheck.found);
    fs.mkdirSync(check, { mode: 0o700 });
    for (const file of [
      'report.json',
      'report.html',
      'regression.cjs',
      'regression.spec.cjs',
      'REPLAY.md',
      'humantest.cjs',
      'THIRD-PARTY.txt',
    ]) {
      fs.copyFileSync(path.join(folder, file), path.join(check, file), fs.constants.COPYFILE_EXCL);
    }
    return {
      status: summary.status,
      visible: recheck.visible,
      conforming: recheck.found,
      extraSubmissions: posts.length - count,
    };
  });
}

async function replay(broken, output) {
  return withLibrary(broken, async ({ app, posts, origin }) => {
    const script = path.join(output, 'before/regression.cjs');
    const code = await execute(app, script, [origin + '/', '--test-data'], broken ? 1 : 0, false);
    assert.equal(posts.length, count);
    return { code, regressionSHA256: digest(script) };
  });
}

async function run() {
  const output = flags.out
    ? path.resolve(flags.out)
    : fs.mkdtempSync(path.join(os.tmpdir(), 'ht-library-reports-'));
  if (flags.out) fs.mkdirSync(output, { mode: 0o700 });
  const versions = await execute(output, engine, ['doctor', '--json'], 0);
  const summary = {
    engineSHA256: skillsSHA,
    version: versions.version,
    node: versions.node,
    chromium: versions.chromium,
    rounds,
  };
  for (const [name, fn] of [
    ['messageOnly', shallow],
    ['before', () => evaluate(true, output)],
    ['after', () => evaluate(false, output)],
    ['replayBefore', () => replay(true, output)],
    ['replayAfter', () => replay(false, output)],
  ]) {
    const result = await fn();
    console.log(name, JSON.stringify(result));
    summary[name] = result;
  }
  assert.equal(summary.replayBefore.regressionSHA256, summary.replayAfter.regressionSHA256);
  assert.equal(digest(engine), skillsSHA);
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
  console.log('OK  ' + output);
}
async function main() {
  // The exported proof runs outside the checkout. If no private runtime
  // was selected, prepare an isolated one using only already cached files.
  if (process.env.HUMANTEST_HOME || flags.engine) return run();
  const runtime = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ht-library-cache-'));
  process.env.HUMANTEST_HOME = runtime;
  try {
    await execute(runtime, engine, ['setup', '--offline', '--json'], 0);
    await run();
  } finally {
    delete process.env.HUMANTEST_HOME;
    fs.rmSync(runtime, { recursive: true, force: true, maxRetries: 4 });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
