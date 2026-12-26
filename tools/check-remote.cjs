#!/usr/bin/env node
'use strict';

// Explicit live check. Only the four public examples are ever referenced.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { version } = require('../package.json');

const hosted = 'https://humantest-reports.amalabaev.chatgpt.site/api/mcp';
const local = /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/api\/mcp$/;
const audit = 'audit_save_evidence';
const compare = 'compare_save_evidence';
let stage = 'endpoint';

function request(url, init = {}) {
  const headers = new Headers(init.headers);
  assert(!headers.has('authorization') && !headers.has('cookie'));
  const timeout = AbortSignal.timeout(10000);
  const signal = init.signal ? AbortSignal.any([timeout, init.signal]) : timeout;
  return fetch(url, { ...init, signal, redirect: 'error', credentials: 'omit', cache: 'no-store' });
}

async function checkSite(endpoint) {
  async function get(path, mime) {
    stage = path;
    const response = await request(new URL(path, endpoint), { headers: { 'Accept-Language': 'en' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type')?.split(';')[0], mime);
    return response;
  }
  const health = await (await get('/health', 'application/json')).json();
  assert.deepEqual(health, { name: 'humantest', version, ok: true });
  for (const [path, title] of [
    ['/privacy', 'Privacy'],
    ['/terms', 'Terms of use'],
    ['/guide?lang=fr', 'Analyser un premier export'],
    ['/guide?lang=en', 'Review your first export'],
  ]) {
    const html = await (await get(path, 'text/html')).text();
    assert(html.includes('<h1>' + title + '</h1>') && html.includes('HumanTest'));
  }
  const files = [];
  for (const id of ['library-before', 'library-after', 'library-reduced', 'directory-500']) {
    const name = id + '.json';
    const path = '/examples/' + name;
    const expected = readFileSync(join(__dirname, '../distribution/examples', name), 'utf8').replace(
      /\r\n/g,
      '\n',
    );
    const bytes = await (await get(path, 'application/json')).arrayBuffer();
    assert(Buffer.from(bytes).equals(Buffer.from(expected)));
    files.push({ file_id: id, file_name: name, download_url: endpoint.origin + path });
  }
  console.log('OK HumanTest ' + version + ' · health, privacy, terms and 4 bundled examples');
  return files;
}

async function checkMcp(sdk, endpoint, [before, after, reduced, errors], mode, protocol) {
  stage = protocol + ' discovery';
  const { Client, StreamableHTTPClientTransport } = sdk;
  const client = new Client({ name: 'humantest-check', version }, { versionNegotiation: { mode }, logger: {} });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { redirect: 'error' },
    fetch(url, init) {
      assert.equal(String(url), endpoint.href);
      return request(url, init);
    },
  });
  async function run(name, args, decision, verified) {
    stage = protocol + ' ' + name + ' ' + decision + ' (' + verified + ' verified)';
    const french = mode === 'auto';
    const result = await client.callTool({
      name,
      arguments: args,
      ...(french ? { _meta: { 'openai/locale': 'fr-FR' } } : {}),
    });
    assert(!result.isError);
    const message = result.content.find((part) => part.type === 'text')?.text;
    assert(message && message.startsWith('HumanTest'));
    assert(!message.includes('download_url') && !message.includes('--same-scenario'));
    if (args.file === before) {
      assert(message.includes(french ? 'Éditeur' : 'Publisher'));
      assert(message.includes(french ? 'Entrée dans le champ' : 'Enter in field'));
    }
    const review = result.structuredContent;
    assert.equal(review.schema, 'humantest/review-v1');
    assert.equal(review.decision, decision);
    assert.equal(review.after.verified, verified);
    return review;
  }
  try {
    await client.connect(transport);
    assert.equal(client.getNegotiatedProtocolVersion(), protocol);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), [audit, compare]);
    for (const t of tools) {
      assert.equal(t.annotations.readOnlyHint, true);
      assert.equal(t.annotations.destructiveHint, false);
      assert.deepEqual(t._meta['openai/fileParams'], t.name === audit ? ['file'] : ['before', 'after']);
    }
    const first = await run(audit, { file: before }, 'issue', 6);
    const issues = first.trials.filter((t) => t.after.status === 'issue');
    assert.equal(issues.length, 2);
    assert(issues.every((t) => t.gesture === 'enter-field' && t.after.different.includes('publisher')));
    const retry = await run(audit, { file: errors }, 'issue', 0);
    assert.equal(retry.after.retryRisks, 8);
    assert(retry.trials.every((t) => t.after.httpErrors.includes(500)));
    const fixed = await run(compare, { before, after, sameScenario: true }, 'fixed', 8);
    assert.equal(fixed.trials.filter((t) => t.change === 'resolved').length, 2);
    const less = await run(compare, { before, after: reduced, sameScenario: true }, 'incomplete', 6);
    assert(less.gaps.includes('trial-removed'));
    const regression = await run(
      compare,
      { before: after, after: before, sameScenario: true },
      'regression',
      6,
    );
    assert.equal(regression.trials.filter((t) => t.change === 'regressed').length, 2);
    const unconfirmed = await run(compare, { before, after, sameScenario: false }, 'incomplete', 8);
    assert(unconfirmed.gaps.includes('scenario-unconfirmed'));

    // Invalid metadata only. No private file is opened and no external link is sent.
    for (const [code, patch] of [
      ['private-data', { file_name: 'checkpoint.private.json' }],
      ['untrusted-source', { download_url: endpoint.origin + '/notices.txt' }],
    ]) {
      stage = protocol + ' refusal ' + code;
      const result = await client.callTool({ name: audit, arguments: { file: { ...before, ...patch } } });
      assert.equal(result.isError, true);
      assert.deepEqual(result.structuredContent, { code });
    }
    console.log('OK MCP ' + protocol + ' · 2 read-only tools, 6 decisions and 2 refusals');
  } finally {
    await client.close();
  }
}

async function main() {
  const input = process.argv[2];
  assert(process.argv.length === 3 && (input === hosted || local.test(input)));
  const endpoint = new URL(input);
  assert.equal(input, endpoint.href);
  stage = 'MCP client dependency (run npm ci)';
  const sdk = require('@modelcontextprotocol/client');
  const files = await checkSite(endpoint);
  await checkMcp(sdk, endpoint, files, 'auto', '2026-07-28');
  await checkMcp(sdk, endpoint, files, 'legacy', '2025-11-25');
}

main().catch(() => {
  // Never print an argument, response body or downstream error.
  console.error('HumanTest check failed · ' + stage);
  if (stage === 'endpoint')
    console.error('Usage: node tools/check-remote.cjs ' + hosted + ' or http://127.0.0.1:PORT/api/mcp');
  process.exitCode = 1;
});
