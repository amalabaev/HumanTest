'use strict';

// Exercise the exact ordered files and tools declared by the ZIP against the
// real MCP handler. HTTP and attachment downloads both stay in this process.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { basename, join } = require('node:path');
const { Client, StreamableHTTPClientTransport } = require('@modelcontextprotocol/client');
const { remoteRequest } = require('../../src/mcp/remote.ts');
const { version } = require('../../package.json');
const { parseSettings } = require('./pack.cjs');
const { manifests } = require('./manifest.cjs');

const base = 'https://amalabaev.github.io/HumanTest/packaging-test/';
const config = parseSettings(
  JSON.stringify({
    stage: 'review',
    mcpURL: base + 'mcp',
    privacyPolicyURL: base + 'privacy',
    termsOfServiceURL: base + 'terms',
    examplesBaseURL: base + 'exports',
    demoRecordingURL: base + 'demo.mp4',
  }),
);
const entries = manifests(config, version);
const endpoint = new URL(entries['mcp.json'].mcpServers.humantest.url);
const cases = entries['plugin.json'].extensions['com.openai'].review.test_cases.positive;
const samples = new Map();
for (const url of new Set(cases.flatMap((c) => c.file_attachment_urls))) {
  const filename = basename(new URL(url).pathname);
  assert.equal(url, config.examplesBaseURL + filename);
  samples.set(url, readFileSync(join(__dirname, '../examples', filename), 'utf8'));
}

function validateTools(tools) {
  const names = [...new Set(cases.map((c) => c.tools_triggered))].sort();
  assert.deepEqual(tools.map((t) => t.name).sort(), names);
  for (const tool of tools) {
    const files = tool.name === 'audit_save_evidence' ? ['file'] : ['before', 'after'];
    const { annotations, inputSchema, _meta } = tool;
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(annotations.destructiveHint, false);
    assert.equal(annotations.openWorldHint, false);
    assert.deepEqual(_meta['openai/fileParams'], files);
    for (const name of files) {
      const schema = inputSchema.properties[name];
      assert.equal(schema.type, 'object');
      assert.deepEqual(Object.keys(schema.properties).sort(), [
        'download_url',
        'file_id',
        'file_name',
        'mime_type',
      ]);
      assert.deepEqual([...schema.required].sort(), ['download_url', 'file_id']);
      for (const value of Object.values(schema.properties)) assert.equal(value.type, 'string');
    }
  }
}

for (const mode of ['auto', 'legacy']) {
  test(
    'The five positive review cases use the advertised tools and preserve file order (' + mode + ')',
    async () => {
      const client = new Client(
        { name: 'review-cases', version },
        { versionNegotiation: { mode }, logger: {} },
      );
      const transport = new StreamableHTTPClientTransport(endpoint, {
        fetch: (url, init) => {
          assert.equal(new URL(url).href, endpoint.href);
          return remoteRequest(new Request(url, init), {
            samples,
            fetch: async () => assert.fail('Unexpected remote fetch'),
          });
        },
      });
      try {
        await client.connect(transport);
        validateTools((await client.listTools()).tools);
        const results = [];
        for (const item of cases) {
          const files = item.file_attachment_urls.map((url, i) => ({
            download_url: url,
            file_id: 'test-' + i,
            ...(mode === 'auto' && {
              file_name: basename(new URL(url).pathname),
              mime_type: 'application/json',
            }),
          }));
          const args =
            files.length === 1 ? { file: files[0] } : { before: files[0], after: files[1], sameScenario: true };
          const result = await client.callTool({ name: item.tools_triggered, arguments: args });
          assert.ok(!result.isError, item.description);
          results.push(result.structuredContent);
        }
        assert.deepEqual(
          results.map((r) => r.decision),
          ['issue', 'issue', 'fixed', 'incomplete', 'regression'],
        );
        const [broken, errors, fixed, reduced, regression] = results;
        assert.equal(broken.after.verified, 6);
        const issues = broken.trials.filter((t) => t.after.status === 'issue');
        assert.equal(issues.length, 2);
        assert.ok(
          issues.every(
            (t) =>
              t.gesture === 'enter-field' &&
              t.after.sentHidden.includes('publisher') &&
              t.after.different.includes('publisher'),
          ),
        );
        assert.equal(errors.after.retryRisks, 8);
        assert.ok(errors.trials.every((t) => t.after.httpErrors.includes(500) && t.after.recheck === 'found'));
        assert.equal(fixed.after.verified, 8);
        assert.equal(fixed.trials.filter((t) => t.change === 'resolved').length, 2);
        assert.equal(reduced.after.verified, 6);
        assert.equal(reduced.trials.filter((t) => t.change === 'removed').length, 2);
        assert.ok(reduced.gaps.includes('trial-removed'));
        assert.equal(regression.trials.filter((t) => t.change === 'regressed').length, 2);
      } finally {
        await client.close();
      }
    },
  );
}
