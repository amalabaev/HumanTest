import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { optionsFor } from '../../src/core/rules';
import { resolveInput } from '../../src/cli/target';
import { audit, preview } from '../../src/runner/run';
import { html, json, local, basicForm, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

// The local fixture handles the traffic. Python source is inert data and no
// route is linked by the web page, sent in a reply or configured on the CLI.
for (const [kind, path, source, expected] of [
  [
    'FastAPI',
    '/api/books/all',
    'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/api/books/all")\nasync def list_books(): return books',
    'confirmed',
  ],
  [
    'Flask',
    '/api/books',
    'from flask import Flask, jsonify\napp = Flask(__name__)\n@app.route("/api/books", methods=["GET"])\ndef books(): return jsonify(records)',
    'wrong-value',
  ],
  [
    'unmounted router',
    undefined,
    'from fastapi import FastAPI, APIRouter\napp = FastAPI()\nrouter=APIRouter()\n@router.get("/api/books/all")\ndef list_books(): return books',
    'inconclusive',
  ],
] as const) {
  test('only read a matching, directly registered Python list after a related write · ' + kind, async (t) => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'ht-python-'));
    t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3 }));
    const rows: Record<string, string>[] = [];
    const app = await local((req, res, url, body) => {
      if (url.pathname === '/books/new') {
        return html(
          res,
          basicForm(
            submitJS(
              'await fetch("/api/books/create",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
            ),
            '/api/books/create',
          ),
        );
      }
      if (req.method === 'POST' && url.pathname === '/api/books/create') {
        const data = JSON.parse(body);
        if (expected === 'wrong-value') data.city = 'Dijon';
        rows.push(data);
        res.writeHead(204);
        res.end();
        return;
      }
      if (url.pathname === '/api/books/all' || url.pathname === '/api/books') return json(res, rows);
    });
    t.after(() => app.close());
    await writeFile(
      join(root, 'main.py'),
      source +
        [
          '',
          '@app.get("/api/people")',
          'def list_people(): return people',
          '@app.post("/api/books/create")',
          'def create_book(): return None',
          '"""',
          '@app.get("/api/books/list")',
          'def list_books(): return books',
          '"""',
        ].join('\n'),
    );
    if (kind === 'FastAPI') {
      await writeFile(
        join(root, 'playwright.config.ts'),
        'export default {use:{baseURL:"' + app.origin + '"}}',
      );
      await writeFile(join(root, 'book.spec.ts'), "test('add',async({page})=>{await page.goto('/books/new')})");
    } else {
      await assert.rejects(resolveInput(root, {}), { code: 'no-origin' });
    }
    const input =
      kind === 'FastAPI'
        ? await resolveInput(root, {})
        : await resolveInput(app.origin + '/books/new', { project: root });
    assert.equal(input.target, app.origin + '/books/new');
    assert.deepEqual(input.projectReads.sort(), path ? [path, '/api/people'] : ['/api/people']);
    const options = optionsFor(input.target, {
      projectReads: input.projectReads,
      gestures: ['click'],
      repetitions: 1,
      observationMs: 1000,
      settleMs: 210,
    });
    assert.ok((await preview(browser, options)).available);
    assert.equal(
      app.requests.some((r) => r.path.startsWith('/api/')),
      false,
    );
    const run = await audit(browser, options);
    const trial = run.results[0].trials[0];
    assert.equal(trial.outcome, expected, JSON.stringify(trial));
    assert.equal(rows.length, 1);
    const api = app.requests.filter((r) => r.path.startsWith('/api/'));
    assert.deepEqual(api[0], { method: 'POST', path: '/api/books/create' });
    assert.ok(api.slice(1).every((r) => r.method === 'GET' && r.path === path));
    if (path) {
      assert.ok(api.length >= 3);
      assert.equal(trial.evidence.origin, 'project');
      assert.equal(trial.evidence.count, 1);
      assert.equal(
        trial.evidence.fields.find((f) => f.kind === 'city')?.state,
        expected === 'confirmed' ? 'equal' : 'different',
      );
    } else assert.equal(api.length, 1);
  });
}
