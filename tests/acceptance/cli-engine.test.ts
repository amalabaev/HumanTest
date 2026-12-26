import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile, readFile, cp, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { html, json, local, basicForm, submitJS } from '../helpers/local';
import { PW } from '../../src/cli/runtime';
import { startDemo } from '../../demo/apps';

const root = resolve(__dirname, '../..');
const engine = join(root, 'skills', 'humantest', 'scripts', 'humantest.cjs');
const playwright = join(root, 'node_modules', '@playwright', 'test', 'cli.js');
async function workspace() {
  const cache = join(root, 'artifacts');
  await mkdir(cache, { recursive: true });
  return mkdtemp(join(cache, 'ht cli '));
}
async function isolatedRuntime(cwd: string) {
  const env = { HUMANTEST_HOME: join(cwd, 'runtime') };
  const pinned = join(env.HUMANTEST_HOME, 'playwright-' + PW, 'node_modules', 'playwright-core');
  await cp(join(root, 'node_modules', 'playwright-core'), pinned, { recursive: true });
  return env;
}
function command(cwd: string, args: string[], extra: Record<string, string> = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((ok, fail) => {
    const env = { ...process.env, ...extra };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (b) => {
      stdout += String(b);
    });
    child.stderr.on('data', (b) => {
      stderr += String(b);
    });
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error('CLI timed out'));
    }, 70_000);
    child.on('error', fail);
    child.on('close', (code) => {
      clearTimeout(timer);
      ok({ code, stdout, stderr });
    });
  });
}
test('the distributable CLI rejects writes by default and never echoes private inputs', async (t) => {
  const cwd = await workspace();
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const app = await local((_req, res) => html(res, '<p>ok</p>'));
  t.after(app.close);
  const token = 'private-value-for-test';
  for (const args of [
    ['check', app.origin],
    ['plan', app.origin + '/?access_token=' + token],
    ['check', app.origin + '/?login=' + token, '--test-data'],
    ['check', app.origin, '--test-data', '--out', 'a', '--no-save'],
    ['recheck', app.origin, '--from', 'nonexistent'],
    ['variant', 'private.spec.ts'],
  ]) {
    const result = await command(cwd, [engine, ...args, '--json', '--lang', 'fr']);
    assert.equal(result.code, 3, result.stdout);
    assert.equal(JSON.parse(result.stdout).ok, false);
    assert.ok(!(result.stderr + result.stdout).includes(token));
  }
  assert.equal(app.requests.length, 0);
  assert.deepEqual(await readdir(cwd), []);
});

test('zero-config CLI, safe later readback, standalone and Playwright proofs fail red then pass green', async (t) => {
  const cwd = await workspace();
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 5 }));
  const rows: Array<{ id: number; title: string; city: string }> = [];
  let faulty = true;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/library/new') {
      const form = basicForm(
        'let keyboard=false;document.addEventListener("keydown",e=>{if(e.key==="Enter"&&e.target.matches("input"))keyboard=true});' +
          'fetch("/library/books").then(r=>r.json());' +
          submitJS(
            'await fetch("/library/books",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...row,keyboard})});',
          ),
      );
      html(res, form);
    } else if (url.pathname === '/library/books' && req.method === 'POST') {
      const { keyboard, title, city } = JSON.parse(body);
      const created = { id: rows.length + 1, title, city };
      rows.push(created);
      if (faulty && keyboard) rows.push({ ...created, id: rows.length + 1 });
      json(res, { id: created.id }, 201);
    } else if (url.pathname === '/library/books') json(res, { books: rows });
  });
  t.after(app.close);
  const dir = join(cwd, 'app'),
    proof = join(cwd, 'evidence');
  await mkdir(dir);
  // Simulate the exact installed runtime without npm downloads in the test suite.
  const env = await isolatedRuntime(cwd);
  const url = app.origin + '/library/new';
  await writeFile(join(dir, 'playwright.config.ts'), 'export default {use:{baseURL:"' + app.origin + '"}};');
  await writeFile(
    join(dir, 'book.spec.ts'),
    "import {test,expect} from '@playwright/test';test('new',async ({page})=>{" +
      "await page.goto('/library/new');await page.getByLabel('Title').fill('Library');" +
      "await page.getByRole('button',{name:'Create item'}).click();await expect(page.locator('body')).toBeVisible()});",
  );
  const invoke = (...args: string[]) => command(dir, [engine, ...args, '--json'], env);
  const doctor = await invoke('doctor');
  assert.equal(doctor.code, 0, doctor.stdout);
  assert.equal(JSON.parse(doctor.stdout).runtime, 'cache');
  const plan = await invoke('plan', '.');
  assert.equal(plan.code, 0, plan.stdout);
  assert.equal(rows.length, 0);
  const check = await invoke(
    'check',
    '.',
    '--lang',
    'fr',
    '--test-data',
    '--gestures',
    'enter-field',
    '--repeats',
    '1',
    '--wait-ms',
    '1200',
    '--settle-ms',
    '200',
    '--quick',
    '--out',
    proof,
    '--checkpoint',
    '--proof',
  );
  assert.equal(check.code, 1, check.stdout);
  const report = JSON.parse(check.stdout);
  assert.deepEqual(
    report.runs[0].results.map((g: { outcome: string }) => g.outcome),
    ['confirmed', 'duplicate'],
  );
  assert.equal(rows.length, 3);
  const saved = JSON.parse(await readFile(join(proof, 'checkpoint.private.json'), 'utf8'));
  assert.equal(saved.probes.length, 2);
  assert.equal(saved.probes[1].initial, 'duplicate');
  assert.equal(saved.probes[1].initialCount, 2);
  assert.deepEqual(saved.probes[1].identities, []);
  assert.equal(saved.markers.length, 2);
  const privateValues = [
    rows[0].title,
    rows[1].title,
    saved.probes[0].nonce,
    saved.probes[1].nonce,
    url,
    app.origin,
    '/library/books',
  ];
  assert.match(await readFile(join(proof, '.gitignore'), 'utf8'), /checkpoint\.private\.json/);
  for (const file of ['report.json', 'report.html', 'regression.cjs', 'regression.spec.cjs', 'REPLAY.md']) {
    const text = await readFile(join(proof, file), 'utf8');
    for (const value of privateValues) assert.ok(!text.includes(value), 'redaction in ' + file);
  }
  const readback = await invoke(
    'recheck',
    url,
    '--from',
    proof,
    '--out',
    join(cwd, 'later'),
    '--settle-ms',
    '200',
  );
  assert.equal(readback.code, 1, readback.stdout);
  assert.equal(JSON.parse(readback.stdout).results[0].outcome, 'found');
  assert.equal(JSON.parse(readback.stdout).results[1].initial, 'duplicate');
  assert.equal(JSON.parse(readback.stdout).results[1].outcome, 'multiple');
  assert.equal(rows.length, 3);
  const blocked = await invoke('check', url, '--test-data', '--out', proof);
  assert.equal(blocked.code, 3);
  assert.equal(rows.length, 3);
  const needsFlag = await command(proof, ['regression.cjs', url], env);
  assert.equal(needsFlag.code, 3);
  for (const expected of [1, 0]) {
    faulty = expected === 1;
    const replay = await command(proof, ['regression.cjs', url, '--test-data'], env);
    assert.equal(replay.code, expected, replay.stdout + '\n' + replay.stderr);
    const runner = await command(
      proof,
      [playwright, 'test', 'regression.spec.cjs', '--workers=1', '--retries=0', '--reporter=line'],
      { ...env, HUMANTEST_URL: url, HUMANTEST_TEST_DATA: '1' },
    );
    assert.equal(runner.code, expected, runner.stdout + runner.stderr);
    if (expected) assert.match(runner.stdout + runner.stderr, /duplicate/);
    else assert.match(runner.stdout + runner.stderr, /1 passed/);
  }
  assert.equal(rows.length, 13);
});

test('both exported proofs rediscover a project-only GET that conflicts with SQLite', async (t) => {
  const cwd = await workspace();
  const dir = join(cwd, 'app');
  const proof = join(cwd, 'evidence');
  await mkdir(dir);
  const db = new DatabaseSync(join(dir, 'items.test.sqlite3'));
  db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY,title TEXT,city TEXT)');
  let wrong = true,
    reads = 0;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/api/items/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)});',
          ),
          '/api/items/create',
        ),
      );
    if (url.pathname === '/api/items/create' && req.method === 'POST') {
      const { title, city } = JSON.parse(body);
      db.prepare('INSERT INTO items(title,city) VALUES (?,?)').run(title, city);
      res.writeHead(204);
      res.end();
    }
    if (url.pathname === '/api/items/all' && req.method === 'GET') {
      reads++;
      const records = db.prepare('SELECT * FROM items ORDER BY id').all();
      json(res, wrong ? records.map((row) => ({ ...row, city: 'Contradiction' })) : records);
    }
  });
  t.after(async () => {
    try {
      await app.close();
    } finally {
      db.close();
      await rm(cwd, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  await writeFile(
    join(dir, 'openapi.json'),
    JSON.stringify({
      openapi: '3.1.0',
      info: { title: 'Items', version: '1.0.0' },
      paths: {
        '/api/items/all': {
          get: {
            responses: {
              '200': { description: 'Items', content: { 'application/json': { schema: { type: 'array' } } } },
            },
          },
        },
      },
    }),
  );
  const env = { ...(await isolatedRuntime(cwd)), HUMANTEST_SQLITE_PROJECT: dir };
  const check = await command(
    dir,
    [
      engine,
      'check',
      app.origin,
      '--project',
      '.',
      '--sqlite',
      '--test-data',
      '--gestures',
      'click',
      '--repeats',
      '1',
      '--wait-ms',
      '1600',
      '--settle-ms',
      '200',
      '--quick',
      '--json',
      '--proof',
      '--out',
      proof,
    ],
    env,
  );
  assert.equal(check.code, 2, check.stdout + check.stderr);
  const trial = JSON.parse(check.stdout).runs[0].results[0].trials[0];
  assert.equal(trial.evidence.level, 'sqlite');
  assert.equal(trial.database.surface.origin, 'project');
  assert.ok(trial.reasons.includes('disagreement'));
  assert.ok(reads >= 2);
  for (const expected of [1, 0]) {
    wrong = expected === 1;
    reads = 0;
    const replay = await command(proof, ['regression.cjs', app.origin, '--test-data'], env);
    assert.equal(replay.code, expected, replay.stdout + replay.stderr);
    assert.ok(reads >= 2, 'standalone proof read the project collection');
    reads = 0;
    const run = await command(
      proof,
      [playwright, 'test', 'regression.spec.cjs', '--workers=1', '--retries=0', '--reporter=line'],
      { ...env, HUMANTEST_URL: app.origin, HUMANTEST_TEST_DATA: '1' },
    );
    assert.equal(run.code, expected, run.stdout + run.stderr);
    assert.ok(reads >= 2, 'Playwright proof read the project collection');
    if (expected) assert.match(run.stdout + run.stderr, /disagreement/);
  }
  assert.equal(db.prepare('SELECT count(*) AS total FROM items').get()?.total, 5);
});

test('a real no-list app can be verified through a test database with an agent summary and a strict portable replay', async (t) => {
  const cwd = await workspace();
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4 }));
  const app = await startDemo('sqlite');
  t.after(() => app.close());
  assert.ok(app.testProject);
  const yes = [
    '--test-data',
    '--gestures',
    'click,enter-field',
    '--wait-ms',
    '960',
    '--settle-ms',
    '200',
    '--repeats',
    '1',
  ];
  const db = ['--project', app.testProject, '--sqlite'];
  const absent = await command(cwd, [engine, 'check', app.url, ...yes, '--sqlite', '--summary']);
  assert.equal(absent.code, 3);
  assert.equal(JSON.parse(absent.stdout).error, 'sqlite-project');
  const proof = join(cwd, 'proof');
  const evidence = await command(cwd, [
    engine,
    'check',
    app.url,
    ...yes,
    ...db,
    '--summary',
    '--checkpoint',
    '--proof',
    '--out',
    proof,
  ]);
  assert.equal(evidence.code, 1, evidence.stdout);
  const summary = JSON.parse(evidence.stdout);
  assert.equal(summary.schema, 'humantest/summary-v1');
  assert.equal(summary.checkpoints, 2);
  assert.equal(summary.lookupMarkers, undefined);
  assert.equal(summary.freshSession.found, 1);
  assert.equal(summary.freshSession.visible, 2);
  assert.equal(summary.freshSession.exceptions[0].initial, 'wrong-value');
  assert.equal(summary.attempts, 2);
  assert.equal(summary.gestures[0].source, 'sqlite');
  assert.equal(summary.gestures[1].outcome, 'wrong-value');
  assert.equal(summary.gestures[1].sent.equal, 3);
  assert.deepEqual(summary.gestures[1].read.different, ['city']);
  assert.ok(!evidence.stdout.includes(app.testProject) && !evidence.stdout.includes(app.url));
  const full = await readFile(join(proof, 'report.json'), 'utf8');
  assert.ok(evidence.stdout.length < full.length * 0.5);
  const help = await readFile(join(proof, 'REPLAY.md'), 'utf8');
  assert.ok(help.includes('HUMANTEST_SQLITE_PROJECT') && !help.includes(app.testProject));
  const noScope = await command(proof, ['regression.cjs', app.url, '--test-data'], {
    HUMANTEST_SQLITE_PROJECT: '',
  });
  assert.equal(noScope.code, 3);
  const strict = await command(proof, ['regression.cjs', app.url, '--test-data'], {
    ...(await isolatedRuntime(cwd)),
    HUMANTEST_SQLITE_PROJECT: app.testProject,
  });
  assert.equal(strict.code, 1, strict.stdout + strict.stderr);
  const checked = await command(cwd, [
    engine,
    'recheck',
    app.url,
    '--from',
    proof,
    ...db,
    '--settle-ms',
    '200',
    '--no-save',
    '--json',
  ]);
  assert.equal(checked.code, 1, checked.stdout);
  assert.equal(JSON.parse(checked.stdout).results[0].outcome, 'found');
  assert.equal(JSON.parse(checked.stdout).results[1].outcome, 'changed');
  assert.equal(JSON.parse(checked.stdout).results[1].initial, 'wrong-value');
});

test('an agent can resolve the same two HTTP-only probes in SQLite later without a second submission', async (t) => {
  const cwd = await workspace();
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4 }));
  const app = await startDemo('sqlite');
  t.after(() => app.close());
  assert.ok(app.testProject);
  const first = await command(cwd, [
    engine,
    'check',
    app.url,
    '--test-data',
    '--summary',
    '--checkpoint',
    '--out',
    'before',
    '--gestures',
    'click,enter-field',
    '--repeats',
    '1',
    '--wait-ms',
    '940',
    '--settle-ms',
    '185',
  ]);
  assert.equal(first.code, 2, first.stdout);
  const summary = JSON.parse(first.stdout);
  assert.equal(summary.checkpoints, 0);
  assert.equal(summary.lookupMarkers, 2);
  const cp = JSON.parse(await readFile(join(cwd, 'before', 'checkpoint.private.json'), 'utf8'));
  assert.equal(cp.probes.length, 0);
  assert.equal(cp.markers.length, 2);
  const check = [engine, 'recheck', app.url, '--from', 'before', '--settle-ms', '200', '--json'];
  const noWeb = await command(cwd, check);
  assert.equal(noWeb.code, 3, noWeb.stdout);
  assert.equal(JSON.parse(noWeb.stdout).error, 'lookup-only');
  const missingProject = await command(cwd, [...check, '--sqlite']);
  assert.equal(missingProject.code, 3);
  assert.equal(JSON.parse(missingProject.stdout).error, 'sqlite-project');
  const after = await command(cwd, [
    ...check,
    '--sqlite',
    '--project',
    app.testProject,
    '--out',
    'after',
    '--lang',
    'fr',
  ]);
  assert.equal(after.code, 1, after.stdout);
  const report = JSON.parse(after.stdout);
  assert.equal(report.lookup, true);
  assert.equal(report.attempts, 2);
  assert.equal(report.reads, 4);
  assert.deepEqual(
    report.results.map((r: { outcome: string }) => r.outcome),
    ['found', 'changed'],
  );
  assert.ok(report.results.every((r: { level: string; prior?: string }) => r.level === 'sqlite' && r.prior));
  const exported = await readFile(join(cwd, 'after', 'recheck.html'), 'utf8');
  const compact = await command(cwd, [
    engine,
    'recheck',
    app.url,
    '--from',
    'before',
    '--sqlite',
    '--project',
    app.testProject,
    '--no-save',
    '--summary',
    '--settle-ms',
    '200',
  ]);
  assert.equal(compact.code, 1);
  const later = JSON.parse(compact.stdout);
  assert.equal(later.schema, 'humantest/recheck-summary-v1');
  assert.equal(later.lookup, true);
  assert.equal(later.visible, 2);
  assert.equal(later.found, 1);
  assert.equal(later.unavailable, 0);
  assert.equal(later.groups.length, 2);
  assert.equal(later.groups[1].prior, report.results[1].prior);
  assert.deepEqual(later.groups[1].read.different, ['city']);
  assert.ok(compact.stdout.length < after.stdout.length * 0.7);
  const sent = await readFile(join(cwd, 'before', 'report.json'), 'utf8');
  for (const hidden of [app.testProject, app.url, ...cp.markers.map((m: { nonce: string }) => m.nonce)]) {
    assert.ok(!(first.stdout + after.stdout + compact.stdout + exported + sent).includes(hidden));
  }
});

test('a regression cannot silently accept a record that a subsequent creation replaces', async (t) => {
  const cwd = await workspace();
  t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 4 }));
  const app = await startDemo('ecrasement');
  t.after(() => app.close());
  const folder = join(cwd, 'fresh');
  const output = await command(cwd, [
    engine,
    'check',
    app.url,
    '--test-data',
    '--gestures',
    'click',
    '--repeats',
    '2',
    '--wait-ms',
    '1000',
    '--settle-ms',
    '200',
    '--proof',
    '--summary',
    '--out',
    folder,
  ]);
  assert.equal(output.code, 1, output.stdout);
  const summary = JSON.parse(output.stdout);
  assert.equal(summary.gestures[0].outcome, 'confirmed');
  assert.equal(summary.freshSession.status, 'issues');
  assert.equal(summary.freshSession.found, 1);
  assert.equal(summary.freshSession.exceptions[0].outcome, 'missing');
  const result = await command(folder, ['regression.cjs', app.url, '--test-data'], await isolatedRuntime(cwd));
  assert.equal(result.code, 1, result.stdout + result.stderr);
});
