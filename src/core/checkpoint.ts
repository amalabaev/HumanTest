import { createHash } from 'node:crypto';
import type { ExpectedField, Gesture } from '../form/types';
import {
  GESTURES,
  VERSION,
  type FieldResult,
  type Language,
  type RunOptions,
  type Trial,
  type Verdict,
} from './types';
import type { ReadSample, Source } from '../evidence/types';
import type { JudgedRead } from './decision';
import { HumanTestError, readAllowed, writeAllowed } from './rules';

export type RecheckLevel = Extract<Source, 'rest' | 'graphql' | 'html' | 'sqlite'>;
/** Omitted on a single conforming record, including HTTP disagreements. */
export interface InitialObservation {
  initial?: 'wrong-value' | 'duplicate' | 'unseen' | 'observed';
  initialCount?: number;
}
interface SyntheticIntent {
  gesture: Gesture;
  repeat: number;
  /** Private synthetic suffix, required to regenerate the intent. */
  nonce: string;
  intent: string;
}
export type PriorVerdict = Exclude<Verdict, 'skipped' | 'unstable'>;
/** Private anchors for an explicitly authorized first database lookup later.
 * No database selection or read permission is conveyed by an anchor. */
export interface LookupMarker extends SyntheticIntent {
  prior: PriorVerdict;
}
export interface CheckpointProbe extends InitialObservation, SyntheticIntent {
  level: RecheckLevel;
  path: string;
  origin: 'page' | 'api' | 'database';
  queryTag?: string;
  /** Digest of the originally observed detail path. Never store a record ID. */
  detailTag?: string;
  /** The same row must explicitly link its detail again on a later check. */
  rowLink?: true;
  branch: string;
  /** Salted, synthetic comparison tags. No raw record identifiers. */
  identities: string[];
}
export interface Checkpoint {
  schema: 'humantest/private-v1';
  version: string;
  createdAt: string;
  targetTag: string;
  attempts: number;
  probes: CheckpointProbe[];
  markers?: LookupMarker[];
}
export type RecheckOutcome = 'found' | 'missing' | 'changed' | 'multiple' | 'other-identity' | 'unknown';
export type RecheckReason =
  | 'form-changed'
  | 'query-unavailable'
  | 'limited'
  | 'unstable'
  | 'unreadable'
  | 'conflict'
  | 'wrong-scope'
  | 'stale'
  | 'not-located'
  | 'scope-ambiguous'
  | 'hidden-fields'
  | 'no-identity';
export interface RecheckResult extends InitialObservation {
  /** Initial Web verdict only when looking in SQLite for the first time. */
  prior?: PriorVerdict;
  gesture: Gesture;
  repeat: number;
  level: RecheckLevel;
  outcome: RecheckOutcome;
  reason?: RecheckReason;
  count: number | null;
  stableReads: number;
  fields: FieldResult[];
  /** True only where both snapshots exposed comparable record IDs. */
  sameIdentity?: boolean;
}
/** A stable record can be visible even if a field cannot be verified. */
export function isVisibleResult(row: RecheckResult) {
  return (
    row.outcome === 'found' ||
    row.outcome === 'changed' ||
    row.outcome === 'multiple' ||
    row.outcome === 'other-identity' ||
    (row.outcome === 'unknown' && row.reason === 'hidden-fields' && row.count === 1)
  );
}
export interface RecheckReport {
  schema: 'humantest/recheck-v1';
  /** No pre-write database baseline or prior SQLite identity exists. */
  lookup?: true;
  version: string;
  language: Language;
  generatedAt: string;
  initialAt: string;
  elapsedMs: number;
  attempts: number;
  reads: number;
  status: 'pass' | 'issues' | 'partial';
  results: RecheckResult[];
}
export function digest(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}
export function routeTag(target: string) {
  const url = new URL(target);
  return digest(url.pathname + url.search + url.hash);
}
export function intentTag(fields: ExpectedField[]) {
  return digest(
    JSON.stringify(
      fields.map((f) => [
        f.key,
        f.kind,
        f.value,
        f.displayValues || [],
        f.aliases.slice().sort(),
        f.controlLabel,
      ]),
    ),
  );
}
export function branchTag(sample: ReadSample) {
  return digest(
    JSON.stringify([
      sample.source,
      sample.shape,
      sample.hints ?? [],
      sample.source === 'html' ? sample.key.split('|').at(-1) : sample.source === 'sqlite' ? sample.key : '',
    ]),
  );
}
export const detailTag = (nonce: string, path: string) => digest(nonce + '\0' + path);
/** Store only simple, local collection paths with a bounded set of non-secret
 * pagination arguments. Never store a GraphQL document, profile, body, cookie,
 * selected label, original ID, host, absolute URL or HTTP header. */
export function safeReadPath(path: string) {
  if (!/^\/(?!\/)[a-z0-9._/-]{0,220}(?:\?[a-z0-9=_.&-]{1,160})?$/i.test(path)) return false;
  const url = new URL(path, 'http://127.0.0.1');
  if (url.pathname + url.search !== path || !readAllowed(url) || !writeAllowed(url)) return false;
  if (
    url.pathname
      .split('/')
      .some(
        (name) =>
          name.startsWith('.') ||
          name.length > 50 ||
          /^(?:login|account|password|invite|private|admin|secret|token|session|user-settings|debug|logout|download|export)$/i.test(
            name,
          ),
      )
  )
    return false;
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length > 1) return false;
    if (
      /^(?:_?page|p|_?limit|per_?page|page_?size|size|offset|skip|take)$/i.test(key) &&
      /^\d{1,6}$/.test(value)
    )
      continue;
    if (/^(?:sort|order|orderBy|direction|locale|lang|format)$/i.test(key) && /^[a-z_-]{1,32}$/i.test(value))
      continue;
    return false;
  }
  return true;
}
/** A fresh read is useful even when the first result was a defect. A single
 * accepted write that is not yet visible can also be checked later, but only
 * when the original read covered the linked collection and the marker was sent. */
export function canRevisit(trial: Trial) {
  if (trial.unchecked || !trial.evidence.collection || trial.evidence.stableReads < 2) return false;
  if (!['rest', 'html', 'graphql', 'sqlite'].includes(trial.evidence.level)) return false;
  if (trial.database && (trial.evidence.level !== 'sqlite' || trial.database.state !== 'matched')) return false;
  if (trial.outcome === 'unseen') {
    return (
      trial.evidence.level !== 'sqlite' &&
      trial.evidence.finding === 'unseen' &&
      trial.signals.writes === 1 &&
      trial.signals.accepted === 1 &&
      !!trial.transmission?.some((f) => f.state === 'equal')
    );
  }
  if (trial.outcome === 'observed' && trial.reasons.includes('some-fields-hidden')) {
    return (
      trial.evidence.count === 1 &&
      ['token', 'distinctive-value'].includes(trial.evidence.basis) &&
      trial.evidence.fields.some((f) => f.state === 'hidden') &&
      trial.evidence.fields.some((f) => f.state === 'equal')
    );
  }
  return (
    ['confirmed', 'extra-signals', 'wrong-value', 'duplicate'].includes(trial.outcome) ||
    trial.retryRisk === true ||
    (trial.outcome === 'observed' &&
      trial.reasons.some((reason) => reason === 'sqlite-no-growth' || reason === 'sqlite-extra-rows'))
  );
}
/** Do not expose the nonce, lookup path or database metadata in a report. */
export function initialObservation(p: InitialObservation): InitialObservation {
  return p.initial ? { initial: p.initial, initialCount: p.initialCount } : {};
}
function sentMarker(trial: Trial, fields: ExpectedField[], nonce: string) {
  return fields.some(
    (f) =>
      f.distinctive &&
      f.value.toLowerCase().includes(nonce) &&
      trial.transmission?.some((s) => s.key === f.key && s.kind === f.kind && s.state === 'equal'),
  );
}
export function retainIntent(trial: Trial, nonce: string, fields: ExpectedField[], options: RunOptions) {
  if (
    !options.retain ||
    options.database ||
    trial.database ||
    trial.unchecked ||
    trial.outcome === 'skipped' ||
    trial.outcome === 'unstable' ||
    !trial.signals.writes ||
    trial.signals.blocked ||
    trial.reasons.some((reason) =>
      ['before-submit', 'blocked-origin', 'too-many-requests', 'sensitive-action', 'navigation'].includes(
        reason,
      ),
    ) ||
    !sentMarker(trial, fields, nonce)
  )
    return;
  options.retain({
    gesture: trial.gesture,
    repeat: trial.repeat,
    nonce,
    intent: intentTag(fields),
    prior: trial.outcome,
  });
}
export function captureProbe(
  trial: Trial,
  best: JudgedRead | undefined,
  nonce: string,
  fields: ExpectedField[],
  options: RunOptions,
) {
  const target = best?.target;
  if (
    !best ||
    !canRevisit(trial) ||
    best.sample.auxiliary ||
    best.sample.stale ||
    !best.match.enumerable ||
    trial.evidence.level !== best.sample.source ||
    (options.database && best.sample.source !== 'sqlite')
  )
    return;
  const count = best.match.count;
  const initial: InitialObservation = {};
  if (trial.outcome === 'unseen') {
    if (
      count !== 0 ||
      !best.sample.linked ||
      best.match.finding !== 'unseen' ||
      !sentMarker(trial, fields, nonce)
    )
      return;
    initial.initial = 'unseen';
    initial.initialCount = 0;
  } else {
    if (!['token', 'distinctive-value'].includes(best.match.basis)) return;
    if (trial.outcome === 'duplicate') {
      if (count < 2 || count > 1000 || best.match.finding !== 'multiple') return;
    } else if (count !== 1) return;
    if (
      trial.outcome === 'wrong-value' ||
      trial.outcome === 'duplicate' ||
      (trial.outcome === 'observed' && trial.reasons.includes('some-fields-hidden'))
    ) {
      if (trial.outcome === 'observed' && !best.sample.linked) return;
      initial.initial = trial.outcome;
      initial.initialCount = count;
    }
  }
  if (best.sample.source === 'sqlite') {
    if (options.database)
      options.capture?.({
        ...initial,
        gesture: trial.gesture,
        repeat: trial.repeat,
        nonce,
        intent: intentTag(fields),
        path: '',
        origin: 'database',
        level: 'sqlite',
        branch: branchTag(best.sample),
        identities: [],
      });
    return;
  }
  if (!target) return;
  const url = new URL(target.url);
  const path = url.pathname + url.search;
  if (!safeReadPath(path) || path.toLowerCase().includes(nonce)) return;
  const detail = count === 1 && best.detail?.target ? new URL(best.detail.target.url) : undefined;
  if (
    detail &&
    (detail.origin !== url.origin || detail.search || detail.hash || !safeReadPath(detail.pathname))
  )
    return;
  const probe: CheckpointProbe = {
    ...initial,
    gesture: trial.gesture,
    repeat: trial.repeat,
    nonce,
    intent: intentTag(fields),
    path,
    origin: url.origin === new URL(options.target).origin ? 'page' : 'api',
    level: best.sample.source as RecheckLevel,
    branch: branchTag(best.sample),
    identities: count === 1 ? best.fingerprints.slice(0, 1) : [],
    ...(detail ? { detailTag: detailTag(nonce, detail.pathname) } : {}),
    ...(detail && best.detail?.target?.rowLink ? { rowLink: true as const } : {}),
    ...(target.payload ? { queryTag: digest(target.payload) } : {}),
  };
  options.capture?.(probe);
}
export function makeCheckpoint(
  target: string,
  createdAt: string,
  attempts: number,
  probes: CheckpointProbe[],
  markers?: LookupMarker[],
): Checkpoint {
  return {
    schema: 'humantest/private-v1',
    version: VERSION,
    createdAt,
    targetTag: routeTag(target),
    attempts,
    probes,
    ...(markers?.length ? { markers } : {}),
  };
}

const hex = (v: unknown, n = 64) => typeof v === 'string' && v.length === n && /^[a-f0-9]+$/.test(v);
const validNum = (v: unknown, max: number) => Number.isInteger(v) && Number(v) > 0 && Number(v) <= max;
function validIntent(p: SyntheticIntent) {
  return !!p && GESTURES.includes(p.gesture) && validNum(p.repeat, 6) && hex(p.nonce, 12) && hex(p.intent);
}
function validMarkers(data: Checkpoint) {
  const entries = data.markers;
  if (entries === undefined) return true;
  if (
    !Array.isArray(entries) ||
    entries.length > data.attempts ||
    data.probes.some((p) => p.level === 'sqlite')
  )
    return false;
  const seen = new Set<string>();
  const positions = new Set(data.probes.map((p) => p.gesture + '|' + p.repeat));
  for (const m of entries) {
    if (
      !validIntent(m) ||
      ![
        'confirmed',
        'observed',
        'extra-signals',
        'wrong-value',
        'duplicate',
        'rejected',
        'unseen',
        'inconclusive',
      ].includes(m.prior)
    )
      return false;
    const position = m.gesture + '|' + m.repeat;
    if (seen.has(m.nonce) || seen.has(position)) return false;
    seen.add(m.nonce);
    seen.add(position);
    positions.add(position);
    for (const p of data.probes) {
      const same = p.gesture === m.gesture && p.repeat === m.repeat;
      if (
        same !== (p.nonce === m.nonce) ||
        (same && (p.intent !== m.intent || (p.initial && p.initial !== m.prior)))
      )
        return false;
    }
  }
  return positions.size <= data.attempts;
}
function validInitial(p: CheckpointProbe) {
  if (p.initial === undefined) return p.initialCount === undefined;
  if (p.initial === 'wrong-value' || p.initial === 'observed') return p.initialCount === 1;
  if (p.identities.length || p.detailTag !== undefined) return false;
  if (p.initial === 'duplicate') return validNum(p.initialCount, 1000) && p.initialCount! >= 2;
  return p.initial === 'unseen' && p.initialCount === 0 && p.level !== 'sqlite';
}
export function decodeCheckpoint(text: string): Checkpoint {
  const fail = () => {
    throw new HumanTestError('bad-checkpoint');
  };
  if (text.length > 100_000) return fail();
  let data: Checkpoint;
  try {
    data = JSON.parse(text);
  } catch {
    return fail();
  }
  if (
    !data ||
    data.schema !== 'humantest/private-v1' ||
    // The evidence protocol changed in 0.3, the private marker format did not.
    (data.version !== VERSION && data.version !== '0.2.0') ||
    typeof data.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(data.createdAt)) ||
    new Date(data.createdAt).toISOString() !== data.createdAt ||
    !hex(data.targetTag) ||
    !validNum(data.attempts, 24) ||
    !Array.isArray(data.probes) ||
    data.probes.length > data.attempts
  )
    return fail();
  const seen = new Set<string>();
  for (const p of data.probes) {
    if (
      !validIntent(p) ||
      typeof p.path !== 'string' ||
      (p.level === 'sqlite'
        ? p.origin !== 'database' || p.path !== ''
        : !safeReadPath(p.path) || !['page', 'api'].includes(p.origin)) ||
      !['html', 'rest', 'graphql', 'sqlite'].includes(p.level) ||
      !hex(p.branch) ||
      (p.level === 'graphql' ? !hex(p.queryTag) : p.queryTag !== undefined) ||
      !Array.isArray(p.identities) ||
      p.identities.length > 1 ||
      p.identities.some((v) => !hex(v)) ||
      !validInitial(p) ||
      (p.detailTag !== undefined && (!hex(p.detailTag) || p.level !== 'rest' || p.identities.length !== 1)) ||
      (p.rowLink !== undefined && (p.rowLink !== true || p.detailTag === undefined)) ||
      (p.level === 'sqlite' && p.identities.length !== 0) ||
      seen.has(p.nonce) ||
      seen.has(p.gesture + '|' + p.repeat)
    )
      return fail();
    seen.add(p.nonce);
    seen.add(p.gesture + '|' + p.repeat);
  }
  if (!validMarkers(data)) return fail();
  return data;
}
