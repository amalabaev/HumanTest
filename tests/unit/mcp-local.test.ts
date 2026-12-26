import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { Client, type Transport } from '@modelcontextprotocol/client';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { chromium } from 'playwright';
import { buildSummary, buildRecheckSummary } from '../../src/cli/summary';
import { makeCheckpoint } from '../../src/core/checkpoint';
import { blankEvidence, summarize } from '../../src/core/decision';
import { type AuditReport, GESTURES, VERSION } from '../../src/core/types';
import { commandTag, discoverForm } from '../../src/form';
import type { Engine, Inspection } from '../../src/mcp/local/engine';
import { createLocal, PrivateStdio } from '../../src/mcp/local';
import {
  configure,
  type Config,
  LocalError,
  readPlan,
  storagePath,
  ttl,
  writeNew,
} from '../../src/mcp/local/state';
import { workflow } from '../../src/mcp/local/workflow';

const target = 'http://127.0.0.1:3410/private-application';
const nonce = 'ca965e278b42';
const marker = 'private-test-marker';

test('fresh pages bind the same submission command across dynamic IDs, counters, nonces and session values', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  // No network access. A loopback document origin lets the form inventory
  // resolve relative actions exactly as it would on a running local app.
  await page.route('**/*', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html>' }),
  );
  await page.goto(target);
  let counter = 0;
  const inspect = async ({
    action = '/items',
    method = 'post',
    name = 'intent',
    value = 'new',
    caption = 'Save',
    operation = 'create',
    override = '',
  } = {}) => {
    const n = String(++counter);
    await page.setContent(
      '<h1>Directory ' +
        n +
        '</h1><form id="dynamic-' +
        n +
        '" method="' +
        method +
        '" action="' +
        action +
        '?nonce=' +
        n +
        '">' +
        '<input type="hidden" name="csrf" value="' +
        n +
        '"><input type="hidden" name="operation" value="' +
        operation +
        '">' +
        '<label>Email<input type="email" id="field-' +
        n +
        '" name="email" required></label>' +
        '<button type="submit" data-testid="primary-' +
        n +
        '" name="' +
        name +
        '" value="' +
        value +
        '" ' +
        override +
        '>' +
        caption +
        ' (' +
        n +
        ')</button></form>',
    );
    const found = await discoverForm(page, { token: n.padStart(12, '0') });
    assert.equal(found.ok, true);
    return commandTag(found.plan);
  };
  const original = await inspect();
  assert.match(original, /^[a-f0-9]{64}$/);
  assert.equal(await inspect(), original);
  for (const change of [
    { action: '/other' },
    { method: 'get' },
    { name: 'command' },
    { caption: 'Add' },
    { value: 'another' },
    { operation: 'another' },
    { override: 'formaction="/alternate"' },
    { override: 'formmethod="get"' },
  ])
    assert.notEqual(await inspect(change), original);
});

async function sandbox(t: TestContext) {
  const tmp = await realpath(tmpdir());
  const root = await mkdtemp(join(tmp, 'ht-local-'));
  t.after(async () => {
    assert.equal(dirname(root), tmp);
    await rm(root, { force: true, recursive: true });
  });
  const project = join(root, 'app');
  const home = join(root, 'server');
  await mkdir(project);
  const config = (...flags: string[]) => configure(['--project', project, ...flags], home);
  return { root, project, home, config };
}

function expectCode(code: LocalError['code']) {
  return (error: unknown) => error instanceof LocalError && error.code === code;
}

function fakeEngine() {
  const calls = { visits: 0, launches: 0, reads: [] as boolean[] };
  const app = { target, projectReads: ['/private-collection'] };
  const form: Inspection = {
    command: 'ab'.repeat(32),
    available: true,
    fields: [{ kind: 'title', distinctive: true }],
    gestures: [...GESTURES],
    reads: [{ channel: 'rest', origin: 'project', linked: true }],
    blocked: 0,
  };
  const engine: Engine = {
    async resolve() {
      return app;
    },
    async preview() {
      calls.visits++;
      return form;
    },
    async launch(_target, _gestures, _files, command) {
      assert.equal(command, form.command);
      calls.launches++;
      return process.pid;
    },
    async recheck(_target, _files, sqlite) {
      calls.reads.push(sqlite);
      return buildRecheckSummary({
        schema: 'humantest/recheck-v1',
        language: 'en',
        version: VERSION,
        status: 'partial',
        attempts: 8,
        reads: 0,
        results: [],
        elapsedMs: 10,
        initialAt: new Date().toISOString(),
        generatedAt: new Date().toISOString(),
        ...(sqlite ? { lookup: true } : {}),
      });
    },
  };
  return { engine, calls, app, form };
}

async function planId(checks: ReturnType<typeof workflow>) {
  const result = await checks.plan();
  assert.ok('planId' in result);
  assert.match(result.planId, /^plan_[a-f0-9]{32}$/);
  return result.planId;
}

async function finish(config: Config, id: string, name: string, probes: boolean) {
  const files = storagePath(config, id.slice(4));
  const report = JSON.parse(
    await readFile(join(__dirname, '../fixtures/review', name + '.json'), 'utf8'),
  ) as AuditReport;
  report.runs[0].kind = 'local';
  report.runs[0].label = 'local';
  report.version = VERSION;
  const anchor = { gesture: 'click' as const, repeat: 1, nonce, intent: 'b'.repeat(64) };
  const saved = makeCheckpoint(
    target,
    report.generatedAt,
    8,
    probes
      ? [{ ...anchor, level: 'html', origin: 'page', branch: 'b'.repeat(64), identities: [], path: '/items' }]
      : [],
    [{ ...anchor, prior: 'confirmed' }],
  );
  await mkdir(files.check, { mode: 0o700 });
  await writeNew(join(files.check, 'report.json'), report);
  await writeNew(join(files.check, 'checkpoint.private.json'), saved);
  await writeNew(join(files.claim, 'summary.json'), buildSummary(report, saved.probes.length, 1));
  return files;
}

test('local configuration refuses unsafe scopes, duplicated grants, overlapping state and links', async (t) => {
  const { project, home, root } = await sandbox(t);
  for (const args of [
    ['--url', 'https://example.com'],
    ['--url', 'http://127.1/'],
    ['--url', 'http://localhost/delete'],
    ['--url', 'http://localhost/form?token=value'],
    ['--url', target, '--allow-test-sqlite'],
    ['--project', project, '--allow-test-data', '--allow-test-data'],
    ['--command', 'check'],
    ['--project', '//server/share'],
    ['--project', project, '--', '--allow-test-data'],
    ['--project', project, '--url', target, '--url', target],
  ])
    await assert.rejects(configure(args, home), expectCode('bad-config'));
  for (const bad of [project, join(project, 'private'), root])
    await assert.rejects(configure(['--project', project], bad), expectCode('bad-storage'));
  const alias = join(root, 'alias');
  await symlink(project, alias, 'junction');
  await assert.rejects(configure(['--project', alias], home), expectCode('bad-config'));
  await assert.rejects(configure(['--url', target], join(alias, 'server')), expectCode('bad-storage'));
  const urlOnly = await configure(['--url', target], home);
  assert.equal(urlOnly.project, undefined);
  assert.equal(urlOnly.allowWrites, false);
  assert.equal(urlOnly.allowSqlite, false);
});

test('a local preview grants no writes or database reads and binds project, target and form', async (t) => {
  const { config, project, root } = await sandbox(t);
  const { engine, calls, app, form } = fakeEngine();
  const readonly = workflow(await config(), engine);
  const id = await planId(readonly);
  const runId = id.replace('plan_', 'run_');
  await assert.rejects(readonly.start(id), expectCode('writes-disabled'));
  await assert.rejects(readonly.recheck(runId, true), expectCode('sqlite-disabled'));
  await assert.rejects(readonly.get(runId), expectCode('unknown-run'));
  const scope = workflow(await config('--url', target, '--allow-test-data'), engine);
  await assert.rejects(scope.start(id), expectCode('scope-changed'));
  const writes = workflow(await config('--allow-test-data'), engine);
  app.target += '-other';
  await assert.rejects(writes.start(id), expectCode('scope-changed'));
  assert.equal(calls.visits, 1);
  app.target = target;
  app.projectReads.push('/new');
  await assert.rejects(writes.start(id), expectCode('plan-changed'));
  app.projectReads.pop();
  form.command = 'cd'.repeat(32);
  await assert.rejects(writes.start(id), expectCode('plan-changed'));
  form.fields[0].kind = 'email';
  form.command = 'ab'.repeat(32);
  await assert.rejects(writes.start(id), expectCode('plan-changed'));
  form.available = false;
  form.reason = 'sensitive-action';
  assert.ok(!('planId' in (await readonly.plan())));
  await assert.rejects(writes.start(id), expectCode('plan-changed'));
  await rename(project, join(root, 'old-app'));
  await mkdir(project);
  await assert.rejects(writes.start(id), expectCode('scope-changed'));
  assert.equal(calls.launches, 0);
});

test('expired plans and cancelled previews never reserve a campaign', async (t) => {
  const { config } = await sandbox(t);
  const c = await config('--allow-test-data');
  const { engine, calls } = fakeEngine();
  const checks = workflow(c, engine);
  const id = await planId(checks);
  const token = id.slice(5);
  const plan = await readPlan(c, token, 'plan');
  const file = join(storagePath(c, token).folder, 'plan.json');
  for (const issued of [Date.now() - ttl, Date.now() + ttl]) {
    await writeFile(file, JSON.stringify({ ...plan, issued }));
    await assert.rejects(checks.start(id), expectCode('plan-expired'));
  }
  await writeFile(file, JSON.stringify(plan));
  await assert.rejects(checks.start(id, AbortSignal.abort()));
  assert.equal(calls.launches, 0);
  assert.equal((await checks.start(id)).status, 'running');
  assert.equal(calls.launches, 1);
  await writeFile(file, JSON.stringify({ ...plan, issued: Date.now() - ttl }));
  assert.equal((await checks.start(id)).status, 'running');
  assert.equal(calls.launches, 1);
});

test('a copied, linked, missing or malformed plan cannot grant a fresh campaign', async (t) => {
  const { config } = await sandbox(t);
  const c = await config('--allow-test-data');
  const { engine, calls } = fakeEngine();
  const checks = workflow(c, engine);
  const token = (await planId(checks)).slice(5);
  const file = join(storagePath(c, token).folder, 'plan.json');
  const original = await readFile(file, 'utf8');
  for (const value of [target, 'private-collection', c.project!, 'ab'.repeat(32)])
    assert.equal(original.includes(value), false);
  const copy = '1'.repeat(32),
    linked = '2'.repeat(32),
    unknown = '3'.repeat(32);
  await assert.rejects(checks.start('plan_' + unknown), expectCode('unknown-plan'));
  await assert.rejects(checks.get('run_' + unknown), expectCode('unknown-run'));
  await assert.rejects(checks.start('plan_../' + unknown), expectCode('invalid-input'));
  const copyDir = storagePath(c, copy).folder;
  await mkdir(copyDir, { mode: 0o700 });
  await writeNew(join(copyDir, 'plan.json'), JSON.parse(original));
  await assert.rejects(checks.start('plan_' + copy), expectCode('scope-changed'));
  await writeFile(join(copyDir, 'plan.json'), '{"scope":"duplicate","scope":"key"}');
  await assert.rejects(checks.start('plan_' + copy), expectCode('bad-storage'));
  const linkedDir = storagePath(c, linked).folder;
  await mkdir(linkedDir, { mode: 0o700 });
  await link(file, join(linkedDir, 'plan.json'));
  await assert.rejects(checks.start('plan_' + linked), expectCode('bad-storage'));
  await assert.rejects(checks.start('plan_' + token), expectCode('bad-storage'));
  assert.equal(calls.launches, 0);
  assert.equal(calls.visits, 1);
});

test('simultaneous starts share one durable reservation and an interrupted worker never resubmits', async (t) => {
  const { config } = await sandbox(t);
  const c = await config('--allow-test-data');
  const { engine, calls } = fakeEngine();
  const id = await planId(workflow(c, engine));
  const runs = await Promise.all(Array.from({ length: 8 }, () => workflow(c, engine).start(id)));
  assert.equal(calls.launches, 1);
  const runId = runs[0].runId;
  assert.ok(runs.every((r) => r.runId === runId && r.status === 'running'));
  await assert.rejects(workflow(c, engine).recheck(runId), expectCode('not-ready'));
  const files = storagePath(c, runId.slice(4));
  await writeFile(join(files.claim, 'owner.json'), JSON.stringify({ pid: 0, started: Date.now() }));
  const again = workflow(await config('--allow-test-data'), engine);
  assert.deepEqual(await again.get(runId), { runId, status: 'uncertain' });
  assert.deepEqual(await again.start(id), { runId, status: 'uncertain' });
  assert.equal(calls.launches, 1);
  engine.launch = async () => {
    calls.launches++;
    throw new Error(marker);
  };
  const next = await planId(again);
  for (let i = 0; i < 2; i++) assert.equal((await again.start(next)).status, 'uncertain');
  assert.equal(calls.launches, 2);
});

for (const [fixture, status] of [
  ['library-after', 'pass'],
  ['library-before', 'issues'],
  ['directory-500', 'partial'],
] as const)
  test('completed ' + status + ' survives reconnect and supports a first SQLite lookup', async (t) => {
    const { config } = await sandbox(t);
    const c = await config('--allow-test-data');
    const { engine, calls } = fakeEngine();
    const writer = workflow(c, engine);
    const id = await planId(writer);
    const { runId } = await writer.start(id);
    const probes = status !== 'partial';
    const files = await finish(c, runId, fixture, probes);
    const reader = workflow(await config('--allow-test-sqlite'), engine);
    const result = await reader.get(runId);
    assert.equal(result.status, 'completed');
    assert.equal(result.summary.status, status);
    assert.equal(JSON.stringify(result).includes(nonce), false);
    assert.deepEqual(await writer.start(id), result);
    await assert.rejects(reader.start(id), expectCode('writes-disabled'));
    await assert.rejects(writer.recheck(runId, true), expectCode('sqlite-disabled'));
    if (probes) assert.equal((await reader.recheck(runId)).sqlite, false);
    else await assert.rejects(reader.recheck(runId), expectCode('no-markers'));
    assert.equal((await reader.recheck(runId, true)).summary.lookup, true);
    assert.deepEqual(calls.reads, probes ? [false, true] : [true]);
    assert.deepEqual(await reader.get(runId), result);
    // Failed, tampered or incomplete stdout must not be echoed or replayed.
    await writeFile(join(files.claim, 'owner.json'), JSON.stringify({ pid: 0, started: Date.now() }));
    const checkpoint = join(files.check, 'checkpoint.private.json');
    const original = await readFile(checkpoint, 'utf8');
    await writeFile(checkpoint, JSON.stringify({ ...JSON.parse(original), targetTag: 'a'.repeat(64) }));
    assert.deepEqual(await reader.get(runId), { runId, status: 'uncertain' });
    await assert.rejects(reader.recheck(runId, true), expectCode('not-ready'));
    await writeFile(checkpoint, original);
    assert.deepEqual(await reader.get(runId), result);
    await writeFile(join(files.claim, 'summary.json'), JSON.stringify({ ok: false, private: marker }));
    assert.deepEqual(await writer.start(id), { runId, status: 'uncertain' });
    await assert.rejects(reader.recheck(runId, true), expectCode('not-ready'));
    assert.equal(calls.launches, 1);
  });

async function toolClient(t: TestContext, mode: 'auto' | 'legacy', selected: Config, engine: Engine) {
  const input = new PassThrough(),
    output = new PassThrough();
  const server = serveStdio(() => createLocal(selected, engine), {
    transport: new PrivateStdio(input, output),
  });
  const transport: Transport = {
    async start() {},
    async close() {
      input.end();
    },
    async send(message) {
      input.write(JSON.stringify(message) + '\n');
    },
  };
  const lines = createInterface({ input: output });
  lines.on('line', (line) => transport.onmessage?.(JSON.parse(line)));
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode }, logger: {} });
  t.after(async () => {
    await client.close();
    await server.close();
    lines.close();
  });
  await client.connect(transport);
  return client;
}

for (const mode of ['auto', 'legacy'] as const)
  test('in-memory stdio ' + mode + ' rejects unexpected inputs without reflecting private data', async (t) => {
    const { config, project } = await sandbox(t);
    const { engine, calls } = fakeEngine();
    const selected = await config();
    const client = await toolClient(t, mode, selected, engine);
    const list = await client.listTools();
    assert.deepEqual(
      list.tools.map((t) => t.name),
      ['plan_form_check', 'start_form_check', 'get_check_result', 'recheck_records'],
    );
    for (const tool of list.tools) assert.equal(tool.inputSchema.additionalProperties, false);
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await client.callTool({ name, arguments: args });
      for (const value of [target, project, nonce, marker, 'private-collection', 'ab'.repeat(32)])
        assert.ok(!JSON.stringify(result).includes(value));
      return result;
    };
    const plan = (await call('plan_form_check', {})).structuredContent as Record<string, unknown>;
    assert.equal(plan.attempts, 8);
    assert.equal(plan.canWrite, false);
    assert.deepEqual(plan.fields, ['title']);
    assert.deepEqual((await call('start_form_check', { planId: plan.planId })).structuredContent, {
      code: 'writes-disabled',
    });
    for (const [name, args] of [
      ['plan_form_check', { [marker]: true }],
      ['plan_form_check', { url: target }],
      ['start_form_check', { planId: plan.planId, allowTestData: true }],
      ['get_check_result', { runId: 'run_../' + marker }],
      ['recheck_records', { runId: 'run_' + 'a'.repeat(32), sql: marker }],
      ['recheck_records', { runId: 'run_' + 'a'.repeat(32), sqlite: 'yes' }],
    ] as const) {
      const error = await call(name, args);
      assert.equal(error.isError, true);
      assert.deepEqual(error.structuredContent, { code: 'invalid-input' });
    }
    engine.preview = async () => {
      throw new Error(marker);
    };
    assert.deepEqual((await call('plan_form_check', {})).structuredContent, { code: 'local-error' });
    assert.equal(calls.launches, 0);
    assert.equal(calls.visits, 1);
  });

async function finishChanged(config: Config, id: string) {
  const files = storagePath(config, id.slice(4));
  const result = summarize('click', [
    {
      gesture: 'click',
      repeat: 1,
      outcome: 'skipped',
      reasons: ['changed-form'],
      evidence: blankEvidence(),
      signals: { submissions: 0, writes: 0, accepted: 0, rejected: 0, failed: 0, readAttempts: 0, blocked: 0 },
      elapsedMs: 10,
      observedMs: 0,
      firstSeenMs: null,
    },
  ]);
  const report: AuditReport = {
    schema: 'humantest/v1',
    version: VERSION,
    language: 'en',
    chromium: '150.0',
    generatedAt: new Date().toISOString(),
    elapsedMs: 20,
    settings: { gestures: [...GESTURES], repetitions: 2, observationMs: 3200, settleMs: 640, fullWindow: true },
    runs: [{ kind: 'local', label: 'local', results: [result], status: 'partial', elapsedMs: 15 }],
  };
  await mkdir(files.check, { mode: 0o700 });
  await writeNew(join(files.check, 'report.json'), report);
  await writeNew(
    join(files.check, 'checkpoint.private.json'),
    makeCheckpoint(target, report.generatedAt, 1, []),
  );
  await writeNew(join(files.claim, 'summary.json'), buildSummary(report, 0, 0));
}

for (const mode of ['auto', 'legacy'] as const)
  test(
    'local stdio ' + mode + ' localizes each response without changing evidence or reflecting locale data',
    async (t) => {
      const { config, project } = await sandbox(t);
      const { engine, calls } = fakeEngine();
      const selected = await config('--allow-test-data');
      const client = await toolClient(t, mode, selected, engine);
      const call = async (name: string, args: Record<string, unknown>, locale?: string) => {
        const response = await client.callTool({
          name,
          arguments: args,
          ...(locale ? { _meta: { 'openai/locale': locale } } : {}),
        });
        for (const secret of [target, project, marker, nonce, 'private-collection', 'ab'.repeat(32)])
          assert.ok(!JSON.stringify(response).includes(secret));
        assert.ok(Array.isArray(response.content) && response.content[0]?.type === 'text');
        return {
          text: response.content[0].text as string,
          data: response.structuredContent as Record<string, unknown>,
        };
      };
      const plan = await call('plan_form_check', {}, 'fr-FR');
      assert.match(plan.text, /8 essais prévus/);
      assert.match(plan.text, /Entrée sur le bouton/);
      assert.match(plan.text, /Titre/);
      assert.deepEqual(plan.data.fields, ['title']);
      const noLocale = await call('plan_form_check', {});
      assert.match(noLocale.text, /8 planned attempts/);
      const args = { planId: plan.data.planId };
      const start = await call('start_form_check', args, 'fr');
      assert.match(start.text, /en cours/);
      const again = await call('start_form_check', args, 'en');
      assert.match(again.text, /is running/);
      assert.deepEqual(start.data, again.data);
      assert.equal(calls.launches, 1);
      const runId = start.data.runId as string;
      await finish(selected, runId, 'directory-500', true);
      const french = await call('get_check_result', { runId }, 'fr-FR');
      const english = await call('get_check_result', { runId }, 'en');
      assert.equal(french.data.status, 'completed');
      assert.deepEqual(french.data, english.data);
      assert.match(french.text, /partiel/);
      assert.match(english.text, /partial/);
      assert.match(french.text, /doublon/);
      assert.match(english.text, /duplicate/);
      for (const item of [french, english]) assert.match(item.text, /HTTP 500/);
      const read = await call('recheck_records', { runId }, 'fr-CA');
      const web = await call('recheck_records', { runId }, 'en');
      assert.match(read.text, /relecture web/);
      assert.match(read.text, /n’a pas été renvoyé/);
      assert.match(web.text, /web readback/);
      assert.match(web.text, /No form was submitted/);
      assert.deepEqual(read.data, web.data);
      const errFr = await call('recheck_records', { runId, sqlite: true }, 'fr-FR');
      const errEn = await call('recheck_records', { runId, sqlite: true }, 'en');
      assert.deepEqual(errFr.data, { code: 'sqlite-disabled' });
      assert.deepEqual(errFr.data, errEn.data);
      assert.match(errFr.text, /projet autorisé/);
      assert.match(errEn.text, /authorized project/);
      const changedId = (await call('start_form_check', { planId: noLocale.data.planId }, 'en')).data
        .runId as string;
      await finishChanged(selected, changedId);
      const changedFr = await call('get_check_result', { runId: changedId }, 'fr-' + marker);
      const changedEn = await call('get_check_result', { runId: changedId }, 'french');
      assert.deepEqual(changedFr.data, changedEn.data);
      assert.match(changedFr.text, /changed-form.*arrêté/);
      assert.match(changedEn.text, /changed-form.*stopped/);
      assert.deepEqual((await call('get_check_result', { runId, [marker]: true }, 'fr-FR')).data, {
        code: 'invalid-input',
      });
    },
  );

test('localized SQLite readback preserves repeated field positions and the original uncertain write', async (t) => {
  const { config } = await sandbox(t);
  const { engine, form } = fakeEngine();
  const c = await config('--allow-test-data');
  const writer = workflow(c, engine);
  const { runId } = await writer.start(await planId(writer));
  await finish(c, runId, 'directory-500', false);
  engine.recheck = async (_target, _files, sqlite) => {
    assert.ok(sqlite);
    const at = new Date().toISOString();
    return buildRecheckSummary({
      schema: 'humantest/recheck-v1',
      language: 'en',
      version: VERSION,
      lookup: true,
      status: 'issues',
      attempts: 8,
      reads: 4,
      generatedAt: at,
      initialAt: at,
      elapsedMs: 10,
      results: [
        {
          gesture: 'click',
          repeat: 1,
          level: 'sqlite',
          outcome: 'found',
          prior: 'inconclusive',
          count: 1,
          stableReads: 2,
          fields: [],
        },
        {
          gesture: 'type',
          repeat: 1,
          level: 'sqlite',
          outcome: 'changed',
          prior: 'observed',
          count: 1,
          stableReads: 2,
          fields: [
            { kind: 'city', key: 'f1', state: 'equal' },
            { kind: 'city', key: 'f2', state: 'different' },
          ],
        },
      ],
    });
  };
  const client = await toolClient(t, 'auto', await config('--allow-test-sqlite'), engine);
  const read = async (locale: string) =>
    client.callTool({
      name: 'recheck_records',
      arguments: { runId, sqlite: true },
      _meta: { 'openai/locale': locale },
    });
  const [fr, en] = await Promise.all([read('fr-FR'), read('en')]);
  assert.deepEqual(fr.structuredContent, en.structuredContent);
  assert.match(JSON.stringify(fr.content), /consultation SQLite.*doublon.*Ville#2/);
  assert.match(JSON.stringify(en.content), /SQLite lookup.*duplicate.*city#2/);
  form.available = false;
  form.reason = 'no-form';
  const unavailable = await client.callTool({
    name: 'plan_form_check',
    arguments: {},
    _meta: { 'openai/locale': 'fr-FR' },
  });
  assert.match(JSON.stringify(unavailable.content), /Aucun formulaire compatible/);
  const disabled = await client.callTool({
    name: 'start_form_check',
    arguments: { planId: runId.replace('run_', 'plan_') },
    _meta: { 'openai/locale': 'fr-FR' },
  });
  assert.deepEqual(disabled.structuredContent, { code: 'writes-disabled' });
  assert.match(JSON.stringify(disabled.content), /écriture de données de test est désactivée/);
});
