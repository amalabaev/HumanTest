import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit, preview, buildReport } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
import { discoverTestDatabase } from '../../src/discovery/database';
import { databaseFor } from '../../src/cli/target';
import { parse } from '../../src/cli/args';
import { html, json, local, basicForm, submitJS } from '../helpers/local';
import { renderText, renderHtml } from '../../src/report';
import {
  makeCheckpoint,
  type CheckpointProbe,
  type LookupMarker,
  decodeCheckpoint,
} from '../../src/core/checkpoint';
import { recheck } from '../../src/runner/recheck';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
const settings = { gestures: ['click'] as ['click'], repetitions: 1, observationMs: 960, settleMs: 195 };

type Mode =
  | 'replacement'
  | 'other-row'
  | 'error-committed'
  | 'exact'
  | 'wrong'
  | 'multiple'
  | 'none'
  | 'api-wrong'
  | 'api-exact'
  | 'api-only'
  | 'ambiguous'
  | 'unrelated';
async function fixture(t: TestContext, mode: Mode) {
  const root = await mkdtemp(join(tmpdir(), 'ht-scope-'));
  const name = 'store.test.sqlite3';
  const db = new DatabaseSync(join(root, name));
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  db.exec(
    'CREATE TABLE inventory_catalog (id INTEGER PRIMARY KEY, title TEXT, city TEXT, password TEXT);' +
      'CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT, city TEXT);' +
      "INSERT INTO inventory_catalog(title,city,password) VALUES ('FirstUnrelatedName','FirstUnrelatedCity','DoNotPrintThis');",
  );
  const list: Record<string, string>[] = [];
  let writes = 0;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (url.pathname === '/items' && req.method === 'POST') {
      const { title, city } = JSON.parse(body);
      writes++;
      if (mode === 'replacement')
        db.prepare('UPDATE inventory_catalog SET title=?,city=? WHERE id=1').run(title, city);
      if (!['none', 'api-only', 'unrelated', 'replacement'].includes(mode)) {
        const put = db.prepare('INSERT INTO inventory_catalog(title,city,password) VALUES(?,?,?)');
        put.run(title, mode === 'wrong' ? 'Toulouse' : city, 'NeverLogSecrets');
        if (mode === 'multiple') put.run(title, city, 'NeverLogSecrets');
        if (mode === 'other-row') put.run('A background record', 'Another City', 'NeverLogSecrets');
        if (mode === 'ambiguous') db.prepare('INSERT INTO notes(title,city) VALUES(?,?)').run(title, city);
      }
      if (mode === 'unrelated')
        db.prepare('INSERT INTO notes(title,city) VALUES(?,?)').run('OtherEntity', city);
      list.push({ title, city: mode === 'api-wrong' ? 'Oslo' : city });
      res.writeHead(mode === 'error-committed' ? 500 : 204);
      res.end();
      return;
    }
    if (url.pathname === '/items' && mode.startsWith('api-')) return json(res, list);
  });
  t.after(() => app.close());
  return { root, app, name, db, list, writes: () => writes };
}

test('test DB access requires explicit project scope, and no access is inferred from URL or test path', async (t) => {
  const { app, root } = await fixture(t, 'exact');
  const opts = parse(['check', app.origin, '--test-data']);
  assert.equal(opts.v.sqlite, undefined);
  for (const value of [app.origin, join(root, 'form.spec.ts')])
    await assert.rejects(databaseFor(value, {}), { code: 'sqlite-project' });
  assert.ok((await databaseFor(root, {})).current());
  const target = optionsFor(app.origin, settings);
  const result = await audit(browser, target);
  assert.equal(result.status, 'partial');
  assert.equal(result.results[0].trials[0].database, undefined);
});

test('later SQLite verification needs fresh authorization, no resubmission and the same table identity', async (t) => {
  const { app, db, root, writes, list, name } = await fixture(t, 'exact');
  const probes: CheckpointProbe[] = [];
  const options = optionsFor(app.origin, {
    ...settings,
    database: discoverTestDatabase(root),
    capture: (p) => probes.push(p),
  });
  const run = await audit(browser, options);
  assert.equal(run.status, 'pass');
  assert.equal(probes.length, 1);
  const data = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
  assert.equal(probes[0].level, 'sqlite');
  assert.equal(probes[0].origin, 'database');
  const encoded = JSON.stringify(data);
  for (const hidden of [root, name, 'inventory_catalog', list[0].title, app.origin]) {
    assert.ok(!encoded.includes(hidden));
  }
  assert.throws(() => decodeCheckpoint(encoded.replace('"path":""', '"path":"/items"')), {
    code: 'bad-checkpoint',
  });
  await assert.rejects(recheck(browser, optionsFor(app.origin, settings), data, 'fr'), {
    code: 'sqlite-recheck',
  });
  const later = async () => {
    const result = await recheck(browser, options, data, 'fr');
    assert.equal(result.reads, 2);
    assert.equal(writes(), 1);
    assert.ok(!JSON.stringify(result).includes(probes[0].nonce));
    return result.results[0].outcome;
  };
  assert.equal(await later(), 'found');
  db.exec("UPDATE inventory_catalog SET city='Brest' WHERE id=2");
  assert.equal(await later(), 'changed');
  db.exec('INSERT INTO inventory_catalog(title,city) SELECT title,city FROM inventory_catalog WHERE id=2');
  assert.equal(await later(), 'multiple');
  db.exec('DELETE FROM inventory_catalog WHERE id>1');
  assert.equal(await later(), 'missing');
  db.exec('ALTER TABLE inventory_catalog RENAME TO inventory_migrated');
  assert.equal(await later(), 'unknown');
});

for (const [mode, expected] of [
  ['exact', 'found'],
  ['wrong', 'changed'],
  ['multiple', 'multiple'],
  ['none', 'not-located'],
  ['ambiguous', 'scope-ambiguous'],
  ['api-only', 'not-located'],
  ['api-exact', 'found'],
  ['error-committed', 'found'],
] as const) {
  test('first SQLite lookup of an existing, transmitted web marker · ' + mode, async (t) => {
    const { root, app, writes, db, list } = await fixture(t, mode);
    const markers: LookupMarker[] = [];
    const probes: CheckpointProbe[] = [];
    const options = optionsFor(app.origin, {
      ...settings,
      retain: (m) => markers.push(m),
      capture: (p) => probes.push(p),
    });
    const run = await audit(browser, options);
    assert.equal(writes(), 1);
    assert.equal(markers.length, 1, JSON.stringify(run));
    assert.equal(markers[0].prior, run.results[0].trials[0].outcome);
    const cp = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes, markers);
    const serialized = JSON.stringify(cp);
    const prior = db.prepare('SELECT count(*) n FROM inventory_catalog').get()?.n;
    const before = app.requests.filter((r) => r.method === 'POST').length;
    const database = discoverTestDatabase(root);
    if (!probes.length) await assert.rejects(recheck(browser, options, cp, 'fr'), { code: 'lookup-only' });
    if (mode === 'api-exact' || mode === 'api-only') {
      assert.equal(probes.length, 1);
      const web = await recheck(browser, options, cp, 'en');
      assert.equal(web.lookup, undefined);
      assert.equal(web.results[0].outcome, 'found');
      assert.equal(web.results[0].prior, undefined);
    }
    const result = await recheck(browser, { ...options, database }, cp, 'fr');
    const entry = result.results[0];
    assert.equal(result.lookup, true);
    assert.equal(result.reads, 2);
    assert.equal(entry.level, 'sqlite');
    assert.equal(entry.prior, markers[0].prior);
    assert.equal(entry.sameIdentity, undefined);
    assert.equal(entry.initial, undefined);
    assert.equal(entry.reason ?? entry.outcome, expected, JSON.stringify(result));
    if (expected === 'not-located' || expected === 'scope-ambiguous') {
      assert.equal(entry.outcome, 'unknown');
      assert.equal(result.status, 'partial');
    } else {
      assert.equal(result.status, expected === 'found' ? 'pass' : 'issues');
    }
    assert.equal(writes(), 1);
    assert.equal(app.requests.filter((r) => r.method === 'POST').length, before);
    assert.equal(db.prepare('SELECT count(*) n FROM inventory_catalog').get()?.n, prior);
    assert.equal(JSON.stringify(cp), serialized);
    for (const hidden of [list[0].title, root, app.origin, 'inventory_catalog', 'DoNotPrintThis']) {
      assert.ok(!serialized.includes(hidden));
      assert.ok(!JSON.stringify(result).includes(hidden));
    }
    assert.ok(!JSON.stringify(result).includes(markers[0].nonce));
    for (const bad of [
      null,
      3,
      {},
      [null],
      [...markers, ...markers],
      [{ ...markers[0], nonce: 'z'.repeat(12) }],
      [{ ...markers[0], prior: 'other' }],
      [{ ...markers[0], gesture: 'del' }],
      ...(probes.length
        ? [[{ ...markers[0], intent: 'a'.repeat(64) }], [{ ...markers[0], nonce: 'a'.repeat(12) }]]
        : []),
    ]) {
      assert.throws(() => decodeCheckpoint(JSON.stringify({ ...cp, markers: bad })), {
        code: 'bad-checkpoint',
      });
    }
  });
}

for (const mode of ['wrong', 'multiple', 'api-only', 'none', 'ambiguous'] as const) {
  test('only revisit defects attributable to the explicitly scoped SQLite table · ' + mode, async (t) => {
    const { root, app, writes, db, list } = await fixture(t, mode);
    const probes: CheckpointProbe[] = [];
    const options = optionsFor(app.origin, {
      ...settings,
      database: discoverTestDatabase(root),
      capture: (p) => probes.push(p),
    });
    const run = await audit(browser, options);
    const info = JSON.stringify(run);
    if (mode !== 'wrong' && mode !== 'multiple') {
      assert.equal(probes.length, 0, info);
      assert.notEqual(run.status, 'pass', info);
      return;
    }
    assert.equal(probes.length, 1, info);
    const data = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
    const result = await recheck(browser, options, data, 'fr');
    assert.equal(result.status, 'issues');
    assert.equal(result.results[0].initial, mode === 'wrong' ? 'wrong-value' : 'duplicate');
    assert.equal(result.results[0].outcome, mode === 'wrong' ? 'changed' : 'multiple');
    assert.equal(result.results[0].initialCount, mode === 'wrong' ? 1 : 2);
    assert.equal(result.results[0].level, 'sqlite');
    if (mode === 'wrong') db.prepare('UPDATE inventory_catalog SET city=? WHERE id=2').run(list[0].city);
    else db.exec('DELETE FROM inventory_catalog WHERE id=3');
    const fixed = await recheck(browser, options, data, 'fr');
    assert.equal(fixed.status, 'pass');
    assert.equal(fixed.results[0].initial, result.results[0].initial);
    assert.equal(fixed.results[0].outcome, 'found');
    assert.equal(writes(), 1);
    assert.ok(!JSON.stringify([result, fixed]).includes(probes[0].nonce));
  });
}

for (const mode of ['replacement', 'other-row', 'error-committed'] as const) {
  test('SQLite distinguishes a new row from a visible record · ' + mode, async (t) => {
    const { root, app, writes } = await fixture(t, mode);
    const opts = optionsFor(app.origin, { ...settings, repetitions: 2, database: discoverTestDatabase(root) });
    const started = Date.now();
    const run = await audit(browser, opts);
    const trial = run.results[0].trials[0];
    const desc = JSON.stringify(run);
    assert.equal(writes(), 2, desc);
    assert.equal(trial.evidence.level, 'sqlite', desc);
    assert.equal(trial.evidence.count, 1);
    assert.equal(
      trial.database?.growth,
      mode === 'replacement' ? 'none' : mode === 'other-row' ? 'more' : 'one',
      desc,
    );
    assert.equal(trial.outcome, mode === 'error-committed' ? 'inconclusive' : 'observed', desc);
    assert.equal(run.followUp?.attempts, 2, desc);
    assert.equal(run.followUp?.status, mode === 'replacement' ? 'issues' : 'pass', desc);
    assert.equal(run.status, mode === 'replacement' ? 'issues' : 'partial', desc);
    const report = buildReport(browser, [run], opts, 'fr', started);
    const html = renderHtml(report);
    if (mode === 'error-committed') {
      assert.equal(trial.retryRisk, true, desc);
      assert.match(html, /HTTP 500/);
      assert.match(renderText(report), /doublon/);
    } else {
      assert.equal(trial.retryRisk, undefined);
      assert.ok(trial.reasons.includes(mode === 'replacement' ? 'sqlite-no-growth' : 'sqlite-extra-rows'));
      assert.ok(html.includes(mode === 'replacement' ? 'n’a pas augmenté' : 'a gagné plusieurs lignes'));
    }
  });
}

for (const mode of [
  'exact',
  'wrong',
  'multiple',
  'none',
  'api-wrong',
  'api-exact',
  'api-only',
  'ambiguous',
  'unrelated',
] as const) {
  test('opt-in SQLite with no column mapping · ' + mode, async (t) => {
    const { root, app, name, db, list, writes } = await fixture(t, mode);
    const database = discoverTestDatabase(root);
    const options = optionsFor(app.origin, { ...settings, database });
    const plan = await preview(browser, options);
    assert.equal(plan.available, true, JSON.stringify(plan));
    assert.equal(plan.database, true);
    assert.equal(writes(), 0);
    const started = Date.now();
    const run = await audit(browser, options);
    const trial = run.results[0].trials[0];
    const desc = JSON.stringify(trial);
    assert.equal(writes(), 1, desc);
    // Once two tables match, further reads cannot disambiguate this trial.
    if (mode === 'ambiguous') assert.equal(trial.database?.reads, 3, desc);
    else assert.ok((trial.database?.reads ?? 0) >= 4, desc);
    if (['exact', 'wrong', 'multiple', 'api-exact', 'api-wrong'].includes(mode)) {
      assert.equal(trial.database?.growth, mode === 'multiple' ? 'more' : 'one', desc);
      assert.equal(trial.evidence.level, 'sqlite', desc);
      assert.equal(trial.evidence.count, mode === 'multiple' ? 2 : 1, desc);
      assert.ok(trial.evidence.stableReads >= 2, desc);
      assert.equal(
        trial.outcome,
        mode === 'wrong'
          ? 'wrong-value'
          : mode === 'multiple'
            ? 'duplicate'
            : mode === 'api-wrong'
              ? 'inconclusive'
              : 'confirmed',
        desc,
      );
      if (mode === 'api-wrong') {
        assert.deepEqual(trial.reasons, ['disagreement']);
        assert.equal(trial.database?.surface?.fields[1].state, 'different');
        assert.equal(trial.evidence.fields[1].state, 'equal');
      }
    } else {
      assert.equal(run.status, 'partial', desc);
      assert.ok(trial.reasons.includes(mode === 'ambiguous' ? 'sqlite-ambiguous' : 'sqlite-absent'), desc);
      if (mode === 'api-only') assert.equal(trial.outcome, 'observed');
    }
    assert.equal(
      db.prepare("SELECT COUNT(*) AS n FROM inventory_catalog WHERE title='FirstUnrelatedName'").get()?.n,
      1,
    );
    const report = buildReport(browser, [run], options, 'fr', started);
    const output = JSON.stringify(report) + renderHtml(report) + renderText(report);
    for (const thing of [
      name,
      root,
      'inventory_catalog',
      'FirstUnrelatedCity',
      'DoNotPrintThis',
      'NeverLogSecrets',
      list[0].title,
      app.origin,
    ])
      assert.equal(output.includes(thing), false);
  });
}
