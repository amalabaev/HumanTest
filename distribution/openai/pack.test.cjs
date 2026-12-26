'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} = require('node:fs');
const { join } = require('node:path');
const { build, parseSettings } = require('./pack.cjs');
const { manifests } = require('./manifest.cjs');
const { version } = require('../../package.json');

// These URLs only exercise serialization in temporary files. Nothing is contacted.
const base = 'https://humantest-reports.amalabaev.chatgpt.site/';
const draft = { stage: 'draft', mcpURL: base + 'packaging-test/mcp' };
const full = {
  ...draft,
  stage: 'review',
  privacyPolicyURL: base + 'privacy',
  termsOfServiceURL: base + 'terms',
  demoRecordingURL: base + 'walkthrough.mp4',
  examplesBaseURL: base + 'cases',
};

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'humantest-pack-'));
  t.after(() => {
    for (const file of readdirSync(dir)) unlinkSync(join(dir, file));
    rmdirSync(dir);
  });
  return { file: join(dir, 'input.json'), target: join(dir, 'output.zip'), dir };
}

function runCLI(file, target) {
  return spawnSync(process.execPath, [join(__dirname, 'pack.cjs'), file, target], {
    encoding: 'utf8',
    windowsHide: true,
  });
}

const config = (object) => parseSettings(JSON.stringify(object));

test('A draft declares a single anonymous Streamable HTTP server and no implicit local capabilities', () => {
  const root = manifests(config(draft), version);
  const plugin = root['plugin.json'];
  const extension = plugin.extensions['com.openai'];
  assert.equal(plugin.name, 'humantest');
  assert.equal(plugin.version, version);
  assert.equal(plugin.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.deepEqual(Object.keys(extension).sort(), ['interface', 'publication']);
  assert.deepEqual(extension.interface.capabilities, ['Read']);
  assert.equal(extension.interface.logo, './assets/humantest.svg');
  assert.equal(extension.interface.composerIcon, extension.interface.logo);
  assert.deepEqual(root['mcp.json'], {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: {
      humantest: {
        type: 'streamable-http',
        url: draft.mcpURL,
        extensions: { 'com.openai': { auth: { type: 'none' } } },
      },
    },
  });
  assert.doesNotMatch(JSON.stringify(root), /requires_local_executor|stdio|headers|checkpoint|\.mcp\.json/);
});

test('Both manifests target the same schema version, with an explicit opt-in to 1.1.0', () => {
  const root = manifests(config({ ...draft, schemaVersion: '1.1.0' }), version);
  for (const item of Object.values(root)) assert.match(item.$schema, /\/1\.1\.0\//);
  assert.throws(() => config({ ...full, schemaVersion: '2.0.0' }), /schéma/);
});

test('Listing provides the four URLs, French translation, short starters and eight review cases', () => {
  const plugin = manifests(config(full), version)['plugin.json'];
  const { interface: listing, publication, review } = plugin.extensions['com.openai'];
  assert.equal(listing.websiteURL, base);
  assert.equal(listing.supportURL, 'https://github.com/amalabaev/HumanTest/issues');
  assert.equal(listing.privacyPolicyURL, full.privacyPolicyURL);
  assert.equal(listing.termsOfServiceURL, full.termsOfServiceURL);
  const fr = publication.translations['fr-FR'];
  for (const text of [listing.shortDescription, listing.displayName, fr.subtitle]) {
    assert.ok(text.trim() && text.length <= 30 && !/[\r\n]/.test(text));
  }
  for (const text of [listing.longDescription, fr.description]) assert.ok(text.trim() && text.length <= 4000);
  assert.equal(new Set(listing.defaultPrompt).size, 3);
  assert.equal(listing.defaultPrompt.length, 3);
  for (const text of listing.defaultPrompt) assert.ok(text.trim() && text.length <= 128 && !text.includes('@'));
  assert.ok(publication.release_notes.trim());
  assert.equal(review.demo_recording_url, full.demoRecordingURL);
  assert.equal(review.commerce, false);
  const { positive, negative } = review.test_cases;
  assert.equal(positive.length, 5);
  assert.equal(negative.length, 3);
  assert.equal(new Set([...positive, ...negative].map((c) => c.prompt)).size, 8);
  for (const item of [...positive, ...negative]) assert.ok(item.prompt.trim() && item.description.trim());
  const cases = [
    ['library-before.json'],
    ['directory-500.json'],
    ['library-before.json', 'library-after.json'],
    ['library-before.json', 'library-reduced.json'],
    ['library-after.json', 'library-before.json'],
  ];
  positive.forEach((item, i) => {
    assert.ok(item.expected_behavior.trim());
    assert.equal(item.tools_triggered, i < 2 ? 'audit_save_evidence' : 'compare_save_evidence');
    assert.deepEqual(
      item.file_attachment_urls,
      cases[i].map((f) => full.examplesBaseURL + '/' + f),
    );
  });
  for (const filename of new Set(cases.flat())) {
    const example = readFileSync(join(__dirname, '../examples', filename), 'utf8');
    assert.equal(JSON.parse(example).schema, 'humantest/evidence-v1');
  }
  assert.ok(negative.every((c) => !c.file_attachment_urls && !c.tools_triggered));
  assert.equal(
    config({ ...full, examplesBaseURL: full.examplesBaseURL + '/' }).examplesBaseURL,
    full.examplesBaseURL + '/',
  );
});

test('Unfilled templates, unsupported fields, duplicate keys and incomplete reviews are rejected', () => {
  for (const stage of ['draft', 'review']) {
    assert.throws(() => parseSettings(readFileSync(join(__dirname, 'settings.' + stage + '.json'), 'utf8')));
  }
  for (const key of Object.keys(full)) {
    const settings = { ...full };
    delete settings[key];
    assert.throws(() => config(settings));
  }
  for (const data of [
    '',
    '{',
    '[]',
    'null',
    '{"stage":"draft","stage":"review"}',
    '{"stage":"draft","mcpURL":"bad","mcp\\u0055RL":"' + draft.mcpURL + '"}',
  ]) {
    assert.throws(() => parseSettings(data));
  }
  for (const field of [
    'developerName',
    'headers',
    'token',
    'attachments',
    '__proto__',
    'reviewer_instructions',
  ]) {
    assert.throws(() => config({ ...full, [field]: 'data' }));
  }
  assert.throws(() => config({ ...draft, demoRecordingURL: full.demoRecordingURL }));
});

test('Reject placeholders, local targets, ambiguous paths and credential-bearing links', () => {
  for (const value of [
    'http://amalabaev.github.io/HumanTest/',
    'https://127.0.0.1/mcp',
    'https://localhost/mcp',
    'https://[::1]/mcp',
    'https://0x7f000001/mcp',
    'https://intranet.local/mcp',
    'https://service.internal/mcp',
    'https://subdomain.example.org/mcp',
    'https://server.invalid/mcp',
    'https://server.test/mcp',
    'https://one.trycloudflare.com/mcp',
    'https://login:secret@amalabaev.github.io/',
    base + '?token=private',
    base + '#secret',
    base + 'checkpoint.private.json',
    base + 'ghp_private',
    base + 'account/../files',
    base + '%2E%2E/files',
    base + '/mcp',
    base + 'mcp\n',
    base + 'x'.repeat(1024),
  ]) {
    for (const key of Object.keys(full).filter((k) => k !== 'stage')) {
      assert.throws(() => config({ ...full, [key]: value }), /doit être une URL HTTPS/);
    }
  }
});

test('The CLI distinguishes a partial draft from an archive containing review materials', (t) => {
  const { file, target } = temp(t);
  writeFileSync(file, JSON.stringify({ ...draft, schemaVersion: '1.1.0' }));
  const result = runCLI(file, target);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Brouillon/);
  const info = JSON.parse(result.stdout);
  assert.equal(info.stage, 'draft');
  assert.equal(info.schemaVersion, '1.1.0');
  const bytes = readFileSync(target);
  assert.ok(bytes.includes(draft.mcpURL));
  assert.ok(!bytes.includes('test_cases'));
  assert.ok(!bytes.includes('demo_recording_url'));
});

test('Creates and verifies exactly four reproducible entries without changing an existing file', (t) => {
  const { file, target, dir } = temp(t);
  writeFileSync(file, JSON.stringify(full));
  writeFileSync(join(dir, 'checkpoint.private.json'), 'ignored-neighbour');
  const result = runCLI(file, target);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Aucune vérification réseau/);
  const info = JSON.parse(result.stdout);
  const bytes = readFileSync(target);
  assert.equal(info.stage, 'review');
  assert.equal(info.bytes, bytes.length);
  assert.equal(info.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.ok(!bytes.includes('ignored-neighbour'));
  // Stored entries make it possible to compare exact asset and manifest bytes as well as
  // the ZIP entry count. The writer also reopens the archive and checks each CRC and file.
  assert.equal(bytes.readUInt32LE(bytes.length - 22), 0x06054b50);
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 4);
  for (const path of ['LICENSE', 'skills/humantest/assets/humantest.svg']) {
    assert.ok(bytes.includes(readFileSync(join(__dirname, '../..', path), 'utf8').replaceAll('\r\n', '\n')));
  }
  for (const entry of Object.values(manifests(config(full), version))) {
    assert.ok(bytes.includes(JSON.stringify(entry, null, 2) + '\n'));
  }
  const again = join(dir, 'reproduced.zip');
  assert.deepEqual(info, build(file, again));
  assert.deepEqual(readFileSync(again), bytes);
  writeFileSync(file, JSON.stringify(draft));
  assert.equal(runCLI(file, target).status, 1);
  assert.deepEqual(readFileSync(target), bytes);
});

test('The CLI never echoes a submitted secret or leaves an archive on invalid input', (t) => {
  const { file, target } = temp(t);
  writeFileSync(file, JSON.stringify({ ...full, privacyPolicyURL: base + '?access=secret123' }));
  const result = runCLI(file, target);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.doesNotMatch(result.stderr, /secret123|input\.json/);
  assert.match(result.stderr, /privacyPolicyURL/);
  assert.equal(existsSync(target), false);
});
