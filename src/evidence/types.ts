import type { ExpectedField } from '../form/types';

export type Source =
  | 'rest'
  | 'graphql'
  | 'html'
  | 'local-storage'
  | 'indexed-db'
  | 'session-storage'
  | 'sqlite';
export type RecordData = Record<string, unknown>;

/**
 * In-memory normalized result from one read. Never export raw data, names,
 * paths, identifiers, or field values. Key groups snapshots of the same source.
 */
export interface ReadSample {
  source: Source;
  key: string;
  records: RecordData[];
  /** True if collection is known to be truncated or filtered. */
  partial: boolean;
  pages?: number;
  /** A shared or server cache responded despite the no-cache request. */
  stale?: boolean;
  /** An adjacent list in the payload, never independent proof of a creation. */
  auxiliary?: boolean;
  /** A single resource lookup cannot establish uniqueness. */
  shape: 'collection' | 'detail';
  /** Source backed by a read operation associated with this form's write. */
  linked: boolean;
  /** Additional data for matching keys such as nested local storage collections; private. */
  hints?: string[];
}
export interface MatchOptions {
  fields: ExpectedField[];
  /** Distinctive suffix assigned before the input; not necessarily visible in every field. */
  token: string;
  /** Actual server-generated identifiers seen in mutation replies. Optional corroboration, never a uniqueness guarantee. */
  responseIds?: string[];
  /** The corresponding collection read before the gesture, when available. */
  before?: ReadSample;
  /** Enable post-edit comparisons if explicitly requested and isolated. Default creation. */
  edit?: boolean;
  /** Internal only. Compare stable row identities across reads in memory.
   * Never include this list in Match, logs, reports, or persisted data. */
  trackIdentities?: (ids: string[]) => void;
  /** Opaque, per-trial comparison keys for identity changes and volatile values. */
  trackSnapshot?: (ids: string[], projection: string) => void;
}
export type Basis = 'token' | 'distinctive-value' | 'response-id' | 'new-identity' | 'none';
export type Finding = 'match' | 'different' | 'multiple' | 'unseen' | 'unrelated' | 'insufficient';
export interface Match {
  finding: Finding;
  basis: Basis;
  /** Number of distinct attributable rows. */
  count: number;
  /** IDs into fields, never original names/values. */
  equal: string[];
  different: string[];
  unobserved: string[];
  /** True only for non-truncated collections. Does not establish durable storage. */
  enumerable: boolean;
  /** Input point for ranking observations within one channel. Higher means more credible, 0..100. */
  score: number;
}
