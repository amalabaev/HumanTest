import type { AuditReport, FieldResult, Trial, GestureResult, Run } from '../core/types';
import { HumanTestError } from '../core/rules';
import {
  initialObservation,
  isVisibleResult,
  type RecheckResult,
  type RecheckReport,
} from '../core/checkpoint';

/** Short agent-facing evidence. Group only semantically identical trials.
 * No field values, labels, database keys, selectors, paths or URLs. */
function describe(fields: FieldResult[], reference: FieldResult[] = fields) {
  const names = fields.map((f, i) => {
    const found = reference.findIndex((x) => x.key === f.key && x.kind === f.kind);
    const list = found >= 0 ? reference : fields;
    const position = found >= 0 ? found : i;
    if (list.filter((x) => x.kind === f.kind).length < 2) return f.kind;
    return f.kind + '#' + list.slice(0, position + 1).filter((x) => x.kind === f.kind).length;
  });
  const missing = names.filter((_, i) => fields[i].state === 'hidden');
  const changed = names.filter((_, i) => fields[i].state === 'different');
  return {
    equal: fields.filter((f) => f.state === 'equal').length,
    ...(missing.length ? { hidden: missing } : {}),
    ...(changed.length ? { different: changed } : {}),
  };
}
function facts(r: Trial) {
  const e = r.evidence,
    s = r.signals;
  const secondary = r.database?.surface;
  return {
    outcome: r.outcome,
    ...(r.reasons.length ? { reasons: r.reasons } : {}),
    ...(r.detail ? { detail: r.detail } : {}),
    submissions: s.submissions,
    writes: s.writes,
    accepted: s.accepted,
    ...(s.rejected ? { rejected: s.rejected } : {}),
    ...(s.failed ? { failed: s.failed } : {}),
    ...(s.httpErrors?.length ? { httpErrors: s.httpErrors } : {}),
    ...(r.retryRisk ? { retryRisk: true } : {}),
    ...(s.blocked ? { blocked: s.blocked } : {}),
    source: e.level,
    via: e.origin,
    link: e.basis,
    collection: e.collection,
    records: e.count,
    ...(e.pages ? { pages: e.pages } : {}),
    fields: e.fields.map((f) => f.kind),
    ...(r.transmission ? { sent: describe(r.transmission, e.fields) } : {}),
    read: describe(e.fields),
    ...(r.unchecked ? { unchecked: r.unchecked } : {}),
    ...(r.afterExit ? { afterExit: r.afterExit } : {}),
    ...(r.database ? { sqlite: r.database.state } : {}),
    ...(r.database?.growth ? { tableGrowth: r.database.growth } : {}),
    ...(secondary
      ? { alsoRead: { source: secondary.level, records: secondary.count, ...describe(secondary.fields) } }
      : {}),
  };
}
function group(g: GestureResult) {
  const byFact = new Map<
    string,
    { attempts: number[]; summary: ReturnType<typeof facts>; minimumStableReads: number }
  >();
  for (const t of g.trials) {
    const summary = facts(t);
    const key = JSON.stringify(summary);
    const set = byFact.get(key) ?? { attempts: [], summary, minimumStableReads: t.evidence.stableReads };
    set.attempts.push(t.repeat);
    set.minimumStableReads = Math.min(set.minimumStableReads, t.evidence.stableReads);
    byFact.set(key, set);
  }
  const values = [...byFact.values()];
  const observed = g.trials.map((t) => t.observedMs);
  const base = {
    gesture: g.gesture,
    repeats: g.repeats,
    observedMs: [Math.min(...observed), Math.max(...observed)],
  };
  if (values.length === 1)
    return { ...base, ...values[0].summary, minimumStableReads: values[0].minimumStableReads };
  return {
    ...base,
    outcome: g.outcome,
    groups: values.map(({ attempts, summary, minimumStableReads }) => ({
      attempts,
      ...summary,
      minimumStableReads,
    })),
  };
}
function readbackFacts(r: RecheckResult) {
  return {
    ...initialObservation(r),
    gesture: r.gesture,
    ...(r.prior ? { prior: r.prior } : {}),
    ...(r.sameIdentity !== undefined ? { sameIdentity: r.sameIdentity } : {}),
    source: r.level,
    outcome: r.outcome,
    records: r.count,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.fields.length ? { read: describe(r.fields) } : {}),
  };
}
function coverage(s: NonNullable<Run['followUp']>) {
  const hidden = s.results.filter((r) => r.reason === 'hidden-fields').length;
  return {
    status: s.status,
    attempts: s.attempts,
    found: s.results.filter((r) => r.outcome === 'found').length,
    visible: s.results.filter(isVisibleResult).length,
    ...(hidden ? { partialRecords: hidden } : {}),
    reads: s.reads,
    unavailable: s.attempts - s.results.length,
  };
}
function later(s: NonNullable<Run['followUp']>) {
  const exceptions = s.results
    .filter((r) => r.outcome !== 'found' || r.initial)
    .map((r) => ({ ...readbackFacts(r), repeat: r.repeat }));
  return { ...coverage(s), ...(exceptions.length ? { exceptions } : {}) };
}
/** Summarize later observations without dropping a changed field, earlier
 * failure or identity transition. Group only identical facts per gesture. */
export function buildRecheckSummary(report: RecheckReport) {
  type Group = ReturnType<typeof readbackFacts> & { attempts: number[]; minimumStableReads: number };
  const groups = new Map<string, Group>();
  for (const r of report.results) {
    const facts = readbackFacts(r);
    const key = JSON.stringify(facts);
    const group = groups.get(key) ?? { ...facts, attempts: [], minimumStableReads: r.stableReads };
    group.attempts.push(r.repeat);
    group.minimumStableReads = Math.min(group.minimumStableReads, r.stableReads);
    groups.set(key, group);
  }
  return {
    schema: 'humantest/recheck-summary-v1',
    version: report.version,
    ...(report.lookup ? { lookup: true } : {}),
    ...coverage(report),
    groups: [...groups.values()],
  };
}
export function buildSummary(report: AuditReport, checkpoints?: number, lookupMarkers?: number) {
  if (report.runs.length !== 1) throw new HumanTestError('args');
  const run = report.runs[0],
    settings = report.settings;
  const requested = settings.gestures.length * settings.repetitions;
  const attempts = run.results.reduce((n, g) => n + g.trials.filter((t) => t.outcome !== 'skipped').length, 0);
  return {
    schema: 'humantest/summary-v1',
    version: report.version,
    status: run.status,
    requested,
    attempts,
    quick: settings.fullWindow === false,
    windowMs: settings.observationMs,
    ...(checkpoints !== undefined ? { checkpoints } : {}),
    ...(lookupMarkers !== undefined ? { lookupMarkers } : {}),
    gestures: run.results.map(group),
    ...(run.followUp ? { freshSession: later(run.followUp) } : {}),
  };
}
