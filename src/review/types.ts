import type { Gesture, FieldKind } from '../form/types';
import type { Level, Verdict } from '../core/types';
import type { RecheckOutcome } from '../core/checkpoint';

// Results are also the public MCP wire format. Labels are enumerations, never project text.
export type Assessment = 'verified' | 'issue' | 'incomplete';
export type ReviewDecision = Assessment | 'fixed' | 'regression';
export type Concern =
  | 'not-tested'
  | 'skipped'
  | 'quick-mode'
  | 'not-confirmed'
  | 'unstable'
  | 'wrong-value'
  | 'duplicate'
  | 'request-failed'
  | 'retry-risk'
  | 'extra-signals'
  | 'transmission-differs'
  | 'unverified-fields'
  | 'partial-collection'
  | 'weak-evidence'
  | 'missing-recheck'
  | 'recheck-incomplete'
  | 'recheck-changed'
  | 'recheck-missing'
  | 'identity-changed'
  | 'database-unverified'
  | 'table-growth'
  | 'surface-disagrees'
  | 'browser-unverified'
  | 'inconsistent-evidence';
export type CoverageGap =
  | 'scenario-unconfirmed'
  | 'shorter-window'
  | 'shorter-settle'
  | 'timing-changed'
  | 'sequence-changed'
  | 'submission-lost'
  | 'pagination-lost'
  | 'reduced-mode'
  | 'trial-removed'
  | 'entry-changed'
  | 'field-removed'
  | 'field-order-changed'
  | 'field-hidden'
  | 'source-changed'
  | 'collection-lost'
  | 'transmission-lost'
  | 'recheck-lost'
  | 'identity-lost'
  | 'database-lost'
  | 'surface-lost'
  | 'browser-check-lost';

export interface TrialAssessment {
  status: Assessment;
  outcome: Verdict | 'not-tested';
  source: Level;
  records: number | null;
  writes: number;
  httpErrors: number[];
  concerns: Concern[];
  /** Only field categories are exposed. Repeated categories need not name the same control. */
  different: FieldKind[];
  hidden: FieldKind[];
  sentDifferent: FieldKind[];
  sentHidden: FieldKind[];
  recheck?: RecheckOutcome;
}
export interface TrialReview {
  gesture: Gesture;
  repeat: number;
  before?: TrialAssessment;
  after?: TrialAssessment;
  gaps: CoverageGap[];
  change?: 'added' | 'removed' | 'resolved' | 'regressed' | 'persistent' | 'unchanged' | 'uncertain';
}
export interface ReviewCounts {
  requested: number;
  tested: number;
  verified: number;
  issues: number;
  incomplete: number;
  retryRisks: number;
}
export interface ReviewResult {
  schema: 'humantest/review-v1';
  mode: 'audit' | 'compare';
  sameScenario?: boolean;
  decision: ReviewDecision;
  exitCode: 0 | 1 | 2;
  before?: ReviewCounts;
  after: ReviewCounts;
  /** Distinct gaps, including comparison-wide gaps. */
  gaps: CoverageGap[];
  /** Distinct concerns about the current report, including run-wide limits. */
  concerns: Concern[];
  trials: TrialReview[];
}
