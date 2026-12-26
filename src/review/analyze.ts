import type { RecheckResult } from '../core/checkpoint';
import type { FieldResult } from '../core/types';
import type { Gesture } from '../form/types';
import type { Concern, CoverageGap, ReviewCounts, ReviewResult, TrialAssessment, TrialReview } from './types';
import { parseEvidence, type EvidenceReport, type EvidenceTrial } from './codec';
import { assess, sameFields } from './assess';

interface Slot {
  gesture: Gesture;
  repeat: number;
  trial?: EvidenceTrial;
  later?: RecheckResult;
  assessment: TrialAssessment;
}

const key = (v: Pick<Slot, 'gesture' | 'repeat'>) => v.gesture + '#' + v.repeat;

function index(report: EvidenceReport) {
  const trials = new Map(report.trials.map((t) => [key(t), t]));
  const later = new Map(report.followUp?.results.map((t) => [key(t), t]));
  const slots = new Map<string, Slot>();
  const counts: ReviewCounts = {
    requested: 0,
    tested: 0,
    verified: 0,
    issues: 0,
    incomplete: 0,
    retryRisks: 0,
  };
  const concerns = new Set<Concern>();
  for (const gesture of report.settings.gestures) {
    for (let repeat = 1; repeat <= report.settings.repetitions; repeat++) {
      const id = key({ gesture, repeat });
      const trial = trials.get(id);
      const fresh = later.get(id);
      const assessment = assess(report, trial, fresh);
      slots.set(id, { gesture, repeat, trial, later: fresh, assessment });
      counts.requested++;
      if (trial && trial.outcome !== 'skipped') counts.tested++;
      counts[assessment.status === 'issue' ? 'issues' : assessment.status]++;
      if (assessment.concerns.includes('retry-risk')) counts.retryRisks++;
      for (const concern of assessment.concerns) concerns.add(concern);
    }
  }
  // A negative run-level qualification cannot vanish just because all the
  // individually reported rows look fine. A positive label alone is never sufficient.
  if (
    !counts.issues &&
    !counts.incomplete &&
    (report.status !== 'pass' ||
      (report.followUp &&
        (report.followUp.status !== 'pass' || report.followUp.attempts !== report.followUp.results.length)))
  )
    concerns.add('inconsistent-evidence');
  return { slots, counts, concerns: [...concerns] };
}

function globalGaps(a: EvidenceReport, b: EvidenceReport, sameScenario: boolean, hasIssue: boolean) {
  const gaps: CoverageGap[] = [];
  if (!sameScenario) gaps.push('scenario-unconfirmed');
  if (a.settings.observationMs > b.settings.observationMs) gaps.push('shorter-window');
  if (a.settings.settleMs > b.settings.settleMs) gaps.push('shorter-settle');
  if (a.settings.fullWindow && !b.settings.fullWindow) gaps.push('reduced-mode');
  // A longer observation may hide a delay that was still present at the
  // original deadline. It establishes the current result, not the repair.
  if (
    a.settings.observationMs < b.settings.observationMs ||
    a.settings.settleMs < b.settings.settleMs ||
    (!a.settings.fullWindow && b.settings.fullWindow)
  )
    gaps.push('timing-changed');
  // A later gesture can overwrite an earlier row. Once a discrepancy was
  // observed only on the final recheck, replay that sequence in full.
  const finalLoss = (r: EvidenceReport) =>
    r.followUp?.results.some(
      (row) =>
        ['changed', 'missing', 'multiple', 'other-identity'].includes(row.outcome) &&
        r.trials.some((t) => key(t) === key(row) && t.outcome === 'confirmed'),
    );
  const left = a.settings.gestures;
  const right = b.settings.gestures;
  const reordered =
    left.filter((g) => right.includes(g)).join() !== right.filter((g) => left.includes(g)).join();
  if (
    (hasIssue && reordered) ||
    ((finalLoss(a) || finalLoss(b)) &&
      (left.join() !== right.join() || a.settings.repetitions !== b.settings.repetitions))
  )
    gaps.push('sequence-changed');
  return gaps;
}

function evidenceGaps(old: Slot, current?: Slot): CoverageGap[] {
  if (!current || !current.trial || current.trial.outcome === 'skipped') return ['trial-removed'];
  const a = old.trial,
    b = current.trial;
  if (!a || a.outcome === 'skipped') return [];
  const gaps = new Set<CoverageGap>();
  if (a.entry !== b.entry) gaps.add('entry-changed');
  if (a.signals.submissions > 0 && !b.signals.submissions) gaps.add('submission-lost');
  if (a.evidence.pages && !b.evidence.pages) gaps.add('pagination-lost');
  function fields(left: FieldResult[], right: FieldResult[]) {
    for (const field of left) {
      const match = right.find((r) => r.key === field.key && r.kind === field.kind);
      if (!match)
        gaps.add(
          right.some((r) => r.kind === field.kind) &&
            right.filter((r) => r.kind === field.kind).length >=
              left.filter((l) => l.kind === field.kind).length
            ? 'field-order-changed'
            : 'field-removed',
        );
      else if (field.state !== 'hidden' && match.state === 'hidden') gaps.add('field-hidden');
    }
    if (left.length === right.length && !sameFields(left, right) && !gaps.has('field-removed'))
      gaps.add('field-order-changed');
  }
  fields(a.evidence.fields, b.evidence.fields);
  // A list-only response can hide a defect observed on the detail endpoint,
  // even when both sources use the same protocol and report the same fields.
  if (a.evidence.level !== b.evidence.level || a.evidence.origin !== b.evidence.origin)
    gaps.add('source-changed');
  if (a.evidence.collection && !b.evidence.collection) gaps.add('collection-lost');
  if (a.transmission?.length) {
    if (!b.transmission?.length) gaps.add('transmission-lost');
    else fields(a.transmission, b.transmission);
  }
  if (old.later) {
    if (!current.later) gaps.add('recheck-lost');
    else {
      fields(old.later.fields, current.later.fields);
      if (old.later.level !== current.later.level) gaps.add('source-changed');
      if (old.later.sameIdentity !== undefined && current.later.sameIdentity === undefined)
        gaps.add('identity-lost');
    }
  }
  if (a.database && (!b.database || (a.database.growth && !b.database.growth))) gaps.add('database-lost');
  if (a.database?.surface) {
    const web = b.database?.surface;
    if (!web) gaps.add('surface-lost');
    else {
      if (a.database.surface.level !== web.level || a.database.surface.origin !== web.origin)
        gaps.add('source-changed');
      if (a.database.surface.collection && !web.collection) gaps.add('collection-lost');
      if (a.database.surface.pages && !web.pages) gaps.add('pagination-lost');
      fields(a.database.surface.fields, web.fields);
    }
  }
  if (a.afterExit && !b.afterExit) gaps.add('browser-check-lost');
  return [...gaps];
}

function change(
  a: TrialAssessment | undefined,
  b: TrialAssessment | undefined,
  comparable: boolean,
): TrialReview['change'] {
  if (!a) return 'added';
  if (!b || b.outcome === 'not-tested' || b.outcome === 'skipped') return 'removed';
  if (!comparable || a.status === 'incomplete' || b.status === 'incomplete') return 'uncertain';
  if (a.status === 'issue') return b.status === 'verified' ? 'resolved' : 'persistent';
  return b.status === 'issue' ? 'regressed' : 'unchanged';
}

export function auditEvidence(input: EvidenceReport): ReviewResult {
  const { slots, counts, concerns } = index(parseEvidence(input));
  const decision = counts.issues ? 'issue' : concerns.length ? 'incomplete' : 'verified';
  return {
    schema: 'humantest/review-v1',
    mode: 'audit',
    decision,
    exitCode: decision === 'verified' ? 0 : decision === 'issue' ? 1 : 2,
    after: counts,
    concerns,
    gaps: [],
    trials: [...slots.values()].map(({ gesture, repeat, assessment }) => ({
      gesture,
      repeat,
      after: assessment,
      gaps: [],
    })),
  };
}

/** Caller declares that two runs exercise the same scenario. A declaration
 * never overrides a measured loss of observable coverage. */
export function compareEvidence(
  beforeInput: EvidenceReport,
  afterInput: EvidenceReport,
  options: { sameScenario: boolean } = { sameScenario: false },
): ReviewResult {
  const before = parseEvidence(beforeInput),
    after = parseEvidence(afterInput);
  const sameScenario = options.sameScenario === true;
  const a = index(before),
    b = index(after);
  const general = globalGaps(before, after, sameScenario, !!(a.counts.issues || b.counts.issues));
  const gaps = new Set(general);
  const trials: TrialReview[] = [];
  for (const id of new Set([...a.slots.keys(), ...b.slots.keys()])) {
    const old = a.slots.get(id),
      current = b.slots.get(id);
    const { gesture, repeat } = (current ?? old)!;
    const lost = old ? evidenceGaps(old, current) : [];
    // Missing wire fields or IDs can themselves result from a demonstrated
    // regression. They block a claim of repair, not a positive observation of
    // a wrong record or of a row disappearing from the same collection.
    const visibleDefect =
      current?.assessment.concerns.some((c) =>
        ['wrong-value', 'duplicate', 'recheck-changed', 'recheck-missing', 'identity-changed'].includes(c),
      ) &&
      current.assessment.status === 'issue' &&
      lost.every((g) => g === 'field-hidden' || g === 'identity-lost');
    for (const reason of lost) gaps.add(reason);
    trials.push({
      gesture,
      repeat,
      ...(old ? { before: old.assessment } : {}),
      ...(current ? { after: current.assessment } : {}),
      gaps: lost,
      change: change(
        old?.assessment,
        current?.assessment,
        !general.length && (!lost.length || !!visibleDefect),
      ),
    });
  }
  const decision = b.counts.issues
    ? trials.some((t) => t.change === 'regressed')
      ? 'regression'
      : 'issue'
    : gaps.size || b.concerns.length || a.counts.incomplete || (a.concerns.length && !a.counts.issues)
      ? 'incomplete'
      : trials.some((t) => t.change === 'resolved')
        ? 'fixed'
        : 'verified';
  return {
    schema: 'humantest/review-v1',
    mode: 'compare',
    sameScenario,
    decision,
    exitCode: b.counts.issues ? 1 : decision === 'incomplete' ? 2 : 0,
    before: a.counts,
    after: b.counts,
    concerns: b.concerns,
    gaps: [...gaps],
    trials,
  };
}
