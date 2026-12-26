import type { Evidence, GestureResult, Reason, Severity, Signals, Trial, Verdict } from './types';
import type { Gesture, ExpectedField } from '../form/types';
import type { Match, ReadSample } from '../evidence/types';
import type { Reading } from '../runner/read';
import { matchSample } from '../evidence/match';
import { joinListAndDetail } from './paired';

export interface JudgedRead extends Reading {
  /** Private provenance if one complete list and one detail share an identity. */
  detail?: JudgedRead;
  match: Match;
  confidence: number;
  stableReads: number;
  fingerprints: string[];
}
export interface Evaluation {
  best?: JudgedRead;
  /** Best independent web or browser channel when a test database is used. */
  surface?: JudgedRead;
  conflict: boolean;
  transient: boolean;
}
export interface Conditions {
  overflow: boolean;
  blockedWrite: boolean;
  incomplete: boolean;
  failedRead: boolean;
  active: boolean;
}
export interface Decision {
  outcome: Verdict;
  reasons: Reason[];
  evidence: Evidence;
}
const isBrowser = (s: string) => ['local-storage', 'indexed-db', 'session-storage'].includes(s);
const isConfirmedBasis = (m: Match) => m.basis !== 'none' && m.count > 0;
const different = (m: Match) => m.finding === 'different' || m.finding === 'multiple';
const quality = (s: ReadSample, m: Match) => {
  // Prefer a repeatable independent read over the originating page's UI.
  // No score converts an incomplete detail or a session cache into a full read.
  const channel =
    s.source === 'sqlite'
      ? 165
      : s.source === 'session-storage'
        ? 0
        : isBrowser(s.source)
          ? 8
          : s.source === 'html'
            ? 25
            : 36;
  const informative = isConfirmedBasis(m) ? 200 : 0;
  return (
    informative +
    channel +
    m.score +
    (s.linked ? 24 : 0) +
    (m.enumerable ? 10 : 0) -
    (s.stale ? 380 : 0) -
    (s.auxiliary ? 85 : 0)
  );
};
export function blankEvidence(fields: ExpectedField[] = [], submissions = 0): Evidence {
  return {
    level: submissions ? 'form-only' : 'none',
    origin: null,
    basis: 'none',
    finding: 'insufficient',
    count: null,
    collection: false,
    stableReads: 0,
    fields: fields.map((f) => ({ key: f.key, kind: f.kind, state: 'hidden' })),
  };
}
export function toEvidence(best: JudgedRead, fields: ExpectedField[]): Evidence {
  const m = best.match;
  return {
    level: best.sample.source,
    origin: best.origin,
    basis: m.basis,
    finding: m.finding,
    count: m.finding === 'unseen' ? 0 : m.count || null,
    collection: m.enumerable,
    stableReads: best.stableReads,
    ...(best.sample.pages ? { pages: best.sample.pages } : {}),
    fields: fields.map((f) => ({
      key: f.key,
      kind: f.kind,
      state: m.equal.includes(f.key) ? 'equal' : m.different.includes(f.key) ? 'different' : 'hidden',
    })),
  };
}

export class Observations {
  private last = new Map<string, { signature: string; repeats: number }>();
  private lastTop = '';
  private hadResult = false;
  public changedAt = 0;
  public firstSeenAt: number | null = null;
  constructor(
    private fields: ExpectedField[],
    private token: string,
    private prior: Map<string, ReadSample>,
  ) {}

  push(reads: Reading[], responseIds: string[], now: number): Evaluation {
    const judged: JudgedRead[] = [];
    const next = new Map<string, { signature: string; repeats: number }>();
    const seen = new Set<string>();
    for (const item of reads) {
      const s = item.sample;
      if (seen.has(s.key)) continue;
      seen.add(s.key);
      // Keep only transient comparison keys. An endpoint synthesizing a new
      // row on every GET must not pass just because the values were copied.
      let fingerprints: string[] = [],
        projection = '';
      const m = matchSample(s, {
        token: this.token,
        fields: this.fields,
        before: this.prior.get(s.key),
        responseIds: item.target?.replyIds ?? responseIds,
        trackSnapshot: (ids, signature) => {
          fingerprints = ids;
          projection = signature;
        },
      });
      if (m.finding === 'unrelated' || (!s.linked && m.basis === 'none')) continue;
      const sig = JSON.stringify([
        s.source,
        m.basis,
        m.finding,
        m.count,
        m.enumerable,
        m.equal,
        m.different,
        m.unobserved,
        fingerprints,
        projection,
        !!s.stale,
      ]);
      const previous = this.last.get(s.key);
      const stableReads = (previous?.signature === sig ? previous.repeats : 0) + 1;
      next.set(s.key, { signature: sig, repeats: stableReads });
      judged.push({ ...item, match: m, confidence: quality(s, m), stableReads, fingerprints });
    }
    const joined = joinListAndDetail(judged, this.token);
    if (joined) judged.push(joined);
    this.last = next;
    judged.sort((a, b) => b.confidence - a.confidence || a.sample.key.localeCompare(b.sample.key));
    const best = judged[0];
    const top = best
      ? JSON.stringify([
          best.sample.key,
          next.get(best.sample.key)?.signature,
          best.detail?.sample.key,
          best.detail && next.get(best.detail.sample.key)?.signature,
        ])
      : '';
    if (top !== this.lastTop) {
      this.changedAt = now;
      this.lastTop = top;
    }
    const valid = best && isConfirmedBasis(best.match);
    const transient = !!(this.hadResult && !valid);
    if (valid) {
      this.hadResult = true;
      if (this.firstSeenAt === null) this.firstSeenAt = now;
    }
    // A conflicting full observation is significant. An individual detail
    // cannot contradict a collection simply because it only reports one row.
    const conflict = !!(
      best &&
      valid &&
      judged.slice(1).some((r) => {
        if (r.sample.stale || r.sample.source === 'session-storage') return false;
        if (!best.sample.auxiliary && r.sample.auxiliary) return false;
        if (best.sample.linked && !r.sample.linked && isBrowser(r.sample.source)) return false;
        if (
          r.match.finding === 'unseen' &&
          r.match.enumerable &&
          r.sample.linked &&
          !isBrowser(best.sample.source)
        )
          return true;
        if (!isConfirmedBasis(r.match)) return false;
        // A partial result supplies a lower bound. A detail containing one
        // record is compatible with two in a list. The converse is impossible.
        if (
          (best.match.enumerable && r.match.count > best.match.count) ||
          (r.match.enumerable && best.match.count > r.match.count)
        )
          return true;
        if (
          r.sample.linked &&
          best.sample.linked &&
          r.sample.source === best.sample.source &&
          r.fingerprints.length &&
          best.fingerprints.length &&
          ((best.match.enumerable && r.fingerprints.some((v) => !best.fingerprints.includes(v))) ||
            (r.match.enumerable && best.fingerprints.some((v) => !r.fingerprints.includes(v))))
        )
          return true;
        return (
          r.match.equal.some((f) => best.match.different.includes(f)) ||
          r.match.different.some((f) => best.match.equal.includes(f))
        );
      })
    );
    const surface =
      best?.sample.source === 'sqlite'
        ? judged.find(
            (v) =>
              v.sample.source !== 'sqlite' &&
              !v.sample.auxiliary &&
              !v.sample.stale &&
              !isBrowser(v.sample.source) &&
              v.sample.linked,
          )
        : undefined;
    return { best, conflict, transient, ...(surface ? { surface } : {}) };
  }

  decide(evaluation: Evaluation, signals: Signals, conditions: Conditions): Decision {
    const { best, conflict, transient } = evaluation;
    const evidence = best ? toEvidence(best, this.fields) : blankEvidence(this.fields, signals.submissions);
    const result = (outcome: Verdict, ...reasons: Reason[]): Decision => ({ outcome, reasons, evidence });
    if (conditions.overflow) return result('inconclusive', 'too-many-requests');
    if (conditions.blockedWrite) return result('inconclusive', 'blocked-origin');
    if (conflict) return result('inconclusive', 'disagreement');
    if (conditions.active || conditions.incomplete) return result('inconclusive', 'unfinished');
    // A broken response cannot erase a directly observed defect. Keep this
    // narrower than normal matching: no ambiguous ID, cache or partial view.
    if (
      (signals.failed || signals.rejected) &&
      best &&
      !transient &&
      !isBrowser(best.sample.source) &&
      best.sample.linked &&
      !best.sample.stale &&
      !best.sample.auxiliary &&
      best.stableReads >= 2 &&
      best.match.enumerable &&
      best.match.basis === 'token' &&
      different(best.match)
    ) {
      return result(best.match.finding === 'multiple' ? 'duplicate' : 'wrong-value', 'error-with-records');
    }
    if (signals.rejected > 0 && signals.accepted === 0) {
      if (best && !isBrowser(best.sample.source) && isConfirmedBasis(best.match))
        return result('inconclusive', 'disagreement');
      return result('rejected', 'method-rejected');
    }
    if (signals.failed > 0)
      return result(
        'inconclusive',
        best && !isBrowser(best.sample.source) && isConfirmedBasis(best.match)
          ? 'disagreement'
          : 'network-error',
      );
    if (transient) return result('inconclusive', 'late-change');
    if (!best)
      return result(
        'inconclusive',
        ...(conditions.failedRead ? (['unreadable'] as Reason[]) : []),
        signals.submissions ? 'submission-only' : signals.writes ? 'no-independent-read' : 'no-write',
      );
    if (best.stableReads < 2) return result('inconclusive', 'unstable-result');
    const s = best.sample,
      m = best.match;
    if (s.stale) return result('inconclusive', 'stale-data');
    if (s.auxiliary) return result('observed', 'no-independent-read');
    if (s.source === 'session-storage') return result('observed', 'browser-session');
    // An optimistic browser cache cannot certify a server-side operation.
    if (isBrowser(s.source) && signals.writes > 0) return result('observed', 'no-independent-read');
    if (m.finding === 'unseen') return result('unseen', 'not-observed-in-window');
    if (!isConfirmedBasis(m))
      return result('inconclusive', m.enumerable ? 'no-identifier' : s.partial ? 'filtered' : 'no-collection');
    if (different(m)) {
      if (m.basis === 'new-identity') return result('inconclusive', 'no-identifier');
      return result(m.finding === 'multiple' ? 'duplicate' : 'wrong-value');
    }
    if (m.unobserved.length || m.finding === 'insufficient') return result('observed', 'some-fields-hidden');
    if (!m.enumerable) return result('observed', s.partial ? 'filtered' : 'single-record');
    if (m.basis === 'new-identity' && !s.linked) return result('observed', 'no-identifier');
    if (signals.rejected > 0) return result('observed', 'method-rejected');
    if (signals.submissions > 1 || signals.writes > 1) return result('extra-signals', 'repeated-send');
    return result('confirmed');
  }
}

export function severity(outcome: Verdict): Severity {
  switch (outcome) {
    case 'confirmed':
      return 'pass';
    case 'extra-signals':
      return 'warning';
    case 'wrong-value':
    case 'duplicate':
    case 'rejected':
      return 'fail';
    case 'skipped':
      return 'skip';
    default:
      return 'unknown';
  }
}

export function summarize(gesture: Gesture, trials: Trial[]): GestureResult {
  if (!trials.length || trials.some((t) => t.gesture !== gesture)) throw Error('Inconsistent trial group');
  const signature = (t: Trial) =>
    JSON.stringify([
      t.outcome,
      t.evidence.level,
      t.evidence.count,
      t.evidence.fields,
      t.retryRisk,
      t.signals.httpErrors,
      // A duplicate or mismatched field is directly visible even if one
      // later trial spans more pages than the bounded reader can finish.
      ['duplicate', 'wrong-value'].includes(t.outcome) ? null : t.evidence.collection,
      t.reasons,
    ]);
  const consistent = trials.every((t) => signature(t) === signature(trials[0]));
  const outcome = consistent ? trials[0].outcome : 'unstable';
  return { gesture, trials, consistent, outcome, repeats: trials.length, severity: severity(outcome) };
}
