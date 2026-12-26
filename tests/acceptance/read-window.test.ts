import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as rest } from 'node:timers/promises';
import { chromium, type Browser } from 'playwright';
import { optionsFor } from '../../src/core/rules';
import { readTimeout } from '../../src/runner/read';
import { audit } from '../../src/runner/run';
import { recheck } from '../../src/runner/recheck';
import { makeCheckpoint, type CheckpointProbe } from '../../src/core/checkpoint';
import { local, json, html, basicForm, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

const form = () =>
  basicForm(
    submitJS(
      'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
    ),
  );
type Row = { id: number; title: string; city: string };

test('longer observation windows permit slow GETs and still require independent observations', async (t) => {
  assert.equal(readTimeout(3200), 1150);
  assert.equal(readTimeout(60000), 10000);
  const rows: Row[] = [];
  let delay = 1390;
  let reads = 0;
  let limited = false;
  const app = await local(async (req, res, url, body) => {
    if (url.pathname === '/') return html(res, form());
    if (url.pathname !== '/items') return;
    if (req.method === 'POST') {
      rows.push({ id: 1, ...JSON.parse(body) });
      return json(res, { id: 1 }, 201);
    }
    reads++;
    if (limited) {
      res.writeHead(429, { 'Retry-After': '20' });
      res.end();
      return;
    }
    await rest(delay);
    return json(res, rows);
  });
  t.after(() => app.close());
  const probes: CheckpointProbe[] = [];
  const options = optionsFor(app.origin, {
    gestures: ['click'],
    repetitions: 1,
    observationMs: 5200,
    settleMs: 420,
    fullWindow: true,
    capture: (p) => probes.push(p),
  });
  const run = await audit(browser, options);
  assert.equal(run.status, 'pass', JSON.stringify(run));
  assert.ok(run.results[0].trials[0].evidence.stableReads >= 2);
  assert.ok(reads >= 2 && reads <= 4);
  const cp = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
  delay = 1980;
  const result = await recheck(browser, { ...options, observationMs: 6500 }, cp, 'fr');
  assert.equal(result.status, 'pass', JSON.stringify(result));
  assert.equal(result.reads, 2);
  limited = true;
  reads = 0;
  const throttled = await recheck(browser, { ...options, observationMs: 1050, settleMs: 190 }, cp, 'fr');
  assert.equal(throttled.status, 'partial');
  assert.equal(throttled.results[0].outcome, 'unknown');
  assert.equal(reads, 1, 'respect Retry-After in a fresh session');
  assert.equal(rows.length, 1);
});

test('per-record JSON details are revisited three at a time with no additional submission', async (t) => {
  let later = false,
    active = 0,
    peak = 0,
    readCount = 0;
  const rows: Row[] = [];
  const app = await local(async (req, res, url, body) => {
    if (url.pathname === '/') return html(res, form());
    if (req.method === 'POST' && url.pathname === '/items') {
      const id = rows.length + 1;
      rows.push({ id, ...JSON.parse(body) });
      res.setHeader('Location', '/items/' + id);
      return json(res, { id }, 201);
    }
    if (url.pathname === '/items')
      return json(
        res,
        rows.map(({ id, title }) => ({ id, title })),
      );
    if (/^\/items\/\d+$/.test(url.pathname)) {
      const id = Number(url.pathname.split('/').at(-1));
      assert.ok(rows[id - 1]);
      if (later) {
        peak = Math.max(peak, ++active);
        readCount++;
        await rest(145);
        active--;
      }
      return json(res, rows[id - 1]);
    }
  });
  t.after(() => app.close());
  const probes: CheckpointProbe[] = [];
  const options = optionsFor(app.origin, {
    gestures: ['click'],
    repetitions: 6,
    observationMs: 1050,
    settleMs: 190,
    fullWindow: false,
    capture: (p) => probes.push(p),
  });
  const run = await audit(browser, options);
  assert.equal(run.status, 'pass', JSON.stringify(run));
  assert.equal(probes.length, 6);
  later = true;
  rows[2].city = 'Dijon';
  const result = await recheck(
    browser,
    { ...options, observationMs: 1420 },
    makeCheckpoint(app.origin, new Date().toISOString(), 6, probes),
    'fr',
  );
  assert.equal(result.status, 'issues', JSON.stringify(result));
  assert.deepEqual(
    result.results.map((r) => r.outcome),
    ['found', 'found', 'changed', 'found', 'found', 'found'],
  );
  assert.equal(peak, 3);
  assert.equal(readCount, 12);
  assert.equal(result.reads, 14);
  assert.equal(rows.length, 6);
});
