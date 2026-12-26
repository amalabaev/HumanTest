import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proofFile, replayFile, replayInstructions } from '../../src/cli/output';
import { summarize } from '../../src/core/decision';
import { optionsFor } from '../../src/core/rules';
import { VERSION, type AuditReport, type Evidence, type ReadOrigin, type Trial } from '../../src/core/types';

const route = '/api/personnes/all';
const options = optionsFor('http://127.0.0.1:4300/annuaire/nouveau', {
  database: { current: () => 'annuaire.test.sqlite' },
  projectReads: [route],
  gestures: ['click'],
  repetitions: 1,
});

// SQLite has the intended city, but the collection seen through the app does not.
function disagreement(origin: ReadOrigin): AuditReport {
  const evidence: Evidence = {
    level: 'sqlite',
    origin: 'test-database',
    basis: 'token',
    finding: 'match',
    count: 1,
    collection: true,
    stableReads: 2,
    fields: [{ key: 'f1', kind: 'city', state: 'equal' }],
  };
  const surface: Evidence = {
    ...evidence,
    level: 'rest',
    origin,
    finding: 'different',
    fields: [{ key: 'f1', kind: 'city', state: 'different' }],
  };
  const trial: Trial = {
    gesture: 'click',
    repeat: 1,
    outcome: 'inconclusive',
    reasons: ['disagreement'],
    evidence,
    database: { state: 'matched', reads: 3, growth: 'one', surface },
    signals: { accepted: 1, blocked: 0, failed: 0, readAttempts: 2, rejected: 0, submissions: 1, writes: 1 },
    elapsedMs: 3400,
    firstSeenMs: 100,
    observedMs: 3200,
  };
  return {
    schema: 'humantest/v1',
    version: VERSION,
    language: 'fr',
    generatedAt: '2026-12-25T10:00:00.000Z',
    chromium: '153',
    elapsedMs: 3400,
    settings: { gestures: ['click'], repetitions: 1, observationMs: 3200, settleMs: 640 },
    runs: [
      {
        label: 'local',
        kind: 'local',
        results: [summarize('click', [trial])],
        status: 'partial',
        elapsedMs: 3400,
      },
    ],
  };
}

for (const [name, generate] of [
  ['Node', replayFile],
  ['Playwright', proofFile],
] as const) {
  for (const origin of ['project', 'list-and-detail'] as const) {
    test(name + ' replay rediscovers a conflicting ' + origin + ' read alongside SQLite', () => {
      const report = disagreement(origin);
      const script = generate(report, options);
      assert.match(
        script,
        /settings\.projectReads\s*=.*resolveInput\(.*HUMANTEST_SQLITE_PROJECT.*\.projectReads/,
      );
      assert.match(script, /settings\.database\s*=.*discoverTestDatabase\(.*HUMANTEST_SQLITE_PROJECT/);
      const guide = replayInstructions(report, options);
      assert.match(guide, /HUMANTEST_SQLITE_PROJECT/);
      assert.doesNotMatch(script + guide, /HUMANTEST_PROJECT|annuaire\.test\.sqlite/);
      assert.ok(!(script + guide).includes(route));
    });
  }

  test(name + ' replay does not require source discovery for an observed list alone', () => {
    assert.doesNotMatch(generate(disagreement('observed-list'), options), /settings\.projectReads/);
  });
}
