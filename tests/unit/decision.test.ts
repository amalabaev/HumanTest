import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observations, blankEvidence, summarize, type Conditions } from '../../src/core/decision';
import type { Signals, Trial } from '../../src/core/types';
import type { ReadSample, RecordData } from '../../src/evidence/types';
import type { ExpectedField } from '../../src/form/types';
import type { Reading } from '../../src/runner/read';
import { runStatus } from '../../src/runner/run';

const token = 'acc123dd3456';
const values = { title: 'Notes ' + token, city: 'Brest' };
const fields: ExpectedField[] = [
  { key: 'f1', kind: 'title', aliases: ['title'], value: values.title, distinctive: true },
  { key: 'f2', kind: 'city', aliases: ['city'], value: values.city, distinctive: false },
];
const success: Signals = {
  submissions: 1,
  writes: 1,
  accepted: 1,
  rejected: 0,
  failed: 0,
  readAttempts: 2,
  blocked: 0,
};
const healthy: Conditions = {
  overflow: false,
  blockedWrite: false,
  incomplete: false,
  failedRead: false,
  active: false,
};
const noNetwork: Signals = { ...success, writes: 0, accepted: 0 };
const item = (id: number) => ({ id, ...values });
const read = (records: RecordData[], opts: Partial<ReadSample> = {}): Reading => ({
  origin: 'observed-list',
  sample: { records, source: 'rest', key: 'store', partial: false, linked: true, shape: 'collection', ...opts },
});
function decide(reads: Reading[], signals = success, opts: Partial<Conditions> = {}) {
  const observer = new Observations(fields, token, new Map());
  observer.push(reads, [], 10);
  const evaluation = observer.push(reads, [], 700);
  return observer.decide(evaluation, signals, { ...healthy, ...opts });
}
test('the visible channel and actual observation control the conclusion', () => {
  assert.equal(decide([read([item(1)])]).outcome, 'confirmed');
  assert.equal(decide([read([item(1), item(2)])]).outcome, 'duplicate');
  assert.equal(decide([read([{ ...item(1), city: 'Nantes' }])]).outcome, 'wrong-value');
  assert.equal(
    decide([read([item(1)])], { ...success, submissions: 2, writes: 2, accepted: 2 }).outcome,
    'extra-signals',
  );
  assert.equal(decide([read([item(1)], { partial: true })]).outcome, 'observed');
  assert.equal(decide([read([item(1)], { shape: 'detail' })]).outcome, 'observed');
  assert.equal(decide([read([{ title: values.title }])]).outcome, 'observed');
  assert.equal(decide([read([])]).outcome, 'unseen');
  assert.equal(decide([read([], { partial: true })]).outcome, 'inconclusive');
  assert.equal(decide([]).outcome, 'inconclusive');
  assert.equal(decide([], { ...success, accepted: 0, rejected: 1 }).outcome, 'rejected');
  assert.equal(decide([read([item(1)])], { ...success, accepted: 0, rejected: 1 }).outcome, 'inconclusive');
});
test('browser cache and session storage cannot establish server acceptance', () => {
  for (const source of ['local-storage', 'indexed-db'] as const) {
    const memory = read([item(1)], { source, linked: false });
    assert.equal(decide([memory], success).outcome, 'observed');
    assert.equal(decide([memory], noNetwork).outcome, 'confirmed');
  }
  assert.equal(
    decide([read([item(1)], { source: 'session-storage', linked: false })], noNetwork).outcome,
    'observed',
  );
  assert.equal(
    decide([
      read([{ ...item(1), city: 'Nantes' }]),
      read([item(1)], { key: 'cache', source: 'local-storage', linked: false }),
    ]).outcome,
    'wrong-value',
  );
});
test('contradictory independent channels never turn into a conventional pass', () => {
  const left = read([item(1)]);
  for (const right of [
    read([{ ...item(1), city: 'Nantes' }], { key: 'right' }),
    read([item(1), item(2)], { key: 'other' }),
  ]) {
    assert.equal(decide([left, right]).reasons[0], 'disagreement');
    assert.equal(decide([right, left]).reasons[0], 'disagreement');
  }
  for (const key of ['overflow', 'blockedWrite', 'incomplete', 'active'] as const)
    assert.equal(decide([left], success, { [key]: true }).outcome, 'inconclusive');
});
test('records have to survive at least two distinct reads with stable identities', () => {
  const observer = new Observations(fields, token, new Map());
  const a = observer.push([read([item(1)])], [], 0);
  assert.equal(observer.decide(a, success, healthy).outcome, 'inconclusive');
  const b = observer.push([read([item(2)])], [], 300);
  assert.equal(observer.decide(b, success, healthy).outcome, 'inconclusive');
  const c = observer.push([read([item(2)])], [], 900);
  assert.equal(observer.decide(c, success, healthy).outcome, 'confirmed');
  const d = observer.push([read([])], [], 1600);
  assert.equal(observer.decide(d, success, healthy).outcome, 'inconclusive');
  assert.equal(observer.decide(d, success, healthy).reasons[0], 'late-change');
  assert.equal(JSON.stringify(observer.decide(c, success, healthy)).includes(token), false);
});
test('repeats with different evidence stay unstable and fail the completeness gate', () => {
  const a: Trial = {
    gesture: 'click',
    repeat: 1,
    outcome: 'confirmed',
    evidence: blankEvidence(fields),
    signals: success,
    elapsedMs: 12,
    firstSeenMs: 2,
    observedMs: 10,
    reasons: [],
  };
  const b: Trial = { ...a, outcome: 'duplicate', repeat: 2 };
  assert.equal(runStatus([summarize('click', [a])]), 'pass');
  assert.equal(runStatus([summarize('click', [b])]), 'issues');
  const group = summarize('click', [a, b]);
  assert.equal(group.outcome, 'unstable');
  assert.equal(runStatus([group]), 'partial');
  assert.equal(runStatus([]), 'partial');
});
test('repeated duplicates remain an issue if a later read has the same two records but reaches the page cap', () => {
  const duplicate = decide([read([item(1), item(2)])]);
  const a: Trial = {
    gesture: 'click',
    repeat: 1,
    signals: success,
    elapsedMs: 180,
    firstSeenMs: 42,
    observedMs: 160,
    ...duplicate,
  };
  const b: Trial = { ...a, repeat: 2, evidence: { ...a.evidence, collection: false } };
  const group = summarize('click', [a, b]);
  assert.equal(group.outcome, 'duplicate');
  assert.equal(runStatus([group]), 'issues');
});
