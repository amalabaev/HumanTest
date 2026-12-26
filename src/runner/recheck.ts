import type { Browser, Page } from 'playwright';
import { setTimeout as rest } from 'node:timers/promises';
import {
  branchTag,
  decodeCheckpoint,
  detailTag,
  digest,
  initialObservation,
  intentTag,
  routeTag,
  safeReadPath,
  type Checkpoint,
  type CheckpointProbe,
  type LookupMarker,
  type RecheckReason,
  type RecheckReport,
  type RecheckResult,
} from '../core/checkpoint';
import { VERSION, type Language, type RunOptions, type Signals } from '../core/types';
import { hasFilters, HumanTestError, optionsFor } from '../core/rules';
import { Observations, type Evaluation } from '../core/decision';
import { discoverForm } from '../form';
import { Guard } from './guard';
import { Journal, type ReadTarget } from './journal';
import { Reader, readTimeout, type Reading } from './read';
import { newContext, prepare } from './session';
import { lookupDatabase } from './database';
import { collectionParent } from '../evidence/created-links';
import { observedRowLink } from './linked-detail';
import { matchSample } from '../evidence/match';
import type { ReadSample } from '../evidence/types';
import type { ExpectedField } from '../form/types';

interface Active {
  probe: CheckpointProbe;
  observer: Observations;
  fields: ExpectedField[];
  sample?: Evaluation;
  /** Track a first SQLite lookup without inventing a pre-write baseline. */
  lookup?: { selection?: string; absent?: boolean; problem?: RecheckReason };
}
interface Group {
  target: ReadTarget;
  active: Active[];
}

const none: Signals = {
  accepted: 0,
  blocked: 0,
  failed: 0,
  readAttempts: 0,
  rejected: 0,
  submissions: 0,
  writes: 0,
};
function unknown(probe: CheckpointProbe, reason: RecheckReason): RecheckResult {
  return {
    ...initialObservation(probe),
    gesture: probe.gesture,
    repeat: probe.repeat,
    level: probe.level,
    outcome: 'unknown',
    reason,
    fields: [],
    count: null,
    stableReads: 0,
  };
}
function check(signal?: AbortSignal) {
  if (signal?.aborted) throw new HumanTestError('cancelled');
}

export function verifiedTarget(
  probe: CheckpointProbe,
  options: RunOptions,
  observed: ReadTarget[],
): ReadTarget | undefined {
  if (probe.level === 'sqlite') return;
  const base = probe.origin === 'page' ? options.target : options.apiOrigin;
  if (!base) return;
  const url = new URL(probe.path, base);
  if (url.origin !== new URL(base).origin) return;
  if (probe.level === 'graphql') {
    // Never deserialize a query from the checkpoint. The same read must be
    // observed again on this fresh copy of the app, before any input.
    const current = observed.find(
      (t) =>
        t.url === url.href &&
        t.channel === 'graphql' &&
        t.query?.type === 'query' &&
        t.payload &&
        digest(t.payload) === probe.queryTag,
    );
    if (current) return { ...current, linked: true, operations: [], replyIds: [] };
    return;
  }
  return {
    key: 'recheck|' + url.href,
    url: url.href,
    origin: probe.level === 'html' ? 'navigation' : 'observed-list',
    channel: probe.level,
    partial: hasFilters(url),
    linked: true,
    priority: 90,
    replyIds: [],
  };
}
async function rebuild(page: Page, probe: CheckpointProbe, o: RunOptions): Promise<Active | undefined> {
  const discovery = await discoverForm(page, {
    token: probe.nonce,
    form: o.form,
    submit: o.submit,
    index: o.index,
  });
  if (!discovery.ok || discovery.plan.editing || discovery.plan.unchecked) return;
  const fields = discovery.plan.fields.filter((f) => !f.confirmation);
  if (intentTag(fields) !== probe.intent) return;
  // Old rows are exactly what we need here. Never subtract the current page's
  // pre-existing records as in an initial creation audit.
  return { probe, fields, observer: new Observations(fields, probe.nonce, new Map()) };
}
function advance(item: Active, collection: Reading[], details: Reading[] = []) {
  const reads: Reading[] = [];
  for (const r of collection) {
    if (r.sample.source !== item.probe.level || r.sample.auxiliary || branchTag(r.sample) !== item.probe.branch)
      continue;
    reads.push({ ...r, sample: { ...r.sample, linked: true } });
  }
  item.sample = item.observer.push([...reads, ...details], [], Date.now());
}
/** A detail from the original run must be recovered from a unique row of
 * the same collection, with the same identity and exact observed path.
 * All comparisons happen before I/O. No speculative requests. */
function pairedTarget(item: Active, collection: Reading[]): ReadTarget | undefined {
  const { probe, fields } = item;
  if (probe.level !== 'rest' || !probe.detailTag) return;
  const lists = collection.filter(
    (r) =>
      r.sample.source === 'rest' &&
      r.sample.shape === 'collection' &&
      !r.sample.partial &&
      !r.sample.auxiliary &&
      !r.sample.stale &&
      branchTag(r.sample) === probe.branch,
  );
  if (lists.length !== 1 || !lists[0].target) return;
  const list = lists[0];
  let ids: string[] = [];
  const match = matchSample(list.sample, {
    fields,
    token: probe.nonce,
    trackIdentities: (value) => {
      ids = value;
    },
  });
  if (
    !match.enumerable ||
    match.count !== 1 ||
    !match.unobserved.length ||
    ids.length !== 1 ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(ids[0]) ||
    digest(probe.nonce + '\0' + ids[0]) !== probe.identities[0]
  )
    return;
  const base = new URL(list.target!.url);
  const parent = collectionParent(base);
  if (!parent) return;
  for (const ending of ['', '/', '.json', '.json/']) {
    const path = parent + '/' + ids[0] + ending;
    if (!safeReadPath(path) || detailTag(probe.nonce, path) !== probe.detailTag) continue;
    const url = new URL(path, base);
    if (url.origin !== base.origin || url.pathname !== path) return;
    if (probe.rowLink && observedRowLink(list.sample, ids[0]) !== url.href) return;
    return {
      key: 'detail|' + url.href,
      url: url.href,
      origin: 'observed-detail',
      channel: 'rest',
      linked: true,
      partial: false,
      priority: 90,
      replyIds: ids,
      ...(probe.rowLink ? { rowLink: true as const } : {}),
    };
  }
}
function directDatabaseRead(item: Active, options: RunOptions): Reading[] {
  const { probe } = item;
  const result = lookupDatabase(options.database!, item.fields, probe.nonce);
  if (item.lookup) {
    const state = item.lookup;
    if (result.state !== 'matched' && result.state !== 'absent') {
      state.problem = 'scope-ambiguous';
      return [];
    }
    const selection =
      result.state === 'matched' ? branchTag(result.sample) : digest(JSON.stringify(result.searchedKeys));
    if (
      state.selection !== undefined &&
      (selection !== state.selection || state.absent !== (result.state === 'absent'))
    ) {
      state.problem = 'unstable';
      return [];
    }
    state.absent = result.state === 'absent';
    state.selection = probe.branch = selection;
    if (state.absent) return [];
  }
  if (result.state === 'matched') return [{ origin: 'test-database', sample: result.sample }];
  if (result.state !== 'absent') return [];
  // A renamed table or a changed schema cannot prove that a row went missing.
  const samples: ReadSample[] = result.searchedKeys.map((key) => ({
    key,
    source: 'sqlite',
    partial: false,
    shape: 'collection',
    linked: true,
    records: [],
  }));
  return samples
    .filter((s) => branchTag(s) === probe.branch)
    .map((sample) => ({ origin: 'test-database', sample }));
}
/** Read only detail URLs already established for the corresponding probes.
 * Bound concurrency to the same three requests as a normal browser check. */
async function revisitGroup(group: Group, reads: Reading[], reader: Reader, o: RunOptions, deadline: number) {
  const limit = readTimeout(o.observationMs, 1200);
  for (let start = 0; start < group.active.length; start += 3) {
    check(o.signal);
    await Promise.all(
      group.active.slice(start, start + 3).map(async (item) => {
        const target = pairedTarget(item, reads);
        const remaining = deadline - Date.now();
        const details =
          target && remaining > 70 ? await reader.independent(target, Math.min(limit, remaining), true) : [];
        advance(
          item,
          reads,
          details.filter((d) => d.sample.source === 'rest' && d.sample.shape === 'detail'),
        );
      }),
    );
  }
}
function outcome(item: Active): RecheckResult {
  const { probe, sample, observer } = item;
  if (item.lookup?.problem) return unknown(probe, item.lookup.problem);
  if (item.lookup?.absent) return { ...unknown(probe, 'not-located'), stableReads: 2 };
  if (!sample?.best) return unknown(probe, 'unreadable');
  const result = observer.decide(sample, none, {
    overflow: false,
    blockedWrite: false,
    incomplete: false,
    failedRead: false,
    active: false,
  });
  const evidence = result.evidence;
  const entry: RecheckResult = {
    ...initialObservation(probe),
    gesture: probe.gesture,
    repeat: probe.repeat,
    level: probe.level,
    fields: evidence.fields,
    stableReads: evidence.stableReads,
    count: evidence.count,
    outcome: 'unknown',
  };
  if (sample.conflict) return { ...entry, reason: 'conflict' };
  if (sample.best.sample.stale) return { ...entry, reason: 'stale' };
  if (evidence.stableReads < 2 || sample.transient) return { ...entry, reason: 'unstable' };
  if (!evidence.collection) return { ...entry, reason: 'limited' };
  if (result.outcome === 'unseen') return { ...entry, outcome: 'missing' };
  if (result.outcome === 'duplicate') return { ...entry, outcome: 'multiple' };
  if (probe.identities.length) {
    if (sample.best.fingerprints.length !== 1) return { ...entry, reason: 'no-identity' };
    entry.sameIdentity = sample.best.fingerprints[0] === probe.identities[0];
    if (!entry.sameIdentity) return { ...entry, outcome: 'other-identity' };
  }
  if (result.outcome === 'wrong-value') return { ...entry, outcome: 'changed' };
  if (result.outcome === 'confirmed') return { ...entry, outcome: 'found' };
  if (
    result.outcome === 'observed' &&
    result.reasons.includes('some-fields-hidden') &&
    evidence.count === 1 &&
    ['token', 'distinctive-value'].includes(evidence.basis) &&
    evidence.fields.some((f) => f.state === 'hidden') &&
    evidence.fields.some((f) => f.state === 'equal')
  )
    return { ...entry, reason: 'hidden-fields' };
  return { ...entry, reason: 'limited' };
}

/** Resolve only synthetic markers known to have been transmitted. No probe
 * acquired here is serialized or reused as an original SQLite observation. */
function lookupProbe(m: LookupMarker): CheckpointProbe {
  return {
    gesture: m.gesture,
    repeat: m.repeat,
    nonce: m.nonce,
    intent: m.intent,
    level: 'sqlite',
    path: '',
    origin: 'database',
    branch: '',
    identities: [],
  };
}

/** Reopen the application in a clean, unarmed context. There are no calls to
 * fillForm, submitForm, a mutation endpoint, or replayed authentication here.
 * Multiple synthetic records in one collection reuse the very same reads. */
export async function recheck(
  browser: Browser,
  input: RunOptions,
  checkpoint: Checkpoint,
  language: Language,
): Promise<RecheckReport> {
  const start = Date.now();
  const o = optionsFor(input.target, input);
  const cp = decodeCheckpoint(JSON.stringify(checkpoint));
  if (cp.targetTag !== routeTag(o.target)) throw new HumanTestError('checkpoint-target');
  const sqlite = cp.probes.filter((p) => p.level === 'sqlite');
  if (sqlite.length && (!o.database || sqlite.length !== cp.probes.length))
    throw new HumanTestError('sqlite-recheck');
  const lookup = !sqlite.length && !!o.database;
  const probes = lookup ? (cp.markers ?? []).map(lookupProbe) : cp.probes;
  if (!probes.length) {
    if (!lookup && cp.markers?.length) throw new HumanTestError('lookup-only');
    throw new HumanTestError('empty-checkpoint');
  }
  const gate = new Guard(o.target, o.apiOrigin);
  const context = await newContext(browser);
  const close = () => {
    gate.stop();
    void context.close().catch(() => {});
  };
  o.signal?.addEventListener('abort', close, { once: true });
  const journal = new Journal(gate);
  const results = new Map<CheckpointProbe, RecheckResult>();
  let reader: Reader | undefined;
  try {
    check(o.signal);
    const { page, discovery } = await prepare(o, context, gate, journal);
    if (!discovery.ok) throw new HumanTestError('checkpoint-form');
    await journal.drain(180);
    const groups = new Map<string, Group>();
    const database: Active[] = [];
    reader = new Reader(page, journal, gate.scope);
    const observations = journal.targets();
    for (const probe of probes) {
      check(o.signal);
      const active = await rebuild(page, probe, o);
      if (!active) {
        results.set(probe, unknown(probe, 'form-changed'));
        continue;
      }
      if (probe.level === 'sqlite') {
        if (lookup) active.lookup = {};
        database.push(active);
        continue;
      }
      const t = verifiedTarget(probe, o, observations);
      if (!t) {
        results.set(probe, unknown(probe, probe.level === 'graphql' ? 'query-unavailable' : 'wrong-scope'));
        continue;
      }
      if (!groups.has(t.key)) groups.set(t.key, { target: t, active: [] });
      groups.get(t.key)!.active.push(active);
    }
    let databaseReads = 0;
    if (database.length) {
      const wait = Math.min(o.settleMs, Math.max(70, Math.floor(o.observationMs / 2)));
      for (let round = 0; round < 2; round++) {
        if (round) await rest(wait);
        for (const item of database) {
          check(o.signal);
          advance(item, directDatabaseRead(item, o));
          databaseReads++;
        }
      }
      for (const item of database) results.set(item.probe, outcome(item));
    }
    if (groups.size > 8) throw new HumanTestError('bad-checkpoint');
    for (const group of groups.values()) {
      const deadline = Date.now() + o.observationMs;
      const wait = Math.min(o.settleMs, Math.max(70, Math.floor(o.observationMs / 2)));
      for (let round = 0; round < 4; round++) {
        check(o.signal);
        if (round) await rest(Math.max(1, Math.min(wait, deadline - Date.now() - 90)));
        const ms = deadline - Date.now();
        if (ms < 70) break;
        const reads = await reader.independent(group.target, Math.min(readTimeout(o.observationMs, 1800), ms));
        await revisitGroup(group, reads, reader, o, deadline);
        if (
          group.active.every(
            (item) =>
              item.sample?.best &&
              item.sample.best.stableReads >= 2 &&
              !item.sample.transient &&
              !item.sample.conflict &&
              !item.sample.best.sample.stale,
          )
        )
          break;
      }
      for (const item of group.active) results.set(item.probe, outcome(item));
    }
    check(o.signal);
    const ordered = probes.map((p, i) => {
      const result = results.get(p) ?? unknown(p, 'unreadable');
      return lookup ? { ...result, prior: cp.markers![i].prior } : result;
    });
    const issues = ordered.some(
      (p) =>
        (p.outcome === 'missing' && p.initial !== 'unseen') ||
        ['changed', 'multiple', 'other-identity'].includes(p.outcome),
    );
    const partial =
      ordered.length < cp.attempts ||
      ordered.some((p) => p.outcome === 'unknown' || (p.outcome === 'missing' && p.initial === 'unseen'));
    return {
      schema: 'humantest/recheck-v1',
      ...(lookup ? { lookup: true as const } : {}),
      version: VERSION,
      language,
      generatedAt: new Date().toISOString(),
      initialAt: cp.createdAt,
      elapsedMs: Date.now() - start,
      attempts: cp.attempts,
      reads: journal.readAttempts + databaseReads,
      status: issues ? 'issues' : partial ? 'partial' : 'pass',
      results: ordered,
    };
  } finally {
    o.signal?.removeEventListener('abort', close);
    gate.stop();
    await reader?.close();
    await context.close().catch(() => {});
  }
}
