import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, parse, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { Client, ProtocolError, ProtocolErrorCode } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { PW } from '../../src/cli/runtime';
import { decodeCheckpoint } from '../../src/core/checkpoint';
import { html, json, local } from './local';

const root = resolve(__dirname, '../..');

/** Exercise a real installation with no project node_modules or global MCP state. */
export async function localInstallation(t: TestContext) {
  const base = await mkdtemp(join(await realpath(tmpdir()), 'ht mcp é-'));
  const project = join(base, 'directory');
  const home = join(base, 'profile');
  const cache = join(base, 'runtime');
  const state = join(base, 'state');
  const binary = join(base, 'bin', 'mcp-local.cjs');
  const clients = new Set<Client>();
  const transcript: string[] = [];
  t.after(async () => {
    try {
      for (const client of clients) await client.close();
    } finally {
      await rm(base, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  await mkdir(project);
  await mkdir(home);
  await mkdir(join(base, 'bin'));
  for (const name of ['humantest.cjs', 'THIRD-PARTY.txt'])
    await cp(join(root, 'skills/humantest/scripts', name), join(base, 'bin', name));
  await cp(
    join(root, 'node_modules/playwright-core'),
    join(cache, 'playwright-' + PW, 'node_modules/playwright-core'),
    { recursive: true },
  );
  await build({
    entryPoints: [join(root, 'src/mcp/local/index.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    minify: true,
    outfile: binary,
  });
  // Preserve only the path of the read-only browser installation. In particular
  // an ignored HUMANTEST_MCP_HOME must still fall back to a disposable profile.
  const browsers = chromium.executablePath().replace(/[\\/]chromium-\d+[\\/].*$/, '');
  const drive = parse(home).root.slice(0, -1);
  const env = {
    HOME: home,
    USERPROFILE: home,
    ...(process.platform === 'win32' ? { HOMEDRIVE: drive, HOMEPATH: home.slice(drive.length) } : {}),
    LOCALAPPDATA: home,
    APPDATA: home,
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    HUMANTEST_HOME: cache,
    HUMANTEST_MCP_HOME: state,
    PLAYWRIGHT_BROWSERS_PATH: browsers,
  };
  async function connect(mode: 'auto' | 'legacy', ...options: string[]) {
    const client = new Client(
      { name: 'humantest-integration', version: '1.0.0' },
      { versionNegotiation: { mode }, logger: {} },
    );
    clients.add(client);
    const transport = new StdioClientTransport({
      cwd: base,
      command: process.execPath,
      args: [binary, '--project', project, ...options],
      env,
      stderr: 'pipe',
    });
    // Inspect the full JSON-RPC envelope as well as stderr, including errors.
    let stderr = '';
    transport.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    transport.onmessage = (message) => transcript.push(JSON.stringify(message));
    transport.onerror = (error) => transcript.push(error.message);
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), mode === 'legacy' ? '2025-11-25' : '2026-07-28');
    const list = await client.listTools();
    assert.deepEqual(
      Object.fromEntries(
        list.tools.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties ?? {}).sort()]),
      ),
      {
        get_check_result: ['runId'],
        plan_form_check: [],
        recheck_records: ['runId', 'sqlite'],
        start_form_check: ['planId'],
      },
    );
    for (const tool of list.tools) assert.equal(tool.inputSchema.additionalProperties, false, tool.name);
    const call = async (name: string, args: Record<string, unknown> = {}, expectedError = false) => {
      const reply = await client.callTool({ name, arguments: args });
      assert.ok(
        reply.structuredContent &&
          typeof reply.structuredContent === 'object' &&
          !Array.isArray(reply.structuredContent),
        'Structured result missing from ' + name,
      );
      const data = reply.structuredContent as Record<string, unknown>;
      assert.equal(
        !!reply.isError,
        expectedError,
        name + ' returned ' + (data.code ?? data.status ?? 'no status'),
      );
      return data;
    };
    const invalid = async (name: string, args: Record<string, unknown>) => {
      try {
        const reply = await client.callTool({ name, arguments: args });
        assert.equal(reply.isError, true);
      } catch (error) {
        if (!(error instanceof ProtocolError)) throw error;
        assert.equal(error.code, ProtocolErrorCode.InvalidParams);
      }
    };
    const close = async () => {
      await client.close();
      transcript.push(stderr);
      clients.delete(client);
    };
    async function completed(runId: string) {
      const deadline = Date.now() + 110_000;
      let result = await call('get_check_result', { runId });
      while (result.status === 'running' && Date.now() < deadline) {
        await pause(1_000);
        result = await call('get_check_result', { runId });
      }
      assert.equal(result.status, 'completed');
      assert.equal(result.runId, runId);
      return result;
    }
    return { call, close, invalid, completed };
  }
  async function assertPrivate(values: string[], expectedCheckpoints = 0) {
    assert.ok(!(await readdir(home)).includes('.humantest'));
    assert.deepEqual((await readdir(project)).sort(), ['people.test.sqlite', 'playwright.config.ts']);
    const checkpoints = (await readdir(state, { recursive: true })).filter((name) =>
      name.endsWith('checkpoint.private.json'),
    );
    assert.equal(checkpoints.length, expectedCheckpoints);
    const secrets = [basename(base), encodeURIComponent(basename(base)), 'checkpoint.private.json', ...values];
    for (const file of checkpoints) {
      const checkpoint = decodeCheckpoint(await readFile(join(state, file), 'utf8'));
      for (const anchor of [...checkpoint.probes, ...(checkpoint.markers ?? [])])
        secrets.push(anchor.nonce, anchor.intent);
    }
    const wire = transcript.join('\n');
    assert.ok(wire.includes('plan_form_check') && wire.includes('"structuredContent"'));
    assert.ok(!/[a-f0-9]{64}/i.test(wire), 'Private form or checkpoint digest on MCP channel');
    for (const secret of secrets) {
      assert.ok(
        !wire.includes(secret) && !wire.includes(JSON.stringify(secret).slice(1, -1)),
        'Unexpected private data on MCP channel',
      );
    }
  }
  return { project, connect, assertPrivate };
}

type FormVariant =
  | 'original'
  | 'field'
  | 'form-action'
  | 'button-action'
  | 'button-name'
  | 'button-text'
  | 'on-input';

/** Two defects in a test-only directory. The API deliberately hides the city. */
export async function directory(project: string, select?: (visit: number, writes: number) => FormVariant) {
  const db = new DatabaseSync(join(project, 'people.test.sqlite'));
  db.exec('CREATE TABLE people(id INTEGER PRIMARY KEY, name TEXT, email TEXT, city TEXT)');
  const insert = db.prepare('INSERT INTO people(name,email,city) VALUES(?,?,?)');
  insert.run('Initial', 'initial@example.test', 'Lyon');
  const writes: Array<{ gesture: string; email: string; name: string; city: string }> = [];
  const visits: FormVariant[] = [];
  let variant: FormVariant = 'original';
  const changeForm = (next: FormVariant) => {
    variant = next;
  };
  const app = await local((req, res, url, body) => {
    res.setHeader('Cache-Control', 'no-store');
    if (url.pathname === '/' && req.method === 'GET') {
      const shown = select?.(visits.length + 1, writes.length) ?? variant;
      visits.push(shown);
      const action = shown === 'form-action' ? '/api/contacts' : '/api/people';
      const override = shown === 'button-action' ? 'formaction="/api/contacts"' : '';
      const name = shown === 'button-name' ? 'save-person' : 'add-person';
      const text = shown === 'button-text' ? 'Save person' : 'Add person';
      return html(
        res,
        `
      <form method="post" action="${action}">
        <label>Name<input required name="name"></label>
        <label>Email<input type="email" required name="email"></label>
        <label>City<input required name="city"></label>
        ${shown === 'field' ? '<label>Phone<input name="phone" required type="tel"></label>' : ''}
        <button type="submit" name="${name}" ${override}>${text}</button>
      </form>
      <script>
        const form=document.querySelector('form');
        let keyboard='', edits=0;
        form.onkeydown = event => {
          if(event.key==='Enter') keyboard=event.target.tagName==='BUTTON'?'enter-button':'enter-field';
        };
        form.elements.city.oninput=()=>edits++;
        ${shown === 'on-input' ? "form.addEventListener('input',()=>{form.action='/api/contacts'},{once:true});" : ''}
        fetch('/api/people').then(r=>r.json());
        form.onsubmit = event => {
          event.preventDefault();
          const target=event.submitter?.getAttribute('formaction')||form.action;
          fetch(target,{method:'POST',body:JSON.stringify(Object.fromEntries(new FormData(form))),
            headers:{'Content-Type':'application/json','X-Gesture':keyboard||(edits>1?'type':'click')}});
        };
      </script>`,
      );
    }
    if (url.pathname !== '/api/people' && url.pathname !== '/api/contacts') return;
    if (req.method === 'GET')
      return json(res, db.prepare('SELECT id,name,email FROM people ORDER BY id').all());
    if (req.method !== 'POST') return;
    const { name, email, city } = JSON.parse(body);
    const gesture = String(req.headers['x-gesture']);
    writes.push({ gesture, name, email, city });
    insert.run(name, email, gesture === 'type' ? (city === 'Paris' ? 'Arles' : 'Paris') : city);
    res.writeHead(gesture === 'enter-button' ? 500 : 204).end();
  });
  const rows = () => db.prepare('SELECT * FROM people ORDER BY id').all();
  const close = async () => {
    try {
      await app.close();
    } finally {
      db.close();
    }
  };
  const chooseOrigin = (origin: string) =>
    writeFile(
      join(project, 'playwright.config.ts'),
      'export default {use:{baseURL:' + JSON.stringify(origin) + '}}',
    );
  try {
    await chooseOrigin(app.origin);
    return { ...app, close, rows, writes, visits, changeForm, chooseOrigin };
  } catch (error) {
    await close();
    throw error;
  }
}
