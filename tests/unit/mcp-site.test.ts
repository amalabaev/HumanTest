import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { application, type Assets } from '../../src/mcp/site';
import { VERSION } from '../../src/core/types';

const base = 'https://service.example';
const challenge = 'public-domain-check';
const examples = Object.fromEntries(
  ['library-before', 'library-after', 'library-reduced', 'directory-500'].map((n) => [
    n + '.json',
    readFileSync(resolve(__dirname, '../../distribution/examples/' + n + '.json'), 'utf8'),
  ]),
);
const assets: Assets = {
  html: 'home',
  css: 'css',
  client: 'js',
  icon: 'svg',
  notices: 'license',
  examples,
  video: Buffer.from('abcdefghijklmn').toString('base64'),
  captions: { fr: 'WEBVTT\n\n', en: 'WEBVTT\n\n' },
};
const serve = application(assets, challenge);
const send = (path: string, init?: RequestInit) => serve(new Request(base + path, init));
const post = (path: string, method: string, params?: unknown) =>
  send(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 4, method, params }),
  });
const file = (name: string) => ({
  download_url: base + '/examples/' + name + '.json',
  file_id: 'fixture',
  file_name: name + '.json',
});

test('hosting exposes the exact public paths and no user file server', async () => {
  const health = await send('/health');
  assert.deepEqual(await health.json(), { name: 'humantest', version: VERSION, ok: true });
  const check = '/.well-known/openai-apps-challenge';
  assert.equal(await (await send(check)).text(), challenge);
  assert.equal((await application(assets)(new Request(base + check))).status, 404);
  assert.equal((await application(assets, 'not a token')(new Request(base + check))).status, 404);
  assert.throws(() => application({ ...assets, examples: { 'subdirectory/any.json': '{}' } }));
  for (const path of [
    '/examples/not-here.json',
    '/checkpoint.private.json',
    '/report.json',
    '/private',
    '/mcp/',
  ]) {
    assert.equal((await send(path)).status, 404);
  }
  assert.equal((await send('/examples/library-after.json', { method: 'POST' })).status, 405);
  assert.equal((await send('/api/mcp?value=no')).status, 400);
  const sample = await send('/examples/library-before.json');
  assert.equal(await sample.text(), examples['library-before.json']);
  assert.ok(sample.headers.get('Content-Disposition')?.includes('library-before.json'));
  assert.equal((await send('/examples/library-before.json', { method: 'HEAD' })).body, null);
  assert.equal((await send('/')).headers.get('Content-Security-Policy')?.includes("connect-src 'self'"), true);
});

test('guide, video and notices use explicit or negotiated language and expose no reflected input', async () => {
  for (const path of ['/guide', '/privacy', '/terms', '/demo']) {
    const french = await send(path + '?parameter=private-marker', {
      headers: { 'Accept-Language': 'fr-FR, en;q=0.5' },
    });
    const body = await french.text();
    assert.match(body, /<html lang="fr">/);
    assert.doesNotMatch(body, /private-marker/);
    const english = await send(path + '?lang=en', { headers: { 'Accept-Language': 'fr' } });
    assert.match(await english.text(), /<html lang="en">/);
    assert.equal(english.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(english.headers.get('Cache-Control'), 'no-store');
  }
  assert.match(await (await send('/demo')).text(), /src="\/demo.mp4"/);
  assert.ok((await (await send('/guide?lang=fr')).text()).includes('Exporter le bilan initial (JSON)'));
  assert.ok((await (await send('/guide?lang=en')).text()).includes('Export initial report (JSON)'));
});

test('demo supports browser byte ranges at arbitrary offsets, including the last partial base64 group', async () => {
  assert.match(await (await send('/demo?lang=fr')).text(), /label="Français" default/);
  assert.match((await send('/demo.en.vtt')).headers.get('content-type')!, /^text\/vtt/);
  for (const [range, expected] of [
    ['bytes=0-1', 'ab'],
    ['bytes=2-5', 'cdef'],
    ['bytes=9-', 'jklmn'],
    ['bytes=-3', 'lmn'],
    ['bytes=12-100', 'mn'],
  ]) {
    const r = await send('/demo.mp4', { headers: { range } });
    assert.equal(r.status, 206);
    assert.equal(r.headers.get('content-length'), String(expected.length));
    assert.equal(await r.text(), expected);
  }
  for (const range of ['bytes=14-', 'bytes=-0', 'bytes=10-3']) {
    const r = await send('/demo.mp4', { headers: { range } });
    assert.equal(r.status, 416);
    assert.equal(r.headers.get('content-range'), 'bytes */14');
  }
  const head = await send('/demo.mp4', { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), '14');
  assert.equal(head.body, null);
  assert.equal(await (await send('/demo.mp4')).text(), 'abcdefghijklmn');
});

test('the personal and public MCP paths expose exactly the two closed, read-only tools', async () => {
  for (const path of ['/api/mcp', '/mcp']) {
    const discovery = await post(path, 'server/discover');
    assert.equal(discovery.status, 200);
    const list = await post(path, 'tools/list', {});
    const payload = (await list.json()) as {
      result: {
        tools: { name: string; annotations: Record<string, boolean>; _meta: Record<string, string[]> }[];
      };
    };
    assert.deepEqual(
      payload.result.tools.map((t) => t.name),
      ['audit_save_evidence', 'compare_save_evidence'],
    );
    for (const t of payload.result.tools) {
      assert.equal(t.annotations.readOnlyHint, true);
      assert.equal(t.annotations.destructiveHint, false);
      assert.deepEqual(
        t._meta['openai/fileParams'],
        t.name.startsWith('audit_') ? ['file'] : ['before', 'after'],
      );
    }
    const r = await post(path, 'tools/call', {
      name: 'compare_save_evidence',
      arguments: { before: file('library-before'), after: file('library-after'), sameScenario: true },
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const text = await r.text();
    assert.doesNotMatch(text, /service\.example|library-before|fixture|file_id/);
    assert.equal(JSON.parse(text).result.structuredContent.decision, 'fixed');
    const message = JSON.parse(text).result.content[0].text;
    assert.match(message, /Enter in field/);
    assert.match(message, /Publisher/);
    assert.match(message, /Unverified in request/);
  }
});

test('MCP plain text conveys retry risk and user confirmation, respecting a French locale', async () => {
  const audit = await post('/api/mcp', 'tools/call', {
    name: 'audit_save_evidence',
    arguments: { file: file('directory-500') },
    _meta: { 'openai/locale': 'fr-FR' },
  });
  const message = JSON.parse(await audit.text()).result.content[0].text;
  assert.match(message, /Risque de doublon/);
  assert.match(message, /HTTP 500/);
  const check = await post('/api/mcp', 'tools/call', {
    name: 'compare_save_evidence',
    arguments: { before: file('library-before'), after: file('library-after'), sameScenario: false },
  });
  const comparison = JSON.parse(await check.text()).result.content[0].text;
  assert.match(comparison, /confirm that both reports/);
  assert.doesNotMatch(comparison, /--same-scenario|checkbox/);
});

test('unknown external references and filenames are not reflected in the tool response', async () => {
  const bad = {
    ...file('library-before'),
    download_url: 'https://external.invalid/restricted-url',
    file_name: 'hidden-name.json',
  };
  const response = await post('/api/mcp', 'tools/call', {
    name: 'audit_save_evidence',
    arguments: { file: bad },
  });
  const text = await response.text();
  assert.doesNotMatch(text, /restricted-url|hidden-name|external\.invalid/);
  assert.equal(JSON.parse(text).result.structuredContent.code, 'untrusted-source');
});
