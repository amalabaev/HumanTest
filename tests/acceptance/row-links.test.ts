import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { audit } from '../../src/runner/run';
import { recheck } from '../../src/runner/recheck';
import { makeCheckpoint, decodeCheckpoint, type CheckpointProbe } from '../../src/core/checkpoint';
import { optionsFor } from '../../src/core/rules';
import { basicForm, html, json, local, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
type Variant =
  | 'hal'
  | 'jsonapi'
  | 'bad-city'
  | 'alias'
  | 'location-list'
  | 'absent'
  | 'double'
  | 'duplicate-id'
  | 'reply-conflict'
  | 'filtered'
  | 'complete'
  | 'stale'
  | 'external'
  | 'wrong-target'
  | 'wrong-response'
  | 'method'
  | 'mixed-links'
  | 'transient'
  | 'token-in-id'
  | 'query';
async function trial(t: TestContext, mode: Variant) {
  const requests: string[] = [];
  const probes: CheckpointProbe[] = [];
  const list = mode === 'alias' ? '/api/books/all' : '/api/books';
  let row: { title: string; city: string } | undefined,
    reads = 0,
    revoked = false;
  const detail = '/api/books/42';
  const url =
    mode === 'external'
      ? 'https://example.invalid/api/books/42'
      : mode === 'wrong-target'
        ? '/api/books/73'
        : mode === 'query'
          ? detail + '?format=json'
          : detail;
  const app = await local((req, res, path, body) => {
    if (path.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/api/books/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (req.method === 'POST') {
      row = JSON.parse(body);
      if (mode === 'location-list') res.setHeader('Location', list);
      else res.setHeader('Link', '<' + list + '>; rel="collection"');
      if (mode === 'reply-conflict') return json(res, { id: 73 }, 201);
      res.writeHead(204);
      res.end();
      return;
    }
    if (path.pathname === list && row) {
      reads++;
      const id = mode === 'token-in-id' ? row.title.replace(/\W/g, '') : 42;
      const chosen = mode === 'token-in-id' ? '/api/books/' + id : url;
      const link =
        revoked || mode === 'absent' || (mode === 'transient' && reads !== 1)
          ? {}
          : mode === 'hal'
            ? { _links: { self: { href: chosen } } }
            : mode === 'method'
              ? { links: { self: { href: chosen, method: 'POST' } } }
              : mode === 'mixed-links'
                ? { links: { self: chosen }, _links: { self: { href: '/api/books/12' } } }
                : { links: { self: chosen } };
      const item =
        mode === 'jsonapi'
          ? { type: 'books', id: String(id), attributes: { title: row.title }, ...link }
          : { id, title: row.title, ...link, ...(mode === 'complete' ? { city: row.city } : {}) };
      const collection: unknown[] = [{ id: 7, title: 'Other', links: { self: '/api/books/7' } }, item];
      if (mode === 'double') collection.push({ ...item, id: 10, links: { self: '/api/books/10' } });
      if (mode === 'duplicate-id') collection.push({ ...item });
      if (mode === 'filtered') res.setHeader('Content-Range', '0-1/3');
      if (mode === 'stale') res.setHeader('Age', '120');
      return json(res, mode === 'hal' ? { _embedded: { books: collection } } : { data: collection });
    }
    if (path.pathname.startsWith('/api/')) requests.push(path.pathname);
    if (path.pathname === detail && row) {
      if (mode === 'jsonapi') return json(res, { data: { id: '42', type: 'books', attributes: row } });
      return json(res, {
        id: mode === 'wrong-response' ? 73 : 42,
        ...row,
        ...(mode === 'bad-city' ? { city: 'Brest' } : {}),
      });
    }
  });
  t.after(() => app.close());
  const options = optionsFor(app.origin, {
    gestures: ['click'],
    repetitions: 1,
    observationMs: 910,
    settleMs: 175,
    capture: (p) => probes.push(p),
  });
  const run = await audit(browser, options);
  const one = run.results[0].trials[0];
  const checkpoint = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
  const portable = JSON.stringify(checkpoint);
  const status = JSON.stringify(run);
  assert.ok(row);
  assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
  assert.ok(!portable.includes(detail));
  assert.ok(!status.includes('/api/books'));
  assert.ok(!status.includes(row.title));
  assert.ok(!requests.includes('/api/books/7'), 'unrelated row was read');
  assert.ok(!requests.includes('/api/books/10'), 'duplicate followed');
  const check = async () => recheck(browser, options, decodeCheckpoint(portable), 'en');
  return {
    one,
    run,
    status,
    probes,
    requests,
    check,
    detail,
    app,
    revoke() {
      revoked = true;
    },
  };
}

for (const mode of ['hal', 'jsonapi', 'bad-city', 'alias', 'location-list'] as const) {
  test('read the explicit self relation on the only matching summary row · ' + mode, async (t) => {
    const lab = await trial(t, mode);
    const { one, status, requests, detail, probes } = lab;
    assert.equal(one.outcome, mode === 'bad-city' ? 'wrong-value' : 'confirmed', status);
    assert.equal(one.evidence.origin, 'list-and-detail');
    assert.ok(requests.length >= 2 && requests.every((r) => r === detail));
    assert.equal(probes.length, 1);
    assert.equal(probes[0].rowLink, true);
    const later = await lab.check();
    assert.equal(later.results[0].outcome, mode === 'bad-city' ? 'changed' : 'found');
    assert.equal(later.results[0].sameIdentity, true);
    lab.revoke();
    const n = requests.length;
    const missingLink = await lab.check();
    assert.equal(missingLink.results[0].outcome, 'unknown');
    assert.equal(requests.length, n);
    assert.equal(lab.app.requests.filter((r) => r.method === 'POST').length, 1);
  });
}
for (const mode of [
  'absent',
  'double',
  'duplicate-id',
  'reply-conflict',
  'filtered',
  'stale',
  'wrong-target',
  'external',
  'complete',
  'method',
  'mixed-links',
  'token-in-id',
  'query',
] as const) {
  test('a row link alone never grants authority to retrieve another record · ' + mode, async (t) => {
    const { run, status, requests, one } = await trial(t, mode);
    assert.deepEqual(requests, [], status);
    if (mode === 'complete') assert.equal(one.outcome, 'confirmed');
    else if (mode === 'double') assert.equal(one.outcome, 'duplicate');
    else assert.notEqual(run.status, 'pass', status);
  });
}
for (const mode of ['transient', 'wrong-response'] as const) {
  test('one matching response or a conflicting detail identity cannot certify a field · ' + mode, async (t) => {
    const { run, requests, probes, check } = await trial(t, mode);
    assert.ok(requests.length >= 1);
    assert.notEqual(run.status, 'pass');
    if (mode === 'transient') {
      assert.equal(probes.length, 1);
      assert.equal(probes[0].initial, 'observed');
      assert.equal(probes[0].detailTag, undefined);
      const later = await check();
      assert.equal(later.status, 'partial');
      assert.equal(later.results[0].reason, 'hidden-fields');
    } else assert.equal(probes.length, 0);
  });
}
