import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { html, json, basicForm, local, submitJS } from '../helpers/local';
import { audit } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
test('follow a JSON:API primary resource link and its application collection, ignoring unrelated included links', async (t) => {
  let book: { title: string; city: string } | undefined;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/api/books",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (url.pathname === '/api/books' && req.method === 'POST') {
      book = JSON.parse(body);
      const data = { type: 'books', id: '64', links: { self: '/api/books/64' } };
      return json(
        res,
        { data, included: [{ type: 'authors', id: '99', links: { self: '/api/authors/99' } }] },
        201,
      );
    }
    if (url.pathname === '/api/books')
      return json(res, { data: book ? [{ type: 'books', id: '64', attributes: { title: book.title } }] : [] });
    if (url.pathname === '/api/books/64' && book)
      return json(res, { data: { id: '64', type: 'books', attributes: { ...book, city: 'Dijon' } } });
  });
  t.after(app.close);
  const run = await audit(
    browser,
    optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 1100, settleMs: 190 }),
  );
  const one = run.results[0].trials[0];
  assert.equal(one.outcome, 'wrong-value', JSON.stringify(one));
  assert.equal(one.evidence.origin, 'list-and-detail');
  assert.ok(app.requests.every((r) => !r.path.startsWith('/api/authors')));
  assert.ok(app.requests.filter((r) => r.path === '/api/books/64').length >= 2);
  assert.equal(app.requests.filter((r) => r.method === 'POST').length, 1);
});
for (const mode of ['json', 'header', 'double', 'paired', 'unrelated', 'echo'] as const) {
  test('read the explicit collection related to a creation response · ' + mode, async (t) => {
    const rows: { id: number; title: string; city: string }[] = [];
    const app = await local((req, res, url, body) => {
      if (url.pathname === '/')
        return html(
          res,
          basicForm(
            submitJS(
              'await fetch("/api/items/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
            ),
          ),
        );
      if (url.pathname === '/api/items/create' && req.method === 'POST') {
        const values = JSON.parse(body);
        rows.push({ id: 123, ...values });
        if (mode === 'double') rows.push({ id: 456, ...values });
        if (mode === 'header') {
          res.setHeader('Link', '</api/items>; rel="collection"');
          res.writeHead(204);
          res.end();
          return;
        }
        if (mode === 'echo') return json(res, { id: 123, url: '/api/items', ...values }, 201);
        const href = mode === 'unrelated' ? '/api/drafts' : '/api/items';
        const extra = mode === 'paired' ? { self: { href: '/api/items/123' } } : {};
        return json(res, { id: 123, _links: { collection: { href }, ...extra } }, 201);
      }
      if (url.pathname === '/api/items')
        return json(res, mode === 'paired' ? rows.map(({ title, id }) => ({ title, id })) : rows);
      if (url.pathname === '/api/items/123') return json(res, rows[0]);
    });
    t.after(() => app.close());
    const result = await audit(
      browser,
      optionsFor(app.origin, { gestures: ['click'], repetitions: 1, observationMs: 950, settleMs: 210 }),
    );
    const one = result.results[0].trials[0];
    assert.equal(app.requests.filter((v) => v.method === 'POST').length, 1);
    assert.equal(
      app.requests.some((v) => v.path === '/api/drafts'),
      false,
    );
    if (mode === 'echo' || mode === 'unrelated') {
      assert.equal(result.status, 'partial');
      assert.equal(
        app.requests.some((v) => v.path === '/api/items'),
        false,
      );
    } else {
      assert.equal(one.outcome, mode === 'double' ? 'duplicate' : 'confirmed', JSON.stringify(one));
      assert.equal(one.evidence.origin, mode === 'paired' ? 'list-and-detail' : 'response-list');
      assert.ok(one.evidence.stableReads >= 2);
    }
  });
}
