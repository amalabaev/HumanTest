import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { optionsFor } from '../../src/core/rules';
import { audit, buildReport } from '../../src/runner/run';
import { buildSummary } from '../../src/cli/summary';
import { renderText, renderHtml } from '../../src/report';
import { local, html, json, basicForm, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

for (const mode of [
  'dropped',
  'error-action',
  'dropped-action',
  'undeclared',
  'forbidden-action',
  'dropped-empty',
] as const) {
  test('resolve storage after an uncertain response without following an error link · ' + mode, async (t) => {
    const action = mode !== 'dropped' && mode !== 'dropped-empty';
    const path = action ? '/api/items/create' : '/api/items';
    const rows: unknown[] = [];
    const app = await local((req, res, url, body) => {
      // Force a fresh connection. The separate keep-alive test below covers
      // the browser's transparent retry of a dropped reused connection.
      res.setHeader('Connection', 'close');
      if (url.pathname === '/')
        return html(
          res,
          basicForm(
            submitJS(
              'try{await fetch(' +
                JSON.stringify(path) +
                ',{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})}catch{}',
            ),
          ),
        );
      if (req.method === 'POST' && url.pathname === path) {
        if (mode !== 'dropped-empty' && mode !== 'forbidden-action') rows.push({ id: 1, ...JSON.parse(body) });
        if (mode.startsWith('dropped')) {
          res.destroy();
          return;
        }
        res.setHeader('Location', '/api/items/1');
        res.setHeader('Link', '</api/items/index>; rel="collection"');
        return json(
          res,
          { id: 1, _links: { self: { href: '/api/items/1' } } },
          mode === 'forbidden-action' ? 403 : 500,
        );
      }
      if (url.pathname === '/api/items/all' || url.pathname === '/api/items') return json(res, rows);
    });
    t.after(app.close);
    const options = optionsFor(app.origin, {
      gestures: ['click'],
      repetitions: 1,
      observationMs: 960,
      settleMs: 185,
      projectReads: action && mode !== 'undeclared' ? ['/api/items/all', '/api/people'] : [],
    });
    const run = await audit(browser, options);
    const trial = run.results[0].trials[0];
    const desc = JSON.stringify(trial);
    const visible = ['dropped', 'dropped-action', 'error-action'].includes(mode);
    assert.equal(!!trial.retryRisk, visible, desc);
    assert.equal(trial.signals.writes, 1, desc);
    assert.equal(trial.signals.accepted, 0);
    assert.notEqual(run.status, 'pass');
    assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
    const seen = app.requests
      .filter((r) => r.method === 'GET' && r.path.startsWith('/api/'))
      .map((r) => r.path);
    if (action && !visible) assert.equal(seen.length, 0);
    if (visible) {
      assert.ok(seen.length >= 2);
      assert.equal(trial.evidence.origin, action ? 'project' : 'collection');
      assert.equal(trial.evidence.count, 1);
      assert.deepEqual(trial.signals.httpErrors, mode === 'error-action' ? [500] : undefined);
    }
    assert.ok(seen.every((p) => p === (action ? '/api/items/all' : '/api/items')));
  });
}

test('a connection lost after commit can mask two server receipts behind one browser write', async (t) => {
  const rows: unknown[] = [];
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'try{await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})}catch{}',
          ),
        ),
      );
    if (url.pathname !== '/api/items') return;
    if (req.method === 'POST') {
      rows.push({ id: rows.length + 1, ...JSON.parse(body) });
      res.destroy();
      return;
    }
    json(res, rows);
  });
  t.after(app.close);
  const run = await audit(
    browser,
    optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 1100, settleMs: 190 }),
  );
  const trial = run.results[0].trials[0];
  const message = JSON.stringify(trial);
  assert.equal(trial.signals.writes, 1, message);
  assert.equal(trial.signals.submissions, 1, message);
  assert.equal(trial.signals.failed, 1, message);
  assert.ok(rows.length >= 1 && rows.length <= 2);
  assert.equal(trial.evidence.count, rows.length, message);
  if (rows.length > 1) {
    assert.equal(trial.outcome, 'duplicate', message);
    assert.ok(trial.reasons.includes('error-with-records'));
    assert.equal(run.status, 'issues');
  } else {
    assert.equal(trial.retryRisk, true, message);
    assert.equal(run.status, 'partial');
  }
});

for (const mode of ['commit', 'rollback', 'masked', 'forbidden', 'two', 'changed'] as const) {
  test('an HTTP failure and actual storage need separate conclusions · ' + mode, async (t) => {
    const db: unknown[] = [];
    const app = await local((req, res, url, body) => {
      if (url.pathname === '/')
        return html(
          res,
          basicForm(
            submitJS(
              'await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
            ),
          ),
        );
      if (url.pathname === '/api/items' && req.method === 'POST') {
        const sent = JSON.parse(body);
        const written =
          mode === 'masked' ? { title: sent.title } : mode === 'changed' ? { ...sent, city: 'Brest' } : sent;
        if (mode !== 'rollback' && mode !== 'forbidden') db.push({ id: db.length + 1, ...written });
        if (mode === 'two') db.push({ id: db.length + 1, ...written });
        // No error payload or redirect can instruct the reader to
        // consult another resource, or count as independent evidence.
        res.setHeader('Location', '/api/other-items');
        return json(
          res,
          { ...sent, links: { collection: '/api/other-items' } },
          mode === 'forbidden' ? 403 : 500,
        );
      }
      if (url.pathname === '/api/items') return json(res, db);
    });
    t.after(app.close);
    const opts = optionsFor(app.origin, {
      gestures: ['click'],
      repetitions: mode === 'commit' ? 2 : 1,
      observationMs: 1040,
      settleMs: 220,
    });
    const started = Date.now();
    const run = await audit(browser, opts);
    const trial = run.results[0].trials[0];
    const desc = JSON.stringify(trial);
    assert.deepEqual(trial.signals.httpErrors, [mode === 'forbidden' ? 403 : 500], desc);
    assert.equal(trial.signals.accepted, 0);
    assert.notEqual(run.status, 'pass');
    assert.equal(!!trial.retryRisk, mode === 'commit', desc);
    assert.ok(app.requests.every((r) => r.path !== '/api/other-items'));
    assert.equal(app.requests.filter((r) => r.method === 'POST').length, opts.repetitions);
    if (mode === 'commit') {
      assert.equal(run.status, 'partial');
      assert.equal(run.followUp?.status, 'pass', JSON.stringify(run));
      assert.equal(run.followUp?.results.filter((r) => r.outcome === 'found').length, 2);
      const report = buildReport(browser, [run], opts, 'fr', started);
      const summary = JSON.stringify(buildSummary(report));
      assert.match(summary, /"retryRisk":true/);
      assert.match(summary, /"httpErrors":\[500\]/);
      assert.match(renderText(report), /HTTP 500/);
      assert.match(renderHtml(report), /Une fiche retrouvée malgré une erreur/);
      report.language = 'en';
      assert.match(renderHtml(report), /Retrying could create a duplicate/);
    }
    if (mode === 'forbidden') assert.equal(trial.outcome, 'rejected');
    if (mode === 'two' || mode === 'changed') {
      assert.equal(run.status, 'issues');
      assert.equal(trial.outcome, mode === 'two' ? 'duplicate' : 'wrong-value');
      assert.ok(trial.reasons.includes('error-with-records'));
    }
  });
}
