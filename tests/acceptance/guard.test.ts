import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { Guard } from '../../src/runner/guard';
import { audit, preview } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
import { local, json, html, basicForm, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});
const minimal = {
  gestures: ['click'] as ['click'],
  repetitions: 1,
  observationMs: 850,
  settleMs: 170,
  actionMs: 1800,
};

test('plan has no typing, no form submission, no automatic writes and no external resource loads', async (t) => {
  const other = await local((_, res) => json(res, {}));
  t.after(other.close);
  const server = await local((_req, res, u) => {
    if (u.pathname === '/')
      html(
        res,
        basicForm(
          'fetch("/initial",{method:"POST",body:"load"}).catch(()=>{});' +
            'fetch("' +
            other.origin +
            '/ignored").catch(()=>{});' +
            'fetch("/items"); document.addEventListener("input",()=>fetch("/typed"))',
        ) +
          '<img src="' +
          other.origin +
          '/picture">',
      );
    else json(res, []);
  });
  t.after(server.close);
  const plan = await preview(browser, optionsFor(server.origin, minimal));
  assert.ok(plan.available);
  assert.equal(plan.fields.length, 2);
  assert.ok(plan.blocked >= 1);
  assert.equal(server.requests.filter((r) => r.method === 'POST' || r.path === '/typed').length, 0);
  assert.deepEqual(other.requests, []);
});

test('observe direct POST without replaying it on 307, preserve normal 303 navigations', async (t) => {
  for (const status of [303, 307, 308]) {
    const server = await local((_req, res, u) => {
      if (u.pathname === '/') html(res, basicForm('', '/save'));
      else if (u.pathname === '/save') {
        res.writeHead(status, { location: '/result' });
        res.end();
      } else html(res, '<p>Title recorded</p>');
    });
    t.after(server.close);
    const report = await audit(browser, optionsFor(server.origin, minimal));
    assert.equal(report.results[0].trials[0].signals.writes, 1, 'first request');
    assert.equal(server.requests.filter((r) => r.method === 'POST').length, 1, 'no POST replay on ' + status);
    assert.equal(
      server.requests.some((r) => r.path === '/result' && r.method === 'GET'),
      status === 303,
      'navigation on ' + status,
    );
  }
});

test('prevent cross-origin redirects even on a local test network', async (t) => {
  const destination = await local((_req, res) => html(res, 'Nothing to see'));
  t.after(destination.close);
  const server = await local((_req, res, u) => {
    if (u.pathname === '/') html(res, basicForm('', '/submit'));
    else if (u.pathname === '/submit') {
      res.writeHead(302, { location: destination.origin + '/result' });
      res.end();
    } else json(res, []);
  });
  t.after(server.close);
  const result = await audit(browser, optionsFor(server.origin, minimal));
  assert.notEqual(result.status, 'pass');
  assert.equal(destination.requests.length, 0);
});
test('a user-selected second local API origin is respected, all others are denied', async (t) => {
  const rows = [] as unknown[];
  const server = await local((req, res, _u, body) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET,POST');
    res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
    } else if (req.method === 'POST') {
      const row = { id: rows.length + 1, ...JSON.parse(body) };
      rows.push(row);
      json(res, row, 201);
    } else json(res, rows);
  });
  t.after(server.close);
  const ui = await local((_, res) =>
    html(
      res,
      basicForm(
        'const feed="' +
          server.origin +
          '/items";fetch(feed).catch(()=>{});' +
          submitJS(
            'await fetch(feed,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(row)});',
          ),
      ),
    ),
  );
  t.after(ui.close);
  const a = await audit(browser, optionsFor(ui.origin, minimal));
  assert.equal(a.status, 'partial');
  assert.equal(server.requests.length, 0);
  const b = await audit(browser, optionsFor(ui.origin, { ...minimal, apiOrigin: server.origin }));
  assert.equal(b.status, 'pass', JSON.stringify(b.results));
  assert.equal(rows.length, 1);
});
test('the gate allows observed query reads, refuses unrelated or excessive writes', async (t) => {
  const server = await local((_req, res, u) => {
    if (u.pathname === '/') html(res, '<p>Local</p>');
    else json(res, []);
  });
  t.after(server.close);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  const guard = new Guard(server.origin);
  await guard.install(context, page);
  await page.goto(server.origin);
  const send = (url: string, body: object, method = 'POST') =>
    page.evaluate(
      async ({ url, body, method }) => {
        try {
          return (
            await fetch(url, {
              method,
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(body),
            })
          ).ok;
        } catch {
          return false;
        }
      },
      { url, body, method },
    );
  assert.ok(await send('/graphql', { query: 'query List { posts { id title } }' }));
  assert.equal(await send('/graphql', { query: 'mutation Add { createPost {id} }' }), false);
  guard.arm('ht02993', [{ key: 'f1', value: 'ht02993', kind: 'title', aliases: ['title'], distinctive: true }]);
  const row = { title: 'ht02993' };
  for (const [url, body, method] of [
    ['/items', { name: 'other' }],
    ['/items', row, 'DELETE'],
    ['/items', row, 'PATCH'],
    ['/items', { ...row, _method: 'PUT' }],
    ['/revoke', row],
    ['/settings', row],
    ['/graphql', { query: 'mutation X { removeItem(title:"ht02993"){id} }' }],
  ] as [string, object, string?][]) {
    assert.equal(await send(url, body, method), false, url);
  }
  assert.equal(server.requests.filter((r) => r.method === 'POST').length, 1);
  for (let i = 1; i <= 9; i++) assert.equal(await send('/items', row), i <= 8);
  assert.ok(guard.overflow);
  guard.stop();
  assert.equal(await send('/items', row), false);
});
