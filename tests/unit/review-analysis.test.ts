import assert from 'node:assert/strict';
import test from 'node:test';
import { makeCheckpoint, decodeCheckpoint } from '../../src/core/checkpoint';
import { auditEvidence, compareEvidence } from '../../src/review/analyze';
import { parseEvidence, projectReport } from '../../src/review/codec';
import broken from '../fixtures/review/library-before.json';
import corrected from '../fixtures/review/library-after.json';
import failed from '../fixtures/review/directory-500.json';

const before = projectReport(broken);
const after = projectReport(corrected);
const same = { sameScenario: true };

test('two independently observed incorrect values become a scoped fix or a regression in reverse', () => {
  const summary = auditEvidence(before);
  assert.deepEqual(summary.after, {
    requested: 8,
    tested: 8,
    verified: 6,
    issues: 2,
    incomplete: 0,
    retryRisks: 0,
  });
  for (const t of summary.trials.slice(-2)) {
    assert.equal(t.gesture, 'enter-field');
    assert.deepEqual(t.after?.different, ['publisher']);
    assert.deepEqual(t.after?.sentHidden, ['publisher']);
  }
  const fixed = compareEvidence(before, after, same);
  assert.equal(fixed.decision, 'fixed');
  assert.equal(fixed.trials.filter((t) => t.change === 'resolved').length, 2);
  assert.equal(compareEvidence(after, before, same).decision, 'regression');
  assert.equal(compareEvidence(after, after, same).decision, 'verified');
  assert.equal(compareEvidence(before, before, same).decision, 'issue');
  assert.equal(compareEvidence(before, after).decision, 'incomplete');
  assert.equal(compareEvidence(after, before).decision, 'issue');
  assert.equal(compareEvidence(before, after, { sameScenario: 'true' as unknown as boolean }).exitCode, 2);
});

test('planned slots remain visible in interrupted runs, including a completely missing gesture', () => {
  const short = structuredClone(after);
  short.trials.splice(6);
  short.followUp!.attempts = 6;
  short.followUp!.results.splice(6);
  assert.equal(auditEvidence(short).after.incomplete, 2);
  short.settings.gestures.pop();
  assert.equal(auditEvidence(short).decision, 'verified');
  const review = compareEvidence(before, short, same);
  assert.equal(review.decision, 'incomplete');
  assert.deepEqual(review.gaps, ['trial-removed']);
  assert.equal(review.trials.filter((t) => t.change === 'removed').length, 2);
});

test('pair by gesture but retain order as a possible cause of a changed failure', () => {
  const reordered = structuredClone(after);
  const gestures = reordered.settings.gestures;
  // The required click is the control for all other gestures.
  gestures.splice(1, 3, ...gestures.slice(1).reverse());
  reordered.trials.sort((a, b) => gestures.indexOf(a.gesture) - gestures.indexOf(b.gesture));
  assert.equal(compareEvidence(after, reordered, same).decision, 'verified');
  assert.equal(compareEvidence(before, reordered, same).decision, 'incomplete');
  assert.deepEqual(compareEvidence(before, reordered, same).gaps, ['sequence-changed']);
  assert.equal(compareEvidence(reordered, before, same).decision, 'issue');
  for (const t of reordered.trials) {
    t.evidence.fields.reverse();
    t.transmission!.reverse();
  }
  for (const r of reordered.followUp!.results) r.fields.reverse();
  assert.ok(compareEvidence(before, reordered, same).gaps.includes('field-order-changed'));
  const shorter = structuredClone(after);
  shorter.settings.repetitions = 1;
  shorter.trials = shorter.trials.filter((t) => t.repeat === 1);
  shorter.followUp!.results = shorter.followUp!.results.filter((t) => t.repeat === 1);
  shorter.followUp!.attempts = 4;
  assert.equal(compareEvidence(before, shorter, same).decision, 'incomplete');
});

test('never turn a weaker check, a different form entry or a changed endpoint into a fix', () => {
  const candidate = () => structuredClone(after);
  for (const [reason, apply] of Object.entries({
    'entry-changed': (c: typeof after) => {
      delete c.trials[6].entry;
    },
    'shorter-window': (c: typeof after) => {
      c.settings.observationMs -= 100;
    },
    'shorter-settle': (c: typeof after) => {
      c.settings.settleMs -= 10;
    },
    'reduced-mode': (c: typeof after) => {
      c.settings.fullWindow = false;
    },
    'transmission-lost': (c: typeof after) => {
      delete c.trials[6].transmission;
    },
    'recheck-lost': (c: typeof after) => {
      delete c.followUp;
    },
    'collection-lost': (c: typeof after) => {
      c.trials[6].evidence.collection = false;
    },
    'field-hidden': (c: typeof after) => {
      c.trials[6].evidence.fields[2].state = 'hidden';
    },
    'field-removed': (c: typeof after) => {
      c.trials[6].evidence.fields.pop();
    },
  })) {
    const c = candidate();
    apply(c);
    const result = compareEvidence(before, c, same);
    assert.ok(result.gaps.includes(reason as (typeof result.gaps)[number]), reason);
    assert.equal(result.decision, 'incomplete', reason);
  }
  const from = structuredClone(before),
    to = candidate();
  for (const report of [from, to]) {
    for (const t of report.trials) {
      t.evidence.level = 'rest';
      t.evidence.origin = report === from ? 'list-and-detail' : 'collection';
    }
    for (const r of report.followUp!.results) r.level = 'rest';
  }
  assert.deepEqual(compareEvidence(from, to, same).gaps, ['source-changed']);
  assert.equal(compareEvidence(from, to, same).decision, 'incomplete');
});

test('confirmed records after HTTP 500 raise retry risk independently of the producer flag', () => {
  const c = projectReport(failed);
  for (const t of c.trials) delete t.retryRisk;
  c.status = 'pass';
  const r = auditEvidence(c);
  assert.equal(r.decision, 'issue');
  assert.equal(r.after.retryRisks, 8);
  assert.equal(r.after.verified, 0);
  assert.ok(r.trials.every((t) => t.after?.httpErrors[0] === 500));
});

test('stale rows, incomplete fresh reads and contradictory pass labels cannot establish persistence', () => {
  const report = structuredClone(after);
  report.trials[0].outcome = 'inconclusive';
  report.trials[0].reasons = ['stale-data'];
  report.trials[0].evidence.finding = 'different';
  report.trials[0].evidence.fields[1].state = 'different';
  report.trials[1].evidence.stableReads = 1;
  report.trials[2].signals.accepted = 0;
  report.followUp!.results[3].stableReads = 1;
  report.followUp!.results[4].fields[0].state = 'hidden';
  const r = auditEvidence(report);
  assert.equal(r.decision, 'incomplete');
  assert.equal(r.after.issues, 0);
  assert.equal(r.after.incomplete, 5);
  assert.equal(auditEvidence({ ...after, status: 'partial' }).decision, 'incomplete');
  assert.equal(
    compareEvidence({ ...before, trials: report.trials, followUp: report.followUp }, after, same).decision,
    'incomplete',
  );
});

function database() {
  const report = structuredClone(after);
  for (const t of report.trials) {
    t.database = { state: 'matched', growth: 'one', reads: 5, surface: structuredClone(t.evidence) };
    t.evidence.level = 'sqlite';
    t.evidence.origin = 'test-database';
  }
  for (const r of report.followUp!.results) r.level = 'sqlite';
  return report;
}

test('SQLite cannot conceal an unresolved web view, a missing identity or table growth', () => {
  const bad = database(),
    good = database();
  const web = bad.trials[0].database!.surface!;
  web.finding = 'different';
  web.fields[1].state = 'different';
  assert.equal(compareEvidence(bad, good, same).decision, 'fixed');
  const partial = database();
  partial.trials[0].database!.surface!.stableReads = 1;
  assert.equal(compareEvidence(bad, partial, same).decision, 'incomplete');
  delete partial.trials[0].database!.surface;
  assert.deepEqual(compareEvidence(bad, partial, same).gaps, ['surface-lost']);
  partial.trials[1].database!.growth = 'more';
  assert.ok(auditEvidence(partial).concerns.includes('table-growth'));
  good.followUp!.results[0].sameIdentity = true;
  assert.ok(compareEvidence(good, partial, same).gaps.includes('identity-lost'));
  partial.followUp!.results[0].sameIdentity = false;
  assert.ok(auditEvidence(partial).concerns.includes('identity-changed'));
});

test('0.2.0 private markers are readable locally and never accepted as evidence', () => {
  const ck = makeCheckpoint(
    'http://localhost:8080/books',
    '2026-12-26T01:00:00.000Z',
    1,
    [],
    [{ gesture: 'click', repeat: 1, nonce: 'ca965e278b42', intent: 'b'.repeat(64), prior: 'confirmed' }],
  );
  ck.version = '0.2.0';
  assert.deepEqual(decodeCheckpoint(JSON.stringify(ck)), ck);
  assert.throws(() => parseEvidence(ck), { code: 'private-data' });
  assert.throws(() => decodeCheckpoint(JSON.stringify({ ...ck, version: '9.9.9' })));
});

test('an increased timeout or missing submission event can conceal the original failure', () => {
  const long = structuredClone(after);
  long.settings.observationMs += 1000;
  assert.equal(auditEvidence(long).decision, 'verified');
  assert.deepEqual(compareEvidence(before, long, same).gaps, ['timing-changed']);
  const changed = structuredClone(after);
  changed.trials[6].signals.submissions = 0;
  assert.equal(auditEvidence(changed).decision, 'verified');
  assert.deepEqual(compareEvidence(before, changed, same).gaps, ['submission-lost']);
});

test('a missing pagination signal weakens even a previously single-page response', () => {
  const original = structuredClone(before);
  const candidate = structuredClone(after);
  for (const pages of [1, 2]) {
    original.trials[6].evidence.pages = pages;
    assert.deepEqual(compareEvidence(original, after, same).gaps, ['pagination-lost']);
    candidate.trials[6].evidence.pages = 1;
    assert.equal(compareEvidence(original, candidate, same).decision, 'fixed');
  }
  const primary = database();
  primary.trials[0].database!.surface!.pages = 2;
  assert.deepEqual(compareEvidence(primary, database(), same).gaps, ['pagination-lost']);
});

test('impossible read counts and conflicting source identities prevent verification', () => {
  const spoof = database();
  spoof.trials[0].database!.surface!.origin = 'browser-store';
  spoof.trials[1].database!.surface!.finding = 'unseen';
  spoof.trials[2].database!.reads = 2;
  spoof.trials[3].signals.readAttempts = 0;
  spoof.trials[4].evidence.basis = 'response-id';
  assert.equal(auditEvidence(spoof).after.incomplete, 5);
  assert.equal(compareEvidence(database(), spoof, same).decision, 'incomplete');
});
