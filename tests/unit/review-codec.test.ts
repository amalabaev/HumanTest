import assert from 'node:assert/strict';
import test from 'node:test';
import type { AuditReport, Evidence, Trial } from '../../src/core/types';
import {
  MAX_EVIDENCE_BYTES,
  MAX_REPORT_BYTES,
  ReviewInputError,
  evidenceJsonSchema,
  parseEvidence,
  parseJson,
  projectReport,
  type EvidenceReport,
} from '../../src/review/codec';

// 0.2.0 shape. The repeated email control is omitted from comparison, so
// this report intentionally has a gap between field ordinals.
function fixture(): AuditReport {
  const read: Evidence = {
    level: 'rest',
    origin: 'observed-list',
    finding: 'match',
    basis: 'token',
    collection: true,
    count: 1,
    stableReads: 3,
    pages: 2,
    fields: [
      { key: 'f1', kind: 'email', state: 'equal' },
      { key: 'f3', kind: 'city', state: 'equal' },
    ],
  };
  const first: Trial = {
    gesture: 'click',
    repeat: 1,
    outcome: 'confirmed',
    reasons: [],
    entry: 'dialog',
    transmission: structuredClone(read.fields),
    evidence: { ...structuredClone(read), level: 'sqlite', origin: 'test-database' },
    signals: { submissions: 1, writes: 1, accepted: 1, failed: 0, blocked: 0, rejected: 0, readAttempts: 4 },
    database: { state: 'matched', growth: 'one', reads: 4, surface: read },
    elapsedMs: 3280,
    firstSeenMs: 151,
    observedMs: 3180,
  };
  const second = structuredClone(first);
  second.gesture = 'enter-field';
  second.signals = { ...second.signals, accepted: 0, failed: 1, httpErrors: [500] };
  second.outcome = 'inconclusive';
  second.reasons = ['disagreement'];
  second.retryRisk = true;
  const items = [first, second];
  return {
    schema: 'humantest/v1',
    version: '0.2.0',
    language: 'fr',
    chromium: '153.0.8010.12',
    generatedAt: '2026-12-26T10:55:00.000Z',
    elapsedMs: 7910,
    settings: {
      gestures: ['click', 'enter-field'],
      repetitions: 1,
      observationMs: 3200,
      settleMs: 640,
      fullWindow: true,
    },
    runs: [
      {
        label: 'local',
        kind: 'local',
        status: 'partial',
        elapsedMs: 7550,
        results: items.map((t) => ({
          gesture: t.gesture,
          outcome: t.outcome,
          repeats: 1,
          consistent: true,
          severity: t.outcome === 'confirmed' ? 'pass' : 'unknown',
          trials: [t],
        })),
        followUp: {
          attempts: 2,
          reads: 4,
          status: 'pass',
          elapsedMs: 682,
          results: items.map((t) => ({
            gesture: t.gesture,
            repeat: t.repeat,
            level: 'sqlite',
            outcome: 'found',
            count: 1,
            stableReads: 2,
            fields: structuredClone(t.evidence.fields),
          })),
        },
      },
    ],
  };
}

function refuses(call: () => unknown, code: ReviewInputError['code']) {
  assert.throws(call, (error: unknown) => {
    assert.ok(error instanceof ReviewInputError);
    assert.equal(error.code, code);
    assert.equal(error.message, code);
    assert.equal(error.cause, undefined);
    assert.doesNotMatch(String(error.stack), /private-sentinel|invalid-sentinel/);
    return true;
  });
}

test('public conversion preserves both read channels, wire errors and the follow-up, without engine metadata', () => {
  const local = fixture();
  const snapshot = structuredClone(local);
  const output = projectReport(local);
  assert.deepEqual(local, snapshot);
  assert.equal(output.schema, 'humantest/evidence-v1');
  assert.equal(output.status, 'partial');
  assert.deepEqual(output.settings, local.settings);
  assert.deepEqual(
    output.trials.map((t) => t.gesture),
    ['click', 'enter-field'],
  );
  const t = output.trials[1];
  assert.deepEqual(t.transmission, local.runs[0].results[1].trials[0].transmission);
  assert.equal(t.evidence.level, 'sqlite');
  assert.equal(t.database?.surface?.level, 'rest');
  assert.equal(t.database?.growth, 'one');
  assert.deepEqual(t.signals.httpErrors, [500]);
  assert.equal(t.retryRisk, true);
  assert.deepEqual(output.followUp?.results, local.runs[0].followUp?.results);
  const bytes = JSON.stringify(output);
  assert.doesNotMatch(
    bytes,
    /0\.2\.0|153\.0|generatedAt|language|chromium|elapsedMs|observedMs|firstSeenMs|label|detail|version/,
  );
  assert.deepEqual(parseEvidence(parseJson(bytes, MAX_EVIDENCE_BYTES)), output);
  assert.equal(JSON.stringify(parseEvidence(output)), bytes);
  local.runs[0].results[0].trials[0].database!.surface!.fields[0].state = 'different';
  local.runs[0].followUp!.results[0].fields[0].state = 'different';
  local.settings.gestures.pop();
  assert.equal(JSON.stringify(output), bytes);
});

test('supports early exits, old settings and a single demonstration without inventing trials', () => {
  const local = fixture();
  const run = local.runs[0];
  run.kind = 'demo';
  run.label = 'erreur';
  run.results.pop();
  delete run.followUp;
  const group = run.results[0];
  group.outcome = 'skipped';
  group.severity = 'skip';
  group.trials[0] = {
    gesture: 'click',
    repeat: 1,
    detail: 'credentials',
    outcome: 'skipped',
    reasons: ['sensitive-action'],
    evidence: {
      level: 'none',
      origin: null,
      count: null,
      collection: false,
      basis: 'none',
      finding: 'insufficient',
      stableReads: 0,
      fields: [],
    },
    signals: { submissions: 0, writes: 0, accepted: 0, failed: 0, blocked: 0, rejected: 0, readAttempts: 0 },
    elapsedMs: 400,
    observedMs: 0,
    firstSeenMs: null,
    transmission: undefined,
  };
  delete local.settings.fullWindow;
  local.settings.repetitions = 2;
  const exported = projectReport(local);
  assert.equal(exported.settings.fullWindow, undefined);
  assert.equal(exported.trials.length, 1);
  assert.equal(exported.settings.gestures.length * exported.settings.repetitions, 4);
  assert.deepEqual(exported.trials[0].reasons, ['sensitive-action']);
  assert.doesNotMatch(JSON.stringify(exported), /credentials|erreur|transmission/);
  assert.deepEqual(parseEvidence(exported), exported);
});

test('full reports, exported evidence, checkpoints and collections do not share an input channel', () => {
  const report = fixture();
  const exported = projectReport(report);
  refuses(() => parseEvidence(report), 'invalid-evidence');
  refuses(() => projectReport(exported), 'invalid-report');
  const checkpoint = { schema: 'humantest/private-v1', probes: [{ path: '/private-sentinel' }] };
  for (const convert of [projectReport, parseEvidence]) refuses(() => convert(checkpoint), 'private-data');
  report.runs.push(structuredClone(report.runs[0]));
  refuses(() => projectReport(report), 'multiple-runs');
  report.runs = [];
  refuses(() => projectReport(report), 'invalid-report');
  refuses(() => projectReport({ schema: 'humantest/recheck-v1', results: [] }), 'invalid-report');
  refuses(() => parseEvidence({ ...exported, schema: 'humantest/evidence-v2' }), 'invalid-evidence');
});

test('additional properties fail closed at every nesting depth, including arrays and the database surface', () => {
  function visit(root: object, object: object, local: boolean) {
    for (const entry of Object.values(object))
      if (entry && typeof entry === 'object') visit(root, entry, local);
    Object.defineProperty(object, 'private-sentinel', {
      value: 'example@example.test',
      configurable: true,
      enumerable: true,
    });
    if (local) refuses(() => projectReport(root), 'invalid-report');
    else refuses(() => parseEvidence(root), 'invalid-evidence');
    Reflect.deleteProperty(object, 'private-sentinel');
  }
  const report = fixture();
  const projected = projectReport(report);
  visit(report, report, true);
  visit(projected, projected, false);
});

test('arbitrary values, labels, ordinals, paths and private URLs are rejected without echo', () => {
  for (const key of [
    'name',
    'f0',
    'f01',
    'f31',
    'f1\n',
    'f１',
    'private-sentinel',
    'https://example.test/',
    'C:\\private-sentinel',
  ]) {
    const report = fixture();
    report.runs[0].results[0].trials[0].database!.surface!.fields[0].key = key;
    refuses(() => projectReport(report), 'invalid-report');
    const exported = projectReport(fixture());
    exported.followUp!.results[0].fields[0].key = key;
    refuses(() => parseEvidence(exported), 'invalid-evidence');
  }
  for (const payload of [
    'private-sentinel',
    'email@example.test',
    'https://localhost/api/key',
    7,
    ['equal'],
    { value: 'equal' },
  ]) {
    const shared = projectReport(fixture());
    Object.assign(shared.trials[0].transmission![0], { state: payload });
    refuses(() => parseEvidence(shared), 'invalid-evidence');
    const nested = projectReport(fixture());
    Object.assign(nested.trials[1], { reasons: [payload] });
    refuses(() => parseEvidence(nested), 'invalid-evidence');
  }
});

test('duplicates, invented trials, invalid limits and follow-ups referencing missing trials are rejected', () => {
  const invalid: ((r: EvidenceReport) => unknown)[] = [
    (r) => r.settings.gestures.push('click'),
    (r) => r.settings.gestures.reverse(),
    (r) => r.settings.gestures.pop(),
    (r) => (r.settings.repetitions = 7),
    (r) => (r.settings.settleMs = r.settings.observationMs),
    (r) => (r.trials[1].repeat = 2),
    (r) => r.trials.reverse(),
    (r) => r.trials.push(r.trials[1]),
    (r) => (r.trials[0].evidence.fields[1].key = 'f1'),
    (r) => r.trials[0].transmission!.push(r.trials[0].transmission![0]),
    (r) => (r.trials[0].signals.accepted = 2),
    (r) => (r.trials[1].signals.httpErrors = [500, 503]),
    (r) => (r.trials[1].signals.httpErrors = [200]),
    (r) => (r.trials[0].signals.writes = 9),
    (r) => (r.trials[0].signals.blocked = -1),
    (r) => (r.trials[0].database!.reads = NaN),
    (r) => (r.trials[0].evidence.count = 1.25),
    (r) => (r.trials[0].evidence.stableReads = Infinity),
    (r) => (r.followUp!.results[0].repeat = 2),
    (r) => (r.followUp!.attempts = 3),
    (r) => (r.followUp!.attempts = 1),
    (r) => (r.followUp!.results[1].gesture = 'click'),
  ];
  for (const mutate of invalid) {
    const shared = projectReport(fixture());
    mutate(shared);
    refuses(() => parseEvidence(shared), 'invalid-evidence');
  }
  const raw = fixture();
  raw.runs[0].results[0].repeats = 2;
  refuses(() => projectReport(raw), 'invalid-report');
  raw.runs[0].results[0].repeats = 1;
  raw.runs[0].results[0].trials[0].gesture = 'type';
  refuses(() => projectReport(raw), 'invalid-report');
});

test('non-JSON objects cannot inject data through getters or inherited fields', () => {
  let calls = 0;
  const shared = projectReport(fixture());
  Object.defineProperty(shared.trials[0].signals, 'writes', {
    enumerable: true,
    get() {
      calls++;
      return 1;
    },
  });
  refuses(() => parseEvidence(shared), 'invalid-evidence');
  assert.equal(calls, 0);
  refuses(() => parseEvidence(Object.create(projectReport(fixture()))), 'invalid-evidence');
  const dirty = JSON.stringify(projectReport(fixture())).replace(
    '{',
    '{"__proto__":{"value":"private-sentinel"},',
  );
  refuses(() => parseEvidence(parseJson(dirty)), 'invalid-evidence');
});

test('JSON grammar is unambiguous with byte, nesting, encoding and duplicate-member bounds', () => {
  const sample = { value: ['quotes":\\', '[{}]:', 'é😀'], nested: { value: true } };
  const json = JSON.stringify(sample);
  const length = new TextEncoder().encode(json).length;
  assert.deepEqual(parseJson(json, length), sample);
  assert.deepEqual(parseJson('\uFEFF' + json), sample);
  refuses(() => parseJson(json, length - 1), 'too-large');
  refuses(() => parseJson(' '.repeat(MAX_EVIDENCE_BYTES) + '{}', MAX_EVIDENCE_BYTES), 'too-large');
  refuses(() => parseJson(' '.repeat(MAX_REPORT_BYTES) + '{}', MAX_REPORT_BYTES * 2), 'too-large');
  for (const input of [
    'invalid-sentinel',
    '{"private-sentinel":}',
    '{"k":[{"a":2,"a":3}]}',
    '{"key":5,"ke\\u0079":6}',
    '{"value":"\\ud800"}',
    '{"\\u0000":1}',
    '"\uFFFD"',
    '1e9999',
    '['.repeat(25) + ']'.repeat(25),
  ])
    refuses(() => parseJson(input), 'invalid-json');
});

test('the generated structural schema is closed, consistent with a shared report and independent per caller', () => {
  const first = evidenceJsonSchema();
  const original = JSON.stringify(first);
  const schema = JSON.parse(original);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.deepEqual(schema.required, ['schema', 'settings', 'status', 'trials']);
  assert.equal(schema.properties.trials.maxItems, 24);
  assert.deepEqual(schema.properties.schema.enum, [projectReport(fixture()).schema]);
  function check(node: unknown) {
    if (node && typeof node === 'object') {
      if ('type' in node && node.type === 'object')
        assert.ok('additionalProperties' in node && node.additionalProperties === false);
      for (const child of Object.values(node)) check(child);
    }
  }
  check(schema);
  assert.doesNotMatch(original, /elapsedMs|firstSeenMs|observedMs|generatedAt|chromium|"detail"|"label"/);
  (first.required as string[]).push('invalid-sentinel');
  assert.equal(JSON.stringify(evidenceJsonSchema()), original);
});
