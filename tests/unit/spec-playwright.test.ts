import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify, stripVTControlCharacters } from 'node:util';
import type { Gesture } from '../../src/spec';
import { renderVariant } from '../../src/spec';

const execute = promisify(execFile);
const project = resolve(__dirname, '../..');

function html(path: string, persisted: boolean) {
  if (path === '/done') return '<!doctype html><output role="status">Lyon</output>';
  const attrs =
    path === '/choice'
      ? 'role="combobox" aria-expanded="true"'
      : path === '/suggest'
        ? 'aria-activedescendant="option"'
        : path === '/sensitive'
          ? 'autocomplete="one-time-code"'
          : path === '/filled'
            ? 'value="Paris"'
            : path === '/blur'
              ? 'oninput="this.blur()"'
              : persisted
                ? 'value="Lyon"'
                : '';
  const control = path === '/memo' ? '<textarea id="city"></textarea>' : '<input id="city" ' + attrs + '>';
  return [
    '<!doctype html><meta charset="utf-8"><form>',
    '<label>Ville' + control + '</label>',
    path === '/custom'
      ? '<div id="save" role="button" tabindex="0">Valider</div>'
      : '<button id="save" type="submit">Valider</button>',
    path === '/several' ? '<button>Publier</button>' : '',
    '</form><output role="status"></output>',
    '<script>',
    'let target="", strokes=0;',
    'document.addEventListener("keydown",e=>{',
    '  if(e.key==="Enter")target=e.target.id;',
    '  else if(e.key.length===1)strokes++;',
    '});',
    'document.querySelector("form").onsubmit=async e=>{',
    '  e.preventDefault();',
    '  const city=document.querySelector("#city").value;',
    '  await fetch("/record",{method:"POST",body:JSON.stringify({target,strokes,city,path:location.pathname})});',
    '  if(location.pathname==="/navigate"){location.href="/done";return;}',
    '  document.querySelector("output").textContent=location.pathname==="/bad" && target==="city"?"incorrect":city;',
    '};',
    '</script>',
  ].join('\n');
}

test('spec: generated tests run in Chromium and skip inapplicable gestures', { timeout: 65000 }, async () => {
  const received: Array<{ target: string; strokes: number; city: string }> = [];
  let persisted = false;
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/record') {
      let text = '';
      req.setEncoding('utf8');
      for await (const fragment of req) text += fragment;
      const { path, ...entry } = JSON.parse(text);
      received.push(entry);
      if (path === '/persist' && entry.city === 'Lyon') persisted = true;
      return res.writeHead(204).end();
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html(req.url ?? '/', req.url === '/persist' && persisted));
  });
  // A fresh sibling of src/ lets ESM fixtures resolve the project's Playwright dependency.
  const work = await mkdtemp(join(project, '.ht-spec-'));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseURL = 'http://127.0.0.1:' + addr.port;
    const cases: Array<[string, Gesture | 'original', string]> = [
      ['ok', 'type', 'cjs'],
      ['ok', 'enter-field', 'ts'],
      ['ok', 'enter-button', 'mjs'],
      ['choice', 'enter-field', 'js'],
      ['suggest', 'type', 'js'],
      ['sensitive', 'enter-field', 'ts'],
      ['custom', 'enter-button', 'cjs'],
      ['filled', 'type', 'ts'],
      ['memo', 'enter-field', 'cjs'],
      ['memo', 'type', 'mjs'],
      ['navigate', 'enter-field', 'js'],
      ['persist', 'enter-field', 'ts'],
      ['lost', 'enter-button', 'js'],
      ['several', 'enter-field', 'ts'],
      ['blur', 'enter-field', 'cjs'],
      ['bad', 'original', 'cjs'],
      ['bad', 'enter-field', 'cjs'],
    ];
    for (const [route, gesture, ext] of cases) {
      const direct = ext === 'cjs';
      const spec = [
        direct
          ? "const {test,expect}=require('@playwright/test');"
          : "import {test,expect} from '@playwright/test';",
        'test.beforeEach(async ({page}) => {await page.goto("/' + route + '");});',
        'test("Vérifier la ville",async ({page})=>{',
        direct ? "  await page.fill('#city','Lyon');" : "  await page.getByLabel('Ville').fill('Lyon');",
        direct ? "  await page.click('#save');" : "  await page.getByRole('button',{name:'Valider'}).click();",
        "  await expect(page.getByRole('status')).toHaveText('Lyon');",
        ...(route === 'persist' || route === 'lost'
          ? [
              '  await page.reload();',
              "  const saved = await page.getByLabel('Ville').inputValue();",
              "  expect(saved).toBe('Lyon');",
            ]
          : []),
        '});',
      ].join('\n');
      const out = gesture === 'original' ? spec : renderVariant(spec, 0, gesture);
      await writeFile(join(work, route + '-' + gesture + '.spec.' + ext), out);
    }
    const config = join(work, 'playwright.config.cjs');
    await writeFile(
      config,
      'module.exports=' +
        JSON.stringify({
          testDir: work,
          workers: 1,
          retries: 0,
          timeout: 6000,
          expect: { timeout: 900 },
          reporter: 'json',
          outputDir: join(work, 'output'),
          use: { baseURL, browserName: 'chromium' },
        }),
    );
    const env = { ...process.env };
    delete env.PLAYWRIGHT_JSON_OUTPUT_FILE;
    delete env.PLAYWRIGHT_JSON_OUTPUT_NAME;
    delete env.PLAYWRIGHT_JSON_OUTPUT_DIR;
    // The two intentional failures distinguish a broken Enter gesture from an
    // application which confirms the save but returns no data on reload.
    const output = await execute(
      process.execPath,
      [require.resolve('@playwright/test/cli'), 'test', '--config=' + config],
      {
        cwd: work,
        env,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 55000,
        maxBuffer: 2_000_000,
      },
    ).catch((error: unknown) => {
      const failure = error as { code?: number; stdout?: string };
      if (failure.code !== 1 || !failure.stdout) throw error;
      return { stdout: failure.stdout };
    });
    const result = JSON.parse(output.stdout);
    assert.equal(result.stats.expected, 7);
    assert.equal(result.stats.skipped, 8);
    assert.equal(result.stats.unexpected, 2);
    const failed = result.suites.find((s: { file: string }) => s.file.endsWith('bad-enter-field.spec.cjs'));
    assert.equal(failed.specs[0].tests[0].results[0].status, 'failed');
    assert.match(failed.specs[0].tests[0].results[0].error.message, /incorrect/);
    const lost = result.suites.find((s: { file: string }) => s.file.endsWith('lost-enter-button.spec.js'));
    assert.equal(lost.specs[0].tests[0].results[0].status, 'failed');
    const message = stripVTControlCharacters(lost.specs[0].tests[0].results[0].error.message);
    assert.match(message, /Expected:\s+"Lyon"\s+Received:\s+""/);
    assert.deepEqual(
      received.sort((a, b) => a.target.localeCompare(b.target) || a.strokes - b.strokes),
      [
        { target: '', strokes: 0, city: 'Lyon' },
        { target: '', strokes: 4, city: 'Lyon' },
        { target: '', strokes: 4, city: 'Lyon' },
        { target: 'city', strokes: 0, city: 'Lyon' },
        { target: 'city', strokes: 0, city: 'Lyon' },
        { target: 'city', strokes: 0, city: 'Lyon' },
        { target: 'city', strokes: 0, city: 'Lyon' },
        { target: 'save', strokes: 0, city: 'Lyon' },
        { target: 'save', strokes: 0, city: 'Lyon' },
      ],
    );
  } finally {
    if (server.listening) {
      server.close();
      server.closeAllConnections();
    }
    assert.equal(dirname(resolve(work)), project);
    assert.ok(basename(work).startsWith('.ht-spec-'));
    await rm(work, { recursive: true, force: true, maxRetries: 3 });
  }
});
