import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { audit, buildReport } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
import { basicForm, html, json, local, submitJS } from '../helpers/local';
import { proofFile, replayFile } from '../../src/cli/output';
import { renderHtml, renderText } from '../../src/report';
import { startDemo } from '../../demo/apps';

type Mode = 'exact' | 'overwrite' | 'corrupt' | 'copy' | 'replace-id' | 'cookie' | 'no-form' | 'only-detail';
let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

async function runSeries(t: TestContext, mode: Mode, quick = false, repetitions = 2) {
  let writes = 0;
  let navigations = 0;
  const rows: { id: number; title: string; city: string }[] = [];
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/') {
      navigations++;
      if (mode === 'no-form' && writes >= 2) return html(res, '<main>Done</main>');
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    }
    if (req.method === 'POST' && url.pathname === '/items') {
      const values = JSON.parse(body);
      writes++;
      if (mode === 'cookie')
        res.setHeader('set-cookie', 'trial=' + writes + '; Path=/; HttpOnly; SameSite=Lax');
      if (rows.length) {
        switch (mode) {
          case 'overwrite':
            rows.length = 0;
            break;
          case 'corrupt':
            rows[0].city = 'Dijon';
            break;
          case 'copy':
            rows.push({ ...rows[0], id: 1000 });
            break;
          case 'replace-id':
            rows[0].id = 3000;
            break;
        }
      }
      const id = mode === 'overwrite' ? 1 : writes;
      rows.push({ id, ...values });
      return json(res, { id }, 201);
    }
    if (url.pathname === '/items') {
      if (mode === 'cookie')
        return json(
          res,
          rows.filter((r) => req.headers.cookie === 'trial=' + r.id),
        );
      return json(res, mode === 'only-detail' ? rows.at(-1) : rows);
    }
  });
  t.after(() => app.close());
  const options = optionsFor(app.origin, {
    gestures: ['click'],
    repetitions,
    observationMs: 860,
    settleMs: 200,
    fullWindow: !quick,
    actionMs: 1050,
  });
  const started = Date.now();
  const run = await audit(browser, options);
  const report = buildReport(browser, [run], options, 'fr', started);
  assert.equal(writes, repetitions, JSON.stringify(run));
  const exported =
    JSON.stringify(run) +
    renderText(report) +
    renderHtml(report) +
    proofFile(report, options) +
    replayFile(report, options);
  for (const hidden of [app.origin, rows.at(-1)!.title, rows.at(-1)!.city, 'trial=', '/items']) {
    assert.equal(exported.includes(hidden), false, hidden);
  }
  return { run, report, navigations };
}

for (const [mode, expected, status] of [
  ['exact', ['found', 'found'], 'pass'],
  ['overwrite', ['missing', 'found'], 'issues'],
  ['corrupt', ['changed', 'found'], 'issues'],
  ['copy', ['multiple', 'found'], 'issues'],
  ['replace-id', ['other-identity', 'found'], 'issues'],
  ['cookie', ['missing', 'missing'], 'partial'],
  ['no-form', [], 'partial'],
] as const) {
  test('fresh-session verification after the second create · ' + mode, async (t) => {
    const { run } = await runSeries(t, mode);
    assert.equal(run.results[0].outcome, 'confirmed', JSON.stringify(run));
    const final = run.followUp;
    assert.ok(final, JSON.stringify(run));
    assert.equal(final.attempts, 2);
    assert.deepEqual(
      final.results.map((r) => r.outcome),
      expected,
      JSON.stringify(final),
    );
    assert.equal(final.status, status);
    assert.equal(run.status, status);
    if (mode !== 'no-form') {
      assert.equal(final.reads, 2, 'one shared collection, two reads for both markers');
      assert.ok(final.results.every((r) => r.stableReads >= 2));
    }
  });
}
test('a single result and quick mode do not add another navigation or retain markers', async (t) => {
  for (const [quick, n] of [
    [true, 2],
    [false, 1],
  ] as const) {
    const { run } = await runSeries(t, 'overwrite', quick, n);
    assert.equal(run.followUp, undefined);
    assert.equal(run.status, 'pass');
  }
});
test('demo simulates an application that replaces the whole list on each save', async (t) => {
  const app = await startDemo('ecrasement');
  t.after(() => app.close());
  const run = await audit(
    browser,
    optionsFor(app.url, {
      gestures: ['click', 'enter-field'],
      repetitions: 1,
      observationMs: 960,
      settleMs: 210,
    }),
  );
  assert.deepEqual(
    run.results.map((g) => g.outcome),
    ['confirmed', 'confirmed'],
  );
  assert.equal(run.status, 'issues');
  assert.deepEqual(
    run.followUp?.results.map((r) => r.outcome),
    ['missing', 'found'],
  );
});
test('no new-session server claim for a detail-only result or persistent browser storage', async (t) => {
  const { run } = await runSeries(t, 'only-detail');
  assert.equal(run.followUp, undefined);
  assert.equal(run.status, 'partial');
  const app = await startDemo('brouillons');
  t.after(() => app.close());
  const localRun = await audit(
    browser,
    optionsFor(app.url, { gestures: ['click'], repetitions: 2, observationMs: 860, settleMs: 185 }),
  );
  assert.equal(localRun.results[0].trials[0].evidence.level, 'local-storage');
  assert.equal(localRun.followUp, undefined);
});
