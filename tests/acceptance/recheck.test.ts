import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { audit } from '../../src/runner/run';
import { recheck } from '../../src/runner/recheck';
import { optionsFor } from '../../src/core/rules';
import { makeCheckpoint, decodeCheckpoint, type CheckpointProbe } from '../../src/core/checkpoint';
import { startShelf } from '../../demo/restart';
import { local, json, html, basicForm, submitJS } from '../helpers/local';
import { startDemo } from '../../demo/apps';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
const config = {
  gestures: ['click'] as ['click'],
  repetitions: 1,
  actionMs: 2600,
  observationMs: 960,
  settleMs: 210,
};
for (const storage of ['disk', 'temporary'] as const) {
  test(
    'reopen ' + storage + ' SQLite in an independent read-only process, with no new submission',
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'ht-shelf-'));
      t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
      const app = await startShelf(dir, storage, 'create');
      const probes: CheckpointProbe[] = [];
      try {
        const run = await audit(
          browser,
          optionsFor(app.url, { ...config, repetitions: 2, capture: (p) => probes.push(p) }),
        );
        assert.equal(run.status, 'pass', JSON.stringify(run));
        assert.equal(probes.length, 2);
        for (const p of probes) assert.ok(!JSON.stringify(run).includes(p.nonce));
      } finally {
        const stats = await app.close();
        assert.equal(stats.writes, 2);
        assert.equal(stats.visible, 3);
        assert.equal(stats.disk, storage === 'temporary' ? 1 : 3);
      }
      const receipt = makeCheckpoint(app.url, new Date().toISOString(), 2, probes);
      const portable = JSON.stringify(receipt);
      assert.ok(!portable.includes(app.url));
      const reopened = await startShelf(dir, storage, 'read');
      try {
        assert.notEqual(app.pid, reopened.pid);
        const report = await recheck(
          browser,
          optionsFor(reopened.url, config),
          decodeCheckpoint(portable),
          'fr',
        );
        assert.equal(report.reads, 2, 'two reads for the entire group, not per gesture');
        assert.equal(report.results.length, 2);
        for (const result of report.results) {
          assert.equal(result.outcome, storage === 'disk' ? 'found' : 'missing', JSON.stringify(report));
          if (storage === 'disk') assert.equal(result.sameIdentity, true);
          assert.ok(result.stableReads >= 2);
        }
        assert.equal(report.status, storage === 'disk' ? 'pass' : 'issues');
        for (const p of probes) assert.ok(!JSON.stringify(report).includes(p.nonce));
      } finally {
        const stats = await reopened.close();
        assert.equal(stats.postAttempts, 0);
        assert.equal(stats.writes, 0);
      }
    },
  );
}

test('later changes, copied records and collisions are classified independently from the initial result', async (t) => {
  let mode = 'ok';
  let created: { id: number; title: string; city: string } | undefined;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      html(
        res,
        basicForm(
          'fetch("/items");' +
            submitJS(
              'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)});',
            ),
        ),
      );
    else if (req.method === 'POST') {
      created = { id: 1, ...JSON.parse(body) };
      json(res, created, 201);
    } else if (url.pathname === '/items') {
      const list = !created
        ? []
        : mode === 'copy'
          ? [created, { ...created, id: 2 }]
          : mode === 'other'
            ? [{ ...created, id: 4 }]
            : mode === 'changed'
              ? [{ ...created, city: 'Ville différente' }]
              : [created];
      json(res, mode === 'limited' ? { data: list, partial: true } : list);
    }
  });
  t.after(app.close);
  const probes: CheckpointProbe[] = [];
  const opts = optionsFor(app.origin, { ...config, capture: (p) => probes.push(p) });
  const run = await audit(browser, opts);
  assert.equal(run.status, 'pass');
  const cp = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
  for (const [change, expected] of [
    ['ok', 'found'],
    ['copy', 'multiple'],
    ['other', 'other-identity'],
    ['changed', 'changed'],
    ['limited', 'unknown'],
  ]) {
    mode = change;
    const result = await recheck(browser, opts, cp, 'en');
    assert.equal(result.results[0].outcome, expected, JSON.stringify(result));
  }
  assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
  const bad = { ...cp, probes: [{ ...cp.probes[0], nonce: '00' }] };
  assert.throws(() => decodeCheckpoint(JSON.stringify(bad)), /bad-checkpoint/);
  for (const path of [
    '/items?token=secret',
    'https://localhost/',
    '//127.0.0.1:2111/x',
    '/delete',
    '/path/../other',
    '/x?redirect=test',
  ])
    assert.throws(
      () => decodeCheckpoint(JSON.stringify({ ...cp, probes: [{ ...cp.probes[0], path }] })),
      /bad-checkpoint/,
    );
  await assert.rejects(
    recheck(browser, optionsFor(app.origin + '/other', config), cp, 'fr'),
    /checkpoint-target/,
  );
});

test('server HTML redirect can be revisited and a local-only draft never becomes a server checkpoint', async (t) => {
  for (const id of ['classique', 'brouillons'] as const) {
    const app = await startDemo(id);
    t.after(app.close);
    const probes: CheckpointProbe[] = [];
    const opts = optionsFor(app.url, { ...config, capture: (p) => probes.push(p) });
    const initial = await audit(browser, opts);
    assert.equal(initial.status, 'pass', JSON.stringify(initial));
    const cp = makeCheckpoint(app.url, new Date().toISOString(), 1, probes);
    if (id === 'classique') {
      assert.equal(probes.length, 1);
      const later = await recheck(browser, opts, cp, 'fr');
      assert.equal(later.status, 'pass', JSON.stringify(later));
      assert.equal(later.results[0].level, 'html');
    } else {
      assert.equal(probes.length, 0);
      await assert.rejects(recheck(browser, opts, cp, 'fr'), /empty-checkpoint/);
    }
  }
});

test('only GraphQL reads still issued by the page may be used on recheck', async (t) => {
  let queryEnabled = true,
    writes = 0;
  const rows: Record<string, unknown>[] = [];
  const gql =
    'const send=async body=>fetch("/graphql",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(r=>r.json());';
  const app = await local((_, res, url, body) => {
    if (url.pathname === '/')
      html(
        res,
        basicForm(
          gql +
            (queryEnabled ? 'send({query:"query Observed { items { id title city } }"});' : '') +
            submitJS(
              'await send({query:"mutation Add($input:CreateItem!) { createItem(input:$input) { id } }",variables:{input:row}});',
            ),
        ),
      );
    else if (url.pathname === '/graphql') {
      const p = JSON.parse(body);
      if (p.query.startsWith('mutation')) {
        const id = ++writes;
        rows.push({ id, ...p.variables.input });
        json(res, { data: { createItem: { id } } });
      } else json(res, { data: { items: rows } });
    }
  });
  t.after(app.close);
  const probes: CheckpointProbe[] = [];
  const opts = optionsFor(app.origin, { ...config, capture: (p) => probes.push(p) });
  const initial = await audit(browser, opts);
  assert.equal(initial.status, 'pass', JSON.stringify(initial));
  const cp = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
  assert.equal(probes.length, 1);
  assert.ok(!JSON.stringify(cp).includes('query Observed'));
  assert.equal((await recheck(browser, opts, cp, 'en')).status, 'pass');
  queryEnabled = false;
  const noQuery = await recheck(browser, opts, cp, 'en');
  assert.equal(noQuery.status, 'partial');
  assert.equal(noQuery.results[0].reason, 'query-unavailable');
  assert.equal(noQuery.reads, 0);
  assert.equal(writes, 1);
});
