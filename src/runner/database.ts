import type { TestDatabase } from '../discovery/database';
import { readSqlite, type SqliteRead } from '../evidence/sqlite';
import type { ExpectedField } from '../form/types';
import type { Reason, Trial } from '../core/types';
import { toEvidence, type Evaluation } from '../core/decision';
import type { Reading } from './read';

type State = NonNullable<Trial['database']>['state'];

export function lookupDatabase(
  db: TestDatabase,
  fields: ExpectedField[],
  token: string,
  sizes?: Map<string, number>,
): SqliteRead {
  const filename = db.current();
  return filename ? readSqlite(filename, fields, token, sizes) : { state: 'unavailable' };
}
export function databaseReason(state: State): Reason {
  switch (state) {
    case 'absent':
      return 'sqlite-absent';
    case 'ambiguous':
      return 'sqlite-ambiguous';
    case 'unsupported':
      return 'sqlite-unsupported';
    case 'prior':
      return 'sqlite-prior';
    default:
      return 'sqlite-unavailable';
  }
}

/** A database selection is an additional requested check. A successful GET
 * cannot silently stand in for a failed database read. Require a clean
 * baseline in the very same table before counting the new marker. */
export class DatabaseProbe {
  private reads = 0;
  private prior = new Map<string, number>();
  private sizes = new Map<string, number>();
  private growth?: NonNullable<Trial['database']>['growth'];
  private state: State = 'unavailable';
  private selected?: string;
  private ambiguous = false;
  constructor(
    private db: TestDatabase,
    private fields: ExpectedField[],
    private token: string,
  ) {}
  private read() {
    this.reads++;
    this.sizes.clear();
    this.growth = undefined;
    const result = lookupDatabase(this.db, this.fields, this.token, this.sizes);
    this.state = result.state;
    return result;
  }
  get reason() {
    return this.state === 'matched' ? undefined : databaseReason(this.state);
  }
  begin(): Reason | undefined {
    const result = this.read();
    if (result.state === 'absent') {
      this.prior = new Map(this.sizes);
      return;
    }
    if (result.state === 'matched') this.state = 'prior';
    return databaseReason(this.state);
  }
  snapshot(): Reading | undefined {
    if (this.ambiguous) return;
    const result = this.read();
    if (result.state === 'matched') {
      const sample = result.sample;
      const before = this.prior.get(sample.key);
      const after = this.sizes.get(sample.key);
      if (before !== undefined && after !== undefined && (!this.selected || sample.key === this.selected)) {
        this.growth = after <= before ? 'none' : after === before + 1 ? 'one' : 'more';
        this.selected = sample.key;
        return { origin: 'test-database', sample };
      }
      this.state = 'ambiguous';
    } else if (result.state === 'absent' && this.selected && !result.searchedKeys.includes(this.selected)) {
      this.state = 'ambiguous';
    }
    if (this.state === 'ambiguous') this.ambiguous = true;
    return;
  }
  summary(last?: Evaluation): NonNullable<Trial['database']> {
    const surface = last?.surface;
    return {
      state: this.state,
      reads: this.reads,
      ...(this.growth ? { growth: this.growth } : {}),
      ...(surface ? { surface: toEvidence(surface, this.fields) } : {}),
    };
  }
}
