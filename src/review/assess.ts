import type { RecheckResult } from '../core/checkpoint';
import type { FieldResult } from '../core/types';
import type { EvidenceReport, EvidenceTrial } from './codec';
import type { Concern, TrialAssessment } from './types';

export function sameFields(a: FieldResult[], b: FieldResult[]) {
  return a.length === b.length && a.every((v, i) => v.kind === b[i].kind && v.key === b[i].key);
}

const categories = (fields: FieldResult[], state: FieldResult['state']) => [
  ...new Set(fields.filter((f) => f.state === state).map((f) => f.kind)),
];

/** Re-evaluate the evidence rather than treating a producer's 'pass' as a certificate.
 * A missing observation and a demonstrated defect require different follow-up actions. */
export function assess(report: EvidenceReport, trial?: EvidenceTrial, later?: RecheckResult): TrialAssessment {
  if (!trial || trial.outcome === 'skipped')
    return {
      status: 'incomplete',
      outcome: trial ? 'skipped' : 'not-tested',
      source: trial?.evidence.level ?? 'none',
      records: trial?.evidence.count ?? null,
      writes: trial?.signals.writes ?? 0,
      httpErrors: trial?.signals.httpErrors ?? [],
      concerns: [trial ? 'skipped' : 'not-tested'],
      different: [],
      hidden: [],
      sentDifferent: [],
      sentHidden: [],
    };
  const { signals: s, evidence: e, outcome, database: db } = trial;
  const browser = e.level === 'local-storage' || e.level === 'indexed-db';
  const server = ['html', 'rest', 'graphql', 'sqlite'].includes(e.level);
  const failed = Boolean(s.failed || s.rejected || s.httpErrors?.length || outcome === 'rejected');
  const stable = e.stableReads >= 2 && e.basis !== 'none' && !!e.origin;
  const attributable = stable && (e.count ?? 0) > 0;
  // The runner can see a plausible row while rejecting it as stale, early or
  // unlinked. Its count alone must never promote that row to a confirmed defect.
  const reliableRead =
    attributable &&
    !trial.reasons.some((r) =>
      [
        'stale-data',
        'disagreement',
        'unfinished',
        'unstable-result',
        'before-submit',
        'no-identifier',
        'late-change',
        'no-independent-read',
      ].includes(r),
    );
  const fields = [...e.fields, ...(later?.fields ?? []), ...(db?.surface?.fields ?? [])];
  const different = categories(fields, 'different');
  const hidden = categories(fields, 'hidden');
  const sent = trial.transmission ?? [];
  const sentDifferent = categories(sent, 'different');
  const sentHidden = categories(sent, 'hidden');
  const problems = new Set<Concern>();
  let issue = false;
  const defect = (code: Concern) => {
    issue = true;
    problems.add(code);
  };
  if (!report.settings.fullWindow) problems.add('quick-mode');
  if (failed) defect('request-failed');
  // A partial but attributable row also makes a retry hazardous. We never infer
  // that an unknown response, without an independent read, proves a write.
  if (
    trial.retryRisk ||
    (failed &&
      server &&
      (attributable ||
        (later && later.stableReads >= 2 && (later.count ?? 0) > 0 && later.outcome !== 'unknown')))
  )
    defect('retry-risk');
  if (s.writes > 1 || s.submissions > 1 || outcome === 'extra-signals') defect('extra-signals');
  if (reliableRead && (e.count ?? 0) > 1 && e.finding === 'multiple') defect('duplicate');
  if (
    reliableRead &&
    e.finding === 'different' &&
    e.fields.some((f) => f.state === 'different') &&
    e.basis !== 'new-identity'
  )
    defect('wrong-value');
  if (sentDifferent.length) defect('transmission-differs');
  if (sentHidden.length || !e.fields.length || e.fields.some((f) => f.state === 'hidden') || trial.unchecked)
    problems.add('unverified-fields');
  if (trial.transmission && !sameFields(e.fields, sent)) problems.add('inconsistent-evidence');
  if (!e.collection) problems.add('partial-collection');
  if (!stable || (!browser && !server)) problems.add('weak-evidence');
  if (e.stableReads < 2 || outcome === 'unstable') problems.add('unstable');
  function checkReads(read: typeof e) {
    if (s.readAttempts < Math.max(read.stableReads, read.pages ?? 0)) problems.add('inconsistent-evidence');
  }
  if (server && e.level !== 'sqlite') checkReads(e);
  if (browser) {
    if (trial.afterExit !== 'verified' || s.writes > 0) problems.add('browser-unverified');
    if (trial.afterExit === 'changed' && (e.finding === 'different' || e.finding === 'multiple'))
      defect('recheck-changed');
  } else if (trial.afterExit) problems.add('inconsistent-evidence');
  if (db || e.level === 'sqlite') {
    if (e.level !== 'sqlite' || db?.state !== 'matched' || db.reads < 2 || !db.growth)
      problems.add('database-unverified');
    if (db?.growth && db.growth !== 'one') problems.add('table-growth');
    if (db && (db.reads < e.stableReads + 2 || later?.sameIdentity !== undefined))
      problems.add('inconsistent-evidence');
    const surface = db?.surface;
    // Stable SQLite reads do not establish that a changing web view was repaired.
    // The last snapshot might be the first one to show the intended value.
    if (surface && surface.stableReads < 2) problems.add('unstable');
    if (surface && (!surface.origin || surface.basis === 'none')) problems.add('weak-evidence');
    if (surface) {
      checkReads(surface);
      if (
        !['html', 'rest', 'graphql'].includes(surface.level) ||
        surface.origin === 'browser-store' ||
        surface.origin === 'test-database' ||
        ['unseen', 'unrelated'].includes(surface.finding) ||
        !sameFields(surface.fields, e.fields) ||
        (surface.finding === 'match' &&
          (surface.count !== 1 || surface.fields.some((f) => f.state !== 'equal'))) ||
        (surface.finding === 'different' && !surface.fields.some((f) => f.state === 'different'))
      )
        problems.add('inconsistent-evidence');
    }
    if (
      surface &&
      (surface.fields.some((f) => f.state === 'different') ||
        (surface.collection && surface.count !== e.count) ||
        surface.finding === 'multiple')
    ) {
      if (surface.stableReads >= 2 && surface.basis !== 'none') defect('surface-disagrees');
      else problems.add('surface-disagrees');
    }
  }
  if (later) {
    if (!server || later.level !== e.level || later.prior) problems.add('inconsistent-evidence');
    if (outcome === 'confirmed' && !['token', 'distinctive-value'].includes(e.basis))
      problems.add('inconsistent-evidence');
    if (later.sameIdentity === false || later.outcome === 'other-identity') defect('identity-changed');
    if (later.outcome === 'multiple') defect('duplicate');
    if (later.outcome === 'changed') defect('recheck-changed');
    if (later.outcome === 'missing') {
      // A session-scoped list can disappear in its entirety without data loss.
      if (later.initial !== 'unseen' && report.followUp?.status === 'issues') defect('recheck-missing');
      else problems.add('recheck-missing');
    }
    if (later.outcome === 'unknown' || later.stableReads < 2 || later.reason)
      problems.add('recheck-incomplete');
    if (
      later.outcome === 'found' &&
      (later.count !== 1 ||
        !sameFields(e.fields, later.fields) ||
        later.fields.some((f) => f.state !== 'equal'))
    )
      problems.add('inconsistent-evidence');
    if (later.fields.some((f) => f.state === 'hidden')) problems.add('unverified-fields');
    if (outcome === 'confirmed' && (later.initial || later.initialCount !== undefined))
      problems.add('inconsistent-evidence');
  } else if (server && attributable && e.collection && report.settings.fullWindow) {
    problems.add('missing-recheck');
  }
  if (outcome === 'confirmed') {
    if (
      trial.reasons.length ||
      e.finding !== 'match' ||
      e.count !== 1 ||
      !attributable ||
      e.fields.some((f) => f.state !== 'equal') ||
      s.blocked ||
      (server && (s.writes !== 1 || s.accepted !== 1)) ||
      (browser && e.origin !== 'browser-store') ||
      (e.level === 'sqlite' && e.origin !== 'test-database') ||
      (server && e.origin === 'browser-store') ||
      (e.level !== 'sqlite' && e.origin === 'test-database')
    )
      problems.add('inconsistent-evidence');
  } else if (!issue) problems.add('not-confirmed');

  return {
    status: issue ? 'issue' : problems.size ? 'incomplete' : 'verified',
    outcome,
    source: e.level,
    records: e.count,
    writes: s.writes,
    httpErrors: s.httpErrors ?? [],
    concerns: [...problems],
    different,
    hidden,
    sentDifferent,
    sentHidden,
    ...(later ? { recheck: later.outcome } : {}),
  };
}
