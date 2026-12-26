import { test } from 'node:test';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { audit, preview } from '../../src/runner/run';
import { optionsFor } from '../../src/core/rules';
import { resolveInput } from '../../src/cli/target';
import { html, json, basicForm, local, submitJS } from '../helpers/local';

test('a project folder alone can reveal the form and an existing GET alias that the UI does not call', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'ht-project-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const items: Record<string, string>[] = [];
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/items/new')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/api/items/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (req.method === 'POST' && url.pathname === '/api/items/create') {
      items.push(JSON.parse(body));
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === '/api/items/all') return json(res, items);
  });
  t.after(() => app.close());
  // Static evidence only. Express is not installed, and this file may never run.
  await writeFile(
    join(root, 'server.mjs'),
    [
      "throw Error('server discovery must not run a project');",
      "import express from 'express';",
      'const app=express();',
      "app.get('/items/new',form);",
      "app.get('/api/items/all',readItems);",
      "app.get('/api/companies',otherCollection);",
      "app.post('/api/items/create',create);",
      'app.listen(' + new URL(app.origin).port + ",'127.0.0.1');",
    ].join('\n'),
  );
  const resolved = await resolveInput(root, {});
  assert.equal(resolved.target, app.origin + '/items/new');
  assert.ok(resolved.projectReads.includes('/api/items/all'));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const options = optionsFor(resolved.target, {
    projectReads: resolved.projectReads,
    gestures: ['click'],
    repetitions: 1,
    observationMs: 940,
    settleMs: 210,
  });
  assert.equal((await preview(browser, options)).available, true);
  assert.equal(items.length, 0);
  const run = await audit(browser, options);
  const trial = run.results[0].trials[0];
  assert.equal(run.status, 'pass', JSON.stringify(trial));
  assert.equal(trial.evidence.origin, 'project');
  assert.equal(items.length, 1);
  assert.ok(app.requests.filter((r) => r.method === 'GET' && r.path === '/api/items/all').length >= 2);
  assert.ok(app.requests.every((r) => r.path !== '/api/companies'));
});

test('a large route catalogue is correlated after the write, even for its last static alias', async (t) => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'ht-catalogue-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
  const rows: Record<string, string>[] = [];
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/tickets/new')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/api/tickets/save",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (req.method === 'POST' && url.pathname === '/api/tickets/save') {
      rows.push(JSON.parse(body));
      res.writeHead(204);
      res.end();
      return;
    }
    if (url.pathname === '/api/tickets/list.json') return json(res, rows);
  });
  t.after(() => app.close());
  const other = Array.from(
    { length: 62 },
    (_, i) => '/api/store' + String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26)) + 'boxes',
  );
  const reads = [...other, '/api/Tickets', '/api/tickets/list.json'];
  await writeFile(
    join(root, 'server.mjs'),
    [
      "import express from 'express';const app=express();",
      "app.get('/tickets/new',form);",
      ...reads.map((p) => "app.get('" + p + "',getCollection);"),
      "app.post('/api/tickets/save',create);",
      'app.listen(' + new URL(app.origin).port + ",'127.0.0.1');",
    ].join('\n'),
  );
  const resolved = await resolveInput(root, {});
  assert.equal(resolved.projectReads.length, 64);
  assert.equal(resolved.projectReads.at(-1), '/api/tickets/list.json');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const run = await audit(
    browser,
    optionsFor(resolved.target, {
      projectReads: resolved.projectReads,
      gestures: ['click'],
      repetitions: 1,
      observationMs: 960,
      settleMs: 180,
    }),
  );
  const trial = run.results[0].trials[0];
  assert.equal(trial.outcome, 'confirmed', JSON.stringify(trial));
  assert.equal(trial.evidence.origin, 'project');
  assert.equal(rows.length, 1);
  const gets = app.requests.filter((r) => r.method === 'GET' && r.path.startsWith('/api/'));
  assert.ok(gets.length >= 2);
  assert.ok(
    gets.every((r) => r.path === '/api/tickets/list.json'),
    JSON.stringify(gets),
  );
});
