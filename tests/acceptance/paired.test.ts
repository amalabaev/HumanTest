import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { basicForm, html, json, local, submitJS } from '../helpers/local';
import { optionsFor } from '../../src/core/rules';
import { audit } from '../../src/runner/run';
import { makeCheckpoint, type CheckpointProbe } from '../../src/core/checkpoint';
import { recheck } from '../../src/runner/recheck';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

for (const variant of [
  'exact',
  'wrong-detail',
  'wrong-id',
  'partial-list',
  'two-rows',
  'different-route',
  'stale',
  'no-id',
  'conflict',
  'no-location',
] as const) {
  test('joining summary and independent REST detail · ' + variant, async (t) => {
    const rows: { id: number; title: string; city: string }[] = [];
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
      if (req.method === 'POST' && url.pathname === '/items') {
        const values = JSON.parse(body);
        rows.push({ id: 42, ...values });
        if (variant === 'two-rows') rows.push({ id: 43, ...values });
        if (variant !== 'no-location')
          res.setHeader('Location', variant === 'different-route' ? '/unrelated/42' : '/items/42');
        return json(res, { id: 42 }, 201);
      }
      if (url.pathname === '/items') {
        if (variant === 'partial-list') res.setHeader('content-range', '0-0/2');
        return json(
          res,
          rows.map(({ id, title }) => ({
            ...(variant === 'no-id' ? {} : { id }),
            title,
            ...(variant === 'conflict' ? { city: 'Marseille' } : {}),
          })),
        );
      }
      if ((url.pathname === '/items/42' || url.pathname === '/unrelated/42') && rows.length) {
        if (variant === 'stale') res.setHeader('Age', '42');
        return json(res, {
          ...rows[0],
          ...(variant === 'wrong-id' ? { id: 10 } : {}),
          ...(variant === 'wrong-detail' ? { city: 'Dijon' } : {}),
        });
      }
    });
    t.after(() => app.close());
    const probes: CheckpointProbe[] = [];
    const options = optionsFor(app.origin, {
      gestures: ['click'],
      repetitions: 1,
      settleMs: 220,
      observationMs: 960,
      capture: (p) => probes.push(p),
    });
    const run = await audit(browser, options);
    const first = run.results[0].trials[0];
    const message = JSON.stringify(first);
    if (variant === 'exact' || variant === 'wrong-detail') {
      assert.equal(first.evidence.origin, 'list-and-detail', message);
      assert.equal(first.evidence.collection, true);
      assert.equal(first.evidence.count, 1);
      assert.ok(first.evidence.stableReads >= 2);
      assert.equal(first.outcome, variant === 'exact' ? 'confirmed' : 'wrong-value', message);
      if (variant === 'wrong-detail') {
        assert.equal(probes.length, 1, message);
        assert.ok(probes[0].detailTag);
        const data = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
        const later = await recheck(browser, options, data, 'fr');
        assert.equal(later.results[0].outcome, 'changed');
        assert.equal(later.results[0].initial, 'wrong-value');
        assert.equal(later.results[0].sameIdentity, true);
        assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
      } else {
        assert.equal(probes.length, 1);
        const data = makeCheckpoint(app.origin, new Date().toISOString(), 1, probes);
        assert.ok(probes[0].detailTag);
        assert.ok(!JSON.stringify(data).includes('items/42'));
        const report = await recheck(browser, options, data, 'fr');
        assert.equal(report.results[0].outcome, 'found', JSON.stringify(report));
        rows[0].city = 'Brest';
        assert.equal((await recheck(browser, options, data, 'fr')).results[0].outcome, 'changed');
        const requested = () => app.requests.filter((r) => r.path === '/items/42').length;
        const before = requested();
        probes[0].detailTag = 'a'.repeat(64);
        assert.equal((await recheck(browser, options, data, 'fr')).results[0].outcome, 'unknown');
        assert.equal(requested(), before);
        assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
      }
    } else {
      assert.notEqual(first.outcome, 'confirmed', message);
      assert.notEqual(first.evidence.origin, 'list-and-detail', message);
      if (variant === 'two-rows') assert.equal(first.outcome, 'duplicate', message);
      if (variant === 'wrong-id' || variant === 'conflict')
        assert.ok(first.reasons.includes('disagreement'), message);
      if (variant === 'no-location')
        assert.equal(
          app.requests.some((r) => r.path === '/items/42'),
          false,
        );
    }
    assert.ok(!message.includes('/items/') && !message.includes(rows[0].title));
  });
}
