import type { RecheckResult } from '../core/checkpoint';
import type { AuditReport, Evidence, FieldResult, GestureResult, Run, Signals, Trial } from '../core/types';
import type { EvidenceReport, EvidenceTrial } from './codec';
import { ReviewInputError } from './validation-json';

// Parse into new objects. Neither an input spread nor a cast can add a field to
// the shared file. Keep even optional properties explicit in these decoders.
type Schema = Record<string, unknown>;
type Decode<T> = ((input: unknown) => T) & { schema: Schema; optional: boolean };
type Shape<T> = { [K in keyof T]-?: Decode<T[K]> };

function rule<T>(schema: Schema, decode: (input: unknown) => T, optional = false): Decode<T> {
  return Object.assign(decode, { schema, optional });
}
function expect(condition: unknown): asserts condition {
  if (!condition) throw new Error('schema');
}
function data(input: object, key: string) {
  const field = Object.getOwnPropertyDescriptor(input, key);
  if (!field) return undefined;
  expect(field.enumerable && 'value' in field);
  return field.value as unknown;
}
function record<T extends object>(shape: Shape<T>): Decode<T> {
  const keys = Object.keys(shape) as (keyof T & string)[];
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: keys.filter((key) => !shape[key].optional),
    properties: Object.fromEntries(keys.map((key) => [key, shape[key].schema])),
  };
  return rule(schema, (input) => {
    expect(typeof input === 'object' && input !== null && !Array.isArray(input));
    const proto = Object.getPrototypeOf(input);
    expect(proto === Object.prototype || proto === null);
    expect(Reflect.ownKeys(input).every((key) => Object.hasOwn(shape, key)));
    const out = {} as T;
    for (const key of keys) {
      const value = shape[key](data(input, key));
      if (value !== undefined) out[key] = value;
    }
    return out;
  });
}
function list<T>(item: Decode<T>, max: number, min = 0): Decode<T[]> {
  const schema = {
    type: 'array',
    minItems: min,
    maxItems: max,
    items: item.schema,
  };
  return rule(schema, (input) => {
    expect(Array.isArray(input) && input.length >= min && input.length <= max);
    expect(Reflect.ownKeys(input).length === input.length + 1);
    const result: T[] = [];
    for (let i = 0; i < input.length; i++) result.push(item(data(input, String(i))));
    return result;
  });
}
function optional<T>(item: Decode<T>): Decode<T | undefined> {
  return rule(item.schema, (value) => (value === undefined ? undefined : item(value)), true);
}
function nullable<T>(item: Decode<T>): Decode<T | null> {
  return rule({ anyOf: [item.schema, { type: 'null' }] }, (value) => (value === null ? null : item(value)));
}
function labels<const T extends string[]>(...allowed: T): Decode<T[number]> {
  const set = new Set<string>(allowed);
  return rule({ type: 'string', enum: allowed }, (value) => {
    expect(typeof value === 'string' && set.has(value));
    return value;
  });
}
function uint(max: number, min = 0): Decode<number> {
  return rule({ type: 'integer', minimum: min, maximum: max }, (value) => {
    expect(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max);
    return value || 0;
  });
}
function text(pattern: RegExp): Decode<string> {
  return rule({ type: 'string', pattern: pattern.source }, (value) => {
    expect(typeof value === 'string' && pattern.test(value));
    return value;
  });
}
const boolean = rule({ type: 'boolean' }, (value) => {
  expect(typeof value === 'boolean');
  return value;
});
const flag = rule<true>({ const: true }, (value) => {
  expect(value === true);
  return true;
});

const gesture = labels('click', 'type', 'enter-button', 'enter-field');
function gestureOrder() {
  const first = 'click';
  const max = 4;
  const parse = list(gesture, max, 1);
  // Express the required first item for every permitted length. Explicitly
  // bounded tuples work with CI validators that enforce strict tuple sizes.
  const oneOf = Array.from({ length: max }, (_, i) => ({
    minItems: i + 1,
    maxItems: i + 1,
    prefixItems: [{ const: first }, ...Array(i).fill(true)],
  }));
  return rule({ ...parse.schema, uniqueItems: true, oneOf }, (value) => {
    const order = parse(value);
    expect(order[0] === first && new Set(order).size === order.length);
    return order;
  });
}
const status = labels('pass', 'issues', 'partial');
const outcome = labels(
  'confirmed',
  'observed',
  'extra-signals',
  'wrong-value',
  'duplicate',
  'rejected',
  'unseen',
  'inconclusive',
  'skipped',
  'unstable',
);
const reason = labels(
  'no-form',
  'multiple-forms',
  'ambiguous-submit',
  'sensitive-action',
  'unsupported-control',
  'required-input',
  'ambiguous-gesture',
  'validation-failed',
  'changed-form',
  'unchecked-fields',
  'no-gesture-effect',
  'before-submit',
  'navigation',
  'deadline',
  'blocked-origin',
  'unfit-target',
  'browser-session',
  'no-independent-read',
  'filtered',
  'single-record',
  'disagreement',
  'no-write',
  'no-observable-result',
  'some-fields-hidden',
  'no-identifier',
  'unfinished',
  'transient-error',
  'late-change',
  'unstable-result',
  'invalid-reply',
  'unreadable',
  'changed-intent',
  'submission-only',
  'no-collection',
  'limited-sample',
  'repeated-send',
  'too-many-requests',
  'network-error',
  'error-with-records',
  'reference-unavailable',
  'sqlite-absent',
  'sqlite-ambiguous',
  'sqlite-unsupported',
  'sqlite-unavailable',
  'sqlite-prior',
  'sqlite-no-growth',
  'sqlite-extra-rows',
  'not-observed-in-window',
  'method-rejected',
  'stale-data',
  'unsupported-action',
);
const controls = record<AuditReport['settings']>({
  gestures: gestureOrder(),
  repetitions: uint(6, 1),
  observationMs: uint(60_000, 400),
  settleMs: uint(59_000, 120),
  fullWindow: optional(boolean),
});
const counter = uint(1_000_000);
const duration = uint(2_147_483_647);
const repeat = uint(6, 1);
const fields = list(
  record<FieldResult>({
    // A repeated confirmation input can leave a gap in the ordinals.
    key: text(/^f(?:[1-9]|[12]\d|30)$/),
    kind: labels(
      'email',
      'name',
      'first',
      'last',
      'title',
      'author',
      'publisher',
      'company',
      'phone',
      'city',
      'postal',
      'address',
      'note',
      'number',
      'date',
      'url',
      'text',
      'choice',
      'boolean',
    ),
    state: labels('equal', 'different', 'hidden'),
  }),
  30,
);
const evidence = record<Evidence>({
  level: labels(
    'rest',
    'graphql',
    'html',
    'local-storage',
    'indexed-db',
    'session-storage',
    'sqlite',
    'form-only',
    'none',
  ),
  origin: nullable(
    labels(
      'navigation',
      'observed-list',
      'observed-detail',
      'write-location',
      'collection',
      'project',
      'browser-store',
      'query',
      'linked-list',
      'list-and-detail',
      'test-database',
      'response-list',
    ),
  ),
  basis: labels('token', 'distinctive-value', 'response-id', 'new-identity', 'none'),
  finding: labels('match', 'different', 'multiple', 'unseen', 'unrelated', 'insufficient'),
  count: nullable(counter),
  collection: boolean,
  stableReads: counter,
  pages: optional(uint(1_000_000, 1)),
  fields,
});
const signals = record<Signals>({
  submissions: uint(1000),
  writes: uint(8),
  accepted: uint(8),
  rejected: uint(8),
  failed: uint(8),
  httpErrors: optional(list(uint(599, 400), 8)),
  readAttempts: counter,
  blocked: counter,
});
const database = record<NonNullable<Trial['database']>>({
  state: labels('matched', 'absent', 'ambiguous', 'unsupported', 'unavailable', 'prior'),
  reads: counter,
  growth: optional(labels('one', 'none', 'more')),
  surface: optional(evidence),
});
const kept = {
  gesture,
  repeat,
  outcome,
  reasons: list(reason, 12),
  signals,
  evidence,
  database: optional(database),
  transmission: optional(fields),
  unchecked: optional(uint(256)),
  afterExit: optional(labels('verified', 'changed', 'unavailable')),
  retryRisk: optional(flag),
  entry: optional(labels('new-link', 'dialog')),
} satisfies Shape<EvidenceTrial>;
const trial = record<EvidenceTrial>(kept);
const later = record<RecheckResult>({
  gesture,
  repeat,
  level: labels('rest', 'graphql', 'html', 'sqlite'),
  outcome: labels('found', 'missing', 'changed', 'multiple', 'other-identity', 'unknown'),
  count: nullable(counter),
  stableReads: counter,
  fields,
  sameIdentity: optional(boolean),
  initial: optional(labels('wrong-value', 'duplicate', 'unseen', 'observed')),
  initialCount: optional(counter),
  prior: optional(
    labels(
      'confirmed',
      'observed',
      'extra-signals',
      'wrong-value',
      'duplicate',
      'rejected',
      'unseen',
      'inconclusive',
    ),
  ),
  reason: optional(
    labels(
      'form-changed',
      'query-unavailable',
      'limited',
      'unstable',
      'unreadable',
      'conflict',
      'wrong-scope',
      'stale',
      'not-located',
      'scope-ambiguous',
      'hidden-fields',
      'no-identity',
    ),
  ),
});
type FollowUp = NonNullable<EvidenceReport['followUp']>;
const follow = { attempts: uint(24, 1), status, results: list(later, 24) };
const shared = record<EvidenceReport>({
  schema: labels('humantest/evidence-v1'),
  settings: controls,
  status,
  trials: list(trial, 24, 1),
  followUp: optional(record<FollowUp>(follow)),
});

/** Generated from the same structural rules accepted by the public parser.
 * Relations between values are checked separately in validate(). */
export function evidenceJsonSchema(): Schema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'HumanTest shared evidence v1',
    $comment:
      'Structural checks only. Use parseJson with MAX_EVIDENCE_BYTES and parseEvidence to validate encoding, duplicate keys, ordering, repetitions, counter consistency, field ordinals and follow-up references. This file cannot establish authenticity or prove a fix.',
    ...structuredClone(shared.schema),
  };
}

// Only the local side accepts run metadata. Drop it all before export.
const fullTrial = record<Trial>({
  ...kept,
  detail: optional(
    labels(
      'account',
      'communication',
      'payment',
      'destructive',
      'external-target',
      'privileged',
      'credentials',
      'consent',
      'editing',
    ),
  ),
  elapsedMs: duration,
  observedMs: duration,
  firstSeenMs: nullable(duration),
});
const gestureGroup = record<GestureResult>({
  gesture,
  outcome,
  severity: labels('pass', 'warning', 'fail', 'unknown', 'skip'),
  repeats: repeat,
  consistent: boolean,
  trials: list(fullTrial, 6, 1),
});
const run = record<Run>({
  kind: labels('local', 'demo'),
  label: text(/^[a-z0-9_-]{1,64}$/),
  elapsedMs: duration,
  status,
  results: list(gestureGroup, 4, 1),
  followUp: optional(record<NonNullable<Run['followUp']>>({ ...follow, reads: counter, elapsedMs: duration })),
});
const local = record<AuditReport>({
  schema: labels('humantest/v1'),
  version: text(/^\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[0-9a-z.-]{1,40})?$/i),
  generatedAt: text(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/),
  language: labels('en', 'fr'),
  chromium: text(/^\d{1,8}(?:\.\d{1,8}){0,4}$/),
  elapsedMs: duration,
  settings: controls,
  runs: list(run, 1, 1),
});

function checkFieldKeys(values: FieldResult[]) {
  expect(new Set(values.map((f) => f.key)).size === values.length);
}
function slot(value: Pick<Trial, 'gesture' | 'repeat'>) {
  return value.gesture + ':' + value.repeat;
}

/** The runner may stop early. Preserve missing trials for the comparison;
 * never fill a gap by changing trial numbers or trusting a group summary. */
function validate(report: EvidenceReport) {
  const { settings, trials, followUp } = report;
  const { gestures, repetitions, observationMs, settleMs } = settings;
  expect(observationMs >= settleMs + 100);
  const slots = new Set<string>();
  let index = -1;
  let last = 0;
  for (const item of trials) {
    const next = gestures.indexOf(item.gesture);
    expect(next >= 0 && next >= index);
    if (next !== index) last = 0;
    expect(item.repeat === ++last && item.repeat <= repetitions);
    index = next;
    slots.add(slot(item));
    const s = item.signals;
    // An interrupted request may already have had a response.
    expect(
      s.accepted + s.rejected <= s.writes && s.failed <= s.writes && (s.httpErrors?.length ?? 0) <= s.writes,
    );
    checkFieldKeys(item.evidence.fields);
    if (item.transmission) checkFieldKeys(item.transmission);
    if (item.database?.surface) checkFieldKeys(item.database.surface.fields);
  }
  if (followUp) {
    expect(followUp.attempts <= trials.length && followUp.results.length <= followUp.attempts);
    for (const row of followUp.results) {
      expect(slots.delete(slot(row)));
      checkFieldKeys(row.fields);
    }
  }
  return report;
}

function rejectPrivate(value: unknown) {
  if (value && typeof value === 'object' && data(value, 'schema') === 'humantest/private-v1')
    throw new ReviewInputError('private-data');
}
export function fromEvidence(input: unknown): EvidenceReport {
  rejectPrivate(input);
  return validate(shared(input));
}
export function fromReport(input: unknown): EvidenceReport {
  rejectPrivate(input);
  if (input && typeof input === 'object' && data(input, 'schema') === 'humantest/v1') {
    const runs = data(input, 'runs');
    if (Array.isArray(runs) && runs.length > 1) throw new ReviewInputError('multiple-runs');
  }
  const report = local(input);
  const { results, status, followUp } = report.runs[0];
  const trials: EvidenceTrial[] = [];
  for (const group of results) {
    expect(group.repeats === group.trials.length);
    for (const [i, item] of group.trials.entries()) {
      expect(item.gesture === group.gesture && item.repeat === i + 1);
      const { elapsedMs: _duration, firstSeenMs: _first, observedMs: _window, detail: _detail, ...row } = item;
      trials.push(row);
    }
  }
  return validate({
    schema: 'humantest/evidence-v1',
    settings: report.settings,
    status,
    trials,
    ...(followUp
      ? { followUp: { attempts: followUp.attempts, status: followUp.status, results: followUp.results } }
      : {}),
  });
}
