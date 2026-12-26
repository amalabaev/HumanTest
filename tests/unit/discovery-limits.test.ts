import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, parse } from 'node:path';
import { discoverProject } from '../../src/discovery';

async function sandbox(t: TestContext) {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'ht-system-'));
  const root = join(temp, 'site');
  await mkdir(root);
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 3 }));
  const file = async (relative: string, contents: string | Buffer) => {
    const full = join(root, relative);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, contents);
    return full;
  };
  return { temp, root, file };
}

test('refuses selected links, junctions and out-of-project hard links, including a link in a parent directory', async (t) => {
  const { root, temp, file } = await sandbox(t);
  await file('ordinary.js', "fetch('/api/contacts');");
  const outside = join(temp, 'different');
  await mkdir(join(outside, 'child'), { recursive: true });
  const hidden = join(outside, 'child', 'other.ts');
  await writeFile(hidden, "fetch('/api/external-items')");
  const shortcut = join(root, 'another');
  await symlink(outside, shortcut, process.platform === 'win32' ? 'junction' : 'dir');
  await link(hidden, join(root, 'unwanted.ts'));
  if (process.platform !== 'win32') await symlink(hidden, join(root, 'linked.ts'), 'file');
  const result = await discoverProject(root);
  assert.equal(result.scanned, 1);
  assert.deepEqual(
    result.reads.map((r) => r.value),
    ['/api/contacts'],
  );
  for (const selected of [shortcut, join(shortcut, 'child')]) {
    const rejected = await discoverProject(selected);
    assert.equal(rejected.scanned, 0);
    assert.equal(rejected.truncated, true);
  }
});

test('skips secret-bearing names, state dumps, caches, hidden directories and generated sources', async (t) => {
  const { root, file } = await sandbox(t);
  const sensitive = [
    '.env',
    '.env.js',
    '.env.prod.ts',
    'credentials.ts',
    'apiKey.ts',
    'some-password.js',
    'secrets.server.ts',
    'runtime.env.js',
    'authState.json',
    'storage-state.ts',
    'accessToken.js',
    'SESSION.ts',
    'example.pfx.ts',
    'privateKey.ts',
    'id_rsa.js',
    'ServiceAccount.json',
    'src/ssh/login.ts',
    'src/cookie.ts',
    'src/refresh_token.js',
    'src/secret-env/index.ts',
    '.git/client.js',
    'node_modules/x/index.ts',
    'build/index.js',
    'vendor/a.js',
    'dist/index.js',
    'test-results/report.html',
    'coverage/bundle.js',
    'src/__generated__/api.ts',
    '.next/server/pages/index.js',
    'src/runtime.min.js',
    'src/worker.d.ts',
    'src/gen.40aefe001122cafe.js',
    'ignored.json',
    'test.log',
    'cache/spec.ts',
    'screenshots/page.png',
    'src/notes.md',
  ];
  for (const name of sensitive) await file(name, "fetch('/api/forbidden-records')");
  await file('src/home.ts', "fetch('/api/records')");
  const scan = await discoverProject(root);
  assert.equal(scan.scanned, 1);
  assert.equal(scan.truncated, false);
  assert.deepEqual(
    scan.reads.map((r) => r.file),
    ['src/home.ts'],
  );
  assert.ok(!JSON.stringify(scan).includes('forbidden'));
});

test('limits file size and depth while still extracting independent valid files', async (t) => {
  const { root, file } = await sandbox(t);
  await file('enormous.ts', "fetch('/api/too-big-items')" + ' '.repeat(193 * 1024));
  await file('pages/'.repeat(12) + 'ignored.ts', "fetch('/api/too-deep-items')");
  await file('image.js', Buffer.from([0, 1, 2, 3]));
  await file('invalid.ts', Buffer.from([255, 254, 251, 127]));
  await file('broken.ts', "fetch('/api/unsafe-pages'...");
  await file('valid.js', "fetch('/api/healthy-items')");
  const result = await discoverProject(root);
  assert.equal(result.truncated, true);
  assert.deepEqual(
    result.reads.map((row) => row.value),
    ['/api/healthy-items'],
  );
});

test('a large sibling cannot spend the full byte budget before nested app, test and config sources', async (t) => {
  const { root, file } = await sandbox(t);
  const padding = ' '.repeat(190 * 1024);
  for (let i = 0; i < 48; i++) await file('legacy/unrelated-' + i + '.js', padding);
  await file('apps/frontend/playwright.config.ts', "export default {use:{baseURL:'http://localhost:5240'}}");
  await file('apps/frontend/e2e/new.spec.ts', "test('form', async({page})=>page.goto('/tasks/new'))");
  await file('apps/frontend/src/client.ts', "fetch('/api/tasks')");
  const result = await discoverProject(root);
  assert.equal(result.truncated, true);
  assert.equal(result.scanned, 3 + Math.floor((8 * 1024 * 1024) / padding.length));
  assert.deepEqual(
    result.bases.map((h) => h.value),
    ['http://localhost:5240'],
  );
  assert.deepEqual(
    result.pages.map((h) => h.value),
    ['/tasks/new'],
  );
  assert.deepEqual(
    result.reads.map((h) => h.value),
    ['/api/tasks'],
  );
});

test('hint count, scores and order are bounded and deterministic', async (t) => {
  const { root, file } = await sandbox(t);
  await file(
    'api/client.ts',
    Array.from({ length: 80 }, (_, i) => {
      const word = String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
      return 'fetch("/api/' + word + '-orders");';
    }).join('\n'),
  );
  await file('z-last.ts', "fetch('/api/aa-orders')");
  await file('api/z.ts', "fetch('/api/aa-orders')");
  const x = await discoverProject(root),
    y = await discoverProject(root);
  assert.deepEqual(x, y);
  assert.equal(x.truncated, true);
  assert.equal(x.reads.length, 64);
  assert.equal(new Set(x.reads.map((h) => h.value)).size, 64);
  assert.equal(x.reads[0].file, 'api/client.ts');
  assert.equal(x.reads[0].line, 1);
  assert.equal(x.reads[63].line, 64);
  assert.ok(x.reads.every((h) => h.score <= 100 && h.score >= 0));
  await file(
    'ui/e2e/list.spec.ts',
    [
      "import {test} from '@playwright/test';",
      "test('list',async({request})=>{",
      "  await request.get('/api/aa-orders');",
      "  await request.get('/api/newer-orders');",
      '});',
    ].join('\n'),
  );
  const updated = await discoverProject(root);
  assert.equal(updated.reads.length, 64);
  assert.deepEqual(
    updated.reads.slice(0, 2).map((h) => [h.value, h.line]),
    [
      ['/api/aa-orders', 3],
      ['/api/newer-orders', 4],
    ],
  );
  assert.equal(new Set(updated.reads.map((h) => h.value)).size, 64);
});

test('returns no hints or local error details for invalid, missing, network and filesystem roots', async (t) => {
  const { root, file } = await sandbox(t);
  const plainFile = await file('ordinary.ts', "fetch('/api/should-not-appear')");
  const special = [];
  for (const location of [
    'cache',
    'dist',
    '.git/site',
    'node_modules/website',
    '.env.test/web',
    'secrets/project',
  ]) {
    const filename = await file(location + '/ignored.ts', "fetch('/api/should-not-appear')");
    special.push(dirname(filename));
  }
  for (const path of [
    '',
    root + '\0',
    '//not-a-local-project/unknown',
    '\\\\unc.invalid\\share',
    join(root, 'missing'),
    plainFile,
    parse(root).root,
    ...special,
  ]) {
    const result = await discoverProject(path);
    assert.deepEqual(result, { bases: [], pages: [], reads: [], specs: [], scanned: 0, truncated: true });
  }
});

test('static inspection preserves comments and strings as inert text, even when a literal mimics source code', async (t) => {
  const { root, file } = await sandbox(t);
  await file('playwright' + '-'.repeat(66) + '.ts', 'void 1');
  await file(
    'src/docs.html',
    [
      '<!-- <script>fetch("/api/commented-items")</script> -->',
      '<script type="application/json">{"data":"not a script"}</script>',
      '<script src="https://example.invalid/no.js">fetch("/api/remote-items")</script>',
      '<script>const sample = \'<a href="/wrong/add">\';</script>',
      '<!-- a second comment --><a href="/ok/new">Next</a>',
    ].join('\n'),
  );
  const result = await discoverProject(root);
  assert.equal(result.truncated, false);
  assert.deepEqual(result.reads, []);
  assert.deepEqual(
    result.pages.map((h) => [h.value, h.line]),
    [['/ok/new', 5]],
  );
});
