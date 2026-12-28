'use strict';

// Optional end-to-end test with the upstream MCPB config resolver and the
// existing disposable SQLite fixture. See README.md for the isolated CLI install.
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { join, sep } = require('node:path');
const { mkdirSync, readFileSync } = require('node:fs');
const { setTimeout: pause } = require('node:timers/promises');
const { Client } = require('@modelcontextprotocol/client');
const { StdioClientTransport } = require('@modelcontextprotocol/client/stdio');
const { directory } = require('../../tests/helpers/mcp-local.ts');
const requireCli = createRequire(join(__dirname, '../../artifacts/registry/validate/check.cjs'));
const { getMcpConfigForManifest, validateManifest } = requireCli('@anthropic-ai/mcpb/node');

async function check(base) {
  const extensionPath = join(base, 'extracted');
  const json = join(extensionPath, 'manifest.json');
  assert.equal(validateManifest(json), true);
  const manifest = JSON.parse(readFileSync(json, 'utf8'));
  const project = join(base, 'test $& é');
  mkdirSync(project);
  const config = (userConfig) =>
    getMcpConfigForManifest({ manifest, extensionPath, userConfig, systemDirs: {}, pathSeparator: sep });
  assert.equal(await config({}), undefined);
  const preview = await config({ project });
  assert.deepEqual(preview.args.slice(1), [project, 'auto', 'false', 'false']);
  const app = await directory(project);
  async function session(mode, options, action) {
    const client = new Client({ name: 'mcpb-demo', version: '1.0.0' }, { versionNegotiation: { mode } });
    const { command, args } = await config({ project, ...options });
    const transport = new StdioClientTransport({
      cwd: base,
      command,
      args,
      env: {
        HUMANTEST_MCP_HOME: join(base, 'state'),
        ...(process.env.HUMANTEST_HOME ? { HUMANTEST_HOME: process.env.HUMANTEST_HOME } : {}),
        ...(process.env.PLAYWRIGHT_BROWSERS_PATH
          ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH }
          : {}),
      },
      stderr: 'inherit',
    });
    try {
      await client.connect(transport);
      assert.equal(client.getNegotiatedProtocolVersion(), mode === 'auto' ? '2026-07-28' : '2025-11-25');
      const names = (list) => list.tools.map((tool) => tool.name).sort();
      assert.deepEqual(names(await client.listTools()), names(manifest));
      await action(async (name, args = {}, failure) => {
        const reply = await client.callTool({ name, arguments: args });
        const data = reply.structuredContent;
        assert.ok(data);
        assert.equal(!!reply.isError, !!failure, name + ' failed: ' + data.code);
        if (failure) assert.equal(data.code, failure);
        return data;
      });
    } finally {
      await client.close();
    }
  }

  try {
    await session('legacy', {}, async (call) => {
      const plan = await call('plan_form_check');
      assert.equal(plan.available, true);
      assert.equal(plan.canWrite, false);
      assert.equal(plan.canReadSqlite, false);
      await call('start_form_check', { planId: plan.planId }, 'writes-disabled');
      assert.equal(app.writes.length, 0);
    });
    let runId;
    const url = app.origin + '/';
    await session('auto', { url, allow_test_data: true }, async (call) => {
      const plan = await call('plan_form_check');
      assert.equal(plan.canWrite, true);
      assert.equal(plan.canReadSqlite, false);
      assert.equal(plan.attempts, 8);
      const launch = await call('start_form_check', { planId: plan.planId });
      runId = launch.runId;
      const deadline = Date.now() + 110000;
      let result;
      do {
        await pause(1000);
        result = await call('get_check_result', { runId });
      } while (result.status === 'running' && Date.now() < deadline);
      assert.equal(result.status, 'completed');
      assert.equal(result.summary.attempts, 8);
      assert.equal(app.writes.length, 8);
      await call('recheck_records', { runId, sqlite: true }, 'sqlite-disabled');
    });
    await session('auto', { url, allow_test_sqlite: true }, async (call) => {
      const { summary } = await call('recheck_records', { runId, sqlite: true });
      assert.equal(summary.visible, 8);
      assert.equal(summary.found, 6);
      assert.equal(app.writes.length, 8);
      assert.equal(app.rows().length, 9); // 1 seed plus the 8 submissions.
    });
    console.log('MCPB passed both protocol versions, 8 submissions, 6 matches, 0 resubmissions.');
  } finally {
    await app.close();
  }
}

check(process.argv[2]).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
