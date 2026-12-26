import type { FieldKind, FormIssue, Gesture, SensitiveDetail } from '../form/types';
import type { Basis, Finding, Source } from '../evidence/types';

export const VERSION = '0.2.0';
export const GESTURES: readonly Gesture[] = ['click', 'type', 'enter-button', 'enter-field'];
export type Language = 'en' | 'fr';
export type Level = Source | 'form-only' | 'none';
/** Confirmed is limited to the channel, fields and observation window reported. */
export type Verdict =
  | 'confirmed'
  | 'observed'
  | 'extra-signals'
  | 'wrong-value'
  | 'duplicate'
  | 'rejected'
  | 'unseen'
  | 'inconclusive'
  | 'skipped'
  | 'unstable';
export type Severity = 'pass' | 'warning' | 'fail' | 'unknown' | 'skip';
export type Reason =
  | FormIssue
  | 'unchecked-fields'
  | 'no-gesture-effect'
  | 'before-submit'
  | 'navigation'
  | 'deadline'
  | 'blocked-origin'
  | 'unfit-target'
  | 'browser-session'
  | 'no-independent-read'
  | 'filtered'
  | 'single-record'
  | 'disagreement'
  | 'no-write'
  | 'no-observable-result'
  | 'some-fields-hidden'
  | 'no-identifier'
  | 'unfinished'
  | 'transient-error'
  | 'late-change'
  | 'unstable-result'
  | 'invalid-reply'
  | 'unreadable'
  | 'changed-intent'
  | 'submission-only'
  | 'no-collection'
  | 'limited-sample'
  | 'repeated-send'
  | 'too-many-requests'
  | 'network-error'
  | 'error-with-records'
  | 'reference-unavailable'
  | 'sqlite-absent'
  | 'sqlite-ambiguous'
  | 'sqlite-unsupported'
  | 'sqlite-unavailable'
  | 'sqlite-prior'
  | 'sqlite-no-growth'
  | 'sqlite-extra-rows'
  | 'not-observed-in-window'
  | 'method-rejected'
  | 'stale-data'
  | 'unsupported-action';
export type ReadOrigin =
  | 'navigation'
  | 'observed-list'
  | 'observed-detail'
  | 'write-location'
  | 'collection'
  | 'project'
  | 'browser-store'
  | 'query'
  | 'linked-list'
  | 'list-and-detail'
  | 'test-database'
  | 'response-list';
export type Entry = 'new-link' | 'dialog';
export interface FieldResult {
  key: string;
  kind: FieldKind;
  state: 'equal' | 'different' | 'hidden';
}
export interface Evidence {
  level: Level;
  origin: ReadOrigin | null;
  /** Finite semantic labels only. No raw URLs, selectors, tokens, input names, records or headers. */
  basis: Basis;
  finding: Finding;
  count: number | null;
  collection: boolean;
  /** Number of matching independent reads, not a guarantee of permanent durability. */
  stableReads: number;
  /** Number of consecutive pages in one independent snapshot. */
  pages?: number;
  fields: FieldResult[];
}
export interface Signals {
  submissions: number;
  /** Only mutations associated with the form, not GETs or unrelated activity. */
  writes: number;
  accepted: number;
  rejected: number;
  failed: number;
  /** Only HTTP errors returned for actual attributed writes. */
  httpErrors?: number[];
  readAttempts: number;
  blocked: number;
}
export interface Trial {
  gesture: Gesture;
  /** Browser-only persistence across leaving the form within this isolated profile. */
  afterExit?: 'verified' | 'changed' | 'unavailable';
  /** A full independent match despite a failed or rejected request. */
  retryRisk?: true;
  /** Optional, explicitly authorized local database read. No path or schema. */
  database?: {
    state: 'matched' | 'absent' | 'ambiguous' | 'unsupported' | 'unavailable' | 'prior';
    reads: number;
    growth?: 'one' | 'none' | 'more';
    surface?: Evidence;
  };
  entry?: Entry;
  transmission?: FieldResult[];
  unchecked?: number;
  detail?: SensitiveDetail;
  repeat: number;
  outcome: Verdict;
  reasons: Reason[];
  evidence: Evidence;
  signals: Signals;
  elapsedMs: number;
  /** First attributable observation measured from submission. */
  firstSeenMs: number | null;
  observedMs: number;
}
export interface GestureResult {
  gesture: Gesture;
  outcome: Verdict;
  severity: Severity;
  repeats: number;
  /** Repeated result for the same input strategy, independent of token values. */
  consistent: boolean;
  trials: Trial[];
}
export interface Run {
  /** Only fixed public labels, no URL or arbitrary project metadata. */
  label: string;
  kind: 'local' | 'demo';
  results: GestureResult[];
  status: 'pass' | 'issues' | 'partial';
  elapsedMs: number;
  /** Same records, fresh browser context after every gesture. Never a restart. */
  followUp?: {
    attempts: number;
    reads: number;
    elapsedMs: number;
    status: 'pass' | 'issues' | 'partial';
    results: import('./checkpoint').RecheckResult[];
  };
}
export interface AuditReport {
  schema: 'humantest/v1';
  version: string;
  generatedAt: string;
  language: Language;
  chromium: string;
  runs: Run[];
  elapsedMs: number;
  settings: {
    repetitions: number;
    gestures: Gesture[];
    observationMs: number;
    settleMs: number;
    fullWindow?: boolean;
  };
}
export interface Timings {
  /** Maximum observation after the action; not the navigation timeout. */
  observationMs: number;
  /** Minimum quiet period before finalizing a positive finding. */
  settleMs: number;
  actionMs: number;
}
export interface RunOptions extends Timings {
  target: string;
  database?: import('../discovery/database').TestDatabase;
  fullWindow?: boolean;
  gestures: Gesture[];
  repetitions: number;
  /** Strings are private, never serialized in AuditReport. */
  apiOrigin?: string;
  projectReads?: string[];
  form?: string;
  submit?: string;
  index?: number;
  signal?: AbortSignal;
  /** Opt-in callback for a private, separate readback checkpoint. */
  capture?: (probe: import('./checkpoint').CheckpointProbe) => void;
  /** Store synthetic wire markers privately when explicitly requested. */
  retain?: (marker: import('./checkpoint').LookupMarker) => void;
}
