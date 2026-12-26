import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parse } from '../../src/cli/args';
import { help } from '../../src/cli/messages';
import { readEvidence, review } from '../../src/cli/review';
import { HumanTestError } from '../../src/core/rules';
import { MAX_EVIDENCE_BYTES, MAX_REPORT_BYTES, parseEvidence } from '../../src/review/codec';
import type { ReviewResult } from '../../src/review/types';

const before = resolve('tests/fixtures/review/library-before.json');
const after = resolve('tests/fixtures/review/library-after.json');
const run = (...flags: string[]) => review(parse(flags));
const load = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

function temporary(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ht-review-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}

test('review commands require explicit files and cannot enable browser or database actions', () => {
  for (const args of [
    ['audit'],
    ['export'],
    ['compare', '--from', before],
    ['compare', after, before],
    ['audit', before, '--same-scenario'],
    ['audit', before, '--from', after],
    ['compare', after, '--from', before, '--same-scenario', '--same-scenario'],
    ['check', '.', '--test-data', '--same-scenario'],
  ])
    assert.throws(() => parse(args), HumanTestError);
  for (const command of ['audit', 'export', 'compare']) {
    const baseline = command === 'compare' ? ['--from', before] : [];
    for (const flag of [
      '--sqlite',
      '--test-data',
      '--proof',
      '--checkpoint',
      '--quick',
      '--summary',
      '--no-save',
    ])
      assert.throws(() => parse([command, after, ...baseline, flag]), HumanTestError);
  }
  assert.throws(() => parse(['compare', after]), /compare-from/);
  for (const language of ['fr', 'en'] as const) {
    assert.match(help(language), /compare <after> --from <before> \[--same-scenario\]/);
    assert.match(help(language), /review\.html/);
  }
});

test('export selects a single report from its directory and preserves private files', async (t) => {
  const root = temporary(t);
  const checkpoint = join(root, 'checkpoint.private.json');
  const secret = 'never include this private material';
  writeFileSync(join(root, 'report.json'), readFileSync(before));
  writeFileSync(checkpoint, secret);
  const printed = await run('export', root);
  assert.equal(printed.exitCode, 0);
  assert.equal(printed.file, undefined);
  const evidence = parseEvidence(JSON.parse(String(printed.output)));
  assert.equal(evidence.trials.length, 8);
  assert.doesNotMatch(String(printed.output), /[\r\n]|generatedAt|chromium|elapsedMs|never include/);
  const out = join(root, 'Rapport allégé.json');
  const ack = await run('export', root, '--out', out, '--json');
  const bytes = readFileSync(out);
  assert.deepEqual(ack.output, { ok: true, schema: 'humantest/evidence-v1', bytes: bytes.length });
  assert.equal(bytes.toString('utf8'), printed.output + '\n');
  assert.deepEqual(await readEvidence(out), evidence);
  assert.equal((await run('export', out)).output, printed.output);
  await assert.rejects(run('export', after, '--out', out), /output-exists/);
  await assert.rejects(run('export', before, '--out', join(root, 'x.txt')), /review-destination/);
  await assert.rejects(run('export', before, '--out', checkpoint), /private-data/);
  await assert.rejects(readEvidence(checkpoint), /private-data/);
  assert.equal(readFileSync(checkpoint, 'utf8'), secret);
  assert.deepEqual(readFileSync(out), bytes);
});

test('audit and compare distinguish a fix, an unconfirmed pairing and a regression', async (t) => {
  const root = temporary(t);
  const baseline = join(root, 'baseline.json');
  await run('export', before, '--out', baseline);
  const audit = await run('audit', baseline, '--json');
  assert.equal(audit.exitCode, 1);
  assert.equal((audit.output as ReviewResult).after.verified, 6);
  assert.equal((await run('audit', after, '--lang', 'fr')).exitCode, 0);
  const args = ['compare', after, '--from', baseline, '--json'];
  const unpaired = await run(...args);
  assert.equal(unpaired.exitCode, 2);
  assert.ok((unpaired.output as ReviewResult).gaps.includes('scenario-unconfirmed'));
  const out = join(root, 'compared');
  const fixed = await run(...args, '--same-scenario', '--out', out, '--lang', 'fr');
  assert.equal(fixed.exitCode, 0);
  assert.equal((fixed.output as ReviewResult).decision, 'fixed');
  assert.deepEqual(readdirSync(out).sort(), ['review.html', 'review.json']);
  assert.deepEqual(load(join(out, 'review.json')), fixed.output);
  assert.match(readFileSync(join(out, 'review.html'), 'utf8'), /<html\b/);
  await assert.rejects(run(...args, '--out', out), /output-exists/);
  const reversed = await run('compare', baseline, '--from', after, '--same-scenario', '--json');
  assert.equal(reversed.exitCode, 1);
  assert.equal((reversed.output as ReviewResult).decision, 'regression');
  const regressions = (reversed.output as ReviewResult).trials.filter((entry) => entry.change === 'regressed');
  assert.equal(regressions.length, 2);
  assert.ok(regressions.every((entry) => entry.after?.different.includes('publisher')));
});

test('the CLI cannot certify a fix by removing the gesture that failed', async (t) => {
  const root = temporary(t);
  const file = join(root, 'six-passing.json');
  const reduced = await readEvidence(after);
  reduced.settings.gestures = reduced.settings.gestures.filter((g) => g !== 'enter-field');
  reduced.trials = reduced.trials.filter((r) => r.gesture !== 'enter-field');
  const follow = reduced.followUp!;
  follow.results = follow.results.filter((r) => r.gesture !== 'enter-field');
  follow.attempts = follow.results.length;
  writeFileSync(file, JSON.stringify(reduced));
  const compared = await run('compare', file, '--from', before, '--json', '--same-scenario');
  const result = compared.output as ReviewResult;
  assert.equal(compared.exitCode, 2);
  assert.equal(result.after.verified, 6);
  assert.equal(result.after.requested, 6);
  assert.ok(result.gaps.includes('trial-removed'));
});

test('invalid, private or oversized evidence is rejected before creating outputs', async (t) => {
  const root = temporary(t);
  const file = join(root, 'input.json');
  const out = join(root, 'review');
  const evidence = await run('export', after);
  for (const [contents, code] of [
    [JSON.stringify({ schema: 'humantest/private-v1', markers: [] }), /private-data/],
    [Buffer.from([0xff, 0xfe, 0]), /invalid-json/],
    ['{"schema":"a","schema":"b"}', /invalid-json/],
    [' '.repeat(MAX_REPORT_BYTES + 1), /too-large/],
    [' '.repeat(MAX_EVIDENCE_BYTES) + evidence.output, /too-large/],
  ] as const) {
    writeFileSync(file, contents);
    await assert.rejects(run('audit', file, '--out', out), code);
    assert.equal(existsSync(out), false);
  }
  await assert.rejects(readEvidence(root), /review-file/);
  await assert.rejects(readEvidence('https://example.invalid/input.json'), /review-file/);
  await assert.rejects(readEvidence('\\\\example.invalid\\app\\input.json'), /review-file/);
});

test('a linked report is never followed, even via its parent directory', async (t) => {
  const root = temporary(t);
  const link = join(root, 'report.json');
  try {
    await symlink(before, link, 'file');
  } catch (e) {
    if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
    // Ordinary Windows accounts can create a directory junction without developer mode.
    const target = join(root, 'actual');
    mkdirSync(target);
    writeFileSync(join(target, 'report.json'), readFileSync(before));
    await symlink(target, link, 'junction');
  }
  await assert.rejects(readEvidence(link), /review-file/);
  await assert.rejects(readEvidence(root), /review-file/);
});

test('offline CLI uses exit status, keeps JSON path-free and never prepares Chromium', (t) => {
  const root = temporary(t);
  const cache = join(root, 'empty cache');
  function invoke(...args: string[]) {
    const result = spawnSync(
      process.execPath,
      ['--import', 'tsx', 'src/cli.ts', ...args, '--lang=fr', '--json'],
      {
        timeout: 30_000,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, HUMANTEST_HOME: cache },
      },
    );
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.ok(!result.stdout.includes('ht-review-cli-'));
    assert.equal(existsSync(cache), false);
    return { code: result.status, json: JSON.parse(result.stdout) };
  }
  const shared = join(root, 'evidence.json');
  const exported = invoke('export', before, '--out', shared);
  assert.equal(exported.code, 0);
  assert.equal(exported.json.ok, true);
  const audited = invoke('audit', shared);
  assert.equal(audited.code, 1);
  assert.equal(audited.json.decision, 'issue');
  const pending = invoke('compare', after, '--from', shared);
  assert.equal(pending.code, 2);
  assert.equal(pending.json.decision, 'incomplete');
  const corrected = invoke(
    'compare',
    after,
    '--from',
    shared,
    '--same-scenario',
    '--out',
    join(root, 'results'),
  );
  assert.equal(corrected.code, 0);
  assert.equal(corrected.json.decision, 'fixed');
  const refused = invoke('audit', join(root, 'does-not-exist.json'));
  assert.equal(refused.code, 3);
  assert.equal(refused.json.error, 'review-file');
  assert.match(refused.json.message, /fichier JSON local/);
  const missingBaseline = invoke('compare', after);
  assert.equal(missingBaseline.code, 3);
  assert.equal(missingBaseline.json.error, 'compare-from');
  assert.match(missingBaseline.json.message, /rapport initial/);
});
