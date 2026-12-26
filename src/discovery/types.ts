/** Limit static candidates once. Apply the separate request budget only
 * after the actual write identifies a resource. */
export const MAX_PROJECT_READS = 64;

/** A reference to a public literal in project source. No source code is returned. */
export interface Hint {
  /** Loopback origin for bases, root-relative path for pages or collection reads. */
  value: string;
  /** Slash-separated path relative to the selected project. */
  file: string;
  /** One-based location of the literal or call. */
  line: number;
  /** Ordering weight, not a probability or permission to issue a request. */
  score: number;
  kind: string;
}

export interface ProjectHints {
  bases: Hint[];
  pages: Hint[];
  reads: Hint[];
  /** Playwright test candidates. Helpers and configuration files are excluded. */
  specs: string[];
  /** Number of eligible text files actually read. */
  scanned: number;
  /** A scan limit, an unreadable path or an unsupported source interrupted coverage. */
  truncated: boolean;
}

export type Channel = 'bases' | 'pages' | 'reads';
export interface Collector {
  add(channel: Channel, value: string, line: number, score: number, kind: string): void;
  spec(): void;
  incomplete(): void;
}
