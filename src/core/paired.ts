import { createHash } from 'node:crypto';
import type { JudgedRead } from './decision';
import type { Match } from '../evidence/types';
import { collectionParent } from '../evidence/created-links';

/** A summary view can establish the number of rows while a detail endpoint
 * provides omitted columns. The list and the detail must independently identify
 * the same record. Nothing here creates a URL or causes another HTTP request. */
function suitable(read: JudgedRead) {
  const { sample, match, target, fingerprints } = read;
  return (
    sample.source === 'rest' &&
    sample.linked &&
    !sample.auxiliary &&
    !sample.stale &&
    !sample.partial &&
    !!target?.linked &&
    target.channel === 'rest' &&
    !target.partial &&
    match.count === 1 &&
    fingerprints.length === 1 &&
    ['token', 'distinctive-value', 'response-id'].includes(match.basis)
  );
}
function sameRecord(list: JudgedRead, detail: JudgedRead, token: string) {
  if (list.fingerprints[0] !== detail.fingerprints[0]) return false;
  const a = new URL(list.target!.url),
    b = new URL(detail.target!.url);
  if (a.origin !== b.origin || b.search || a.hash || b.hash) return false;
  const parent = collectionParent(a);
  if (!parent || !b.pathname.startsWith(parent + '/')) return false;
  const tail = b.pathname
    .slice(parent.length + 1)
    .replace(/\/$/, '')
    .replace(/\.json$/, '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(tail)) return false;
  return createHash('sha256').update(token).update('\0').update(tail).digest('hex') === list.fingerprints[0];
}
export function joinListAndDetail(reads: JudgedRead[], token: string): JudgedRead | undefined {
  const candidates = reads.filter(suitable);
  const lists = candidates.filter(
    (r) =>
      r.match.enumerable &&
      r.match.unobserved.length &&
      r.sample.shape === 'collection' &&
      r.match.basis !== 'response-id',
  );
  const details = candidates.filter(
    (r) =>
      r.sample.shape === 'detail' &&
      r.sample.records.length === 1 &&
      (r.origin === 'write-location' || r.origin === 'observed-detail'),
  );
  const pairs = lists.flatMap((list) =>
    details.filter((d) => sameRecord(list, d, token)).map((detail) => ({ list, detail })),
  );
  if (pairs.length !== 1) return;
  const { list, detail } = pairs[0];
  const a = list.match,
    b = detail.match;
  if (a.different.some((k) => b.equal.includes(k)) || b.different.some((k) => a.equal.includes(k))) return;
  const equal = Array.from(new Set([...a.equal, ...b.equal]));
  const different = Array.from(new Set([...a.different, ...b.different]));
  const unobserved = a.unobserved.filter((k) => !equal.includes(k) && !different.includes(k));
  if (unobserved.length >= a.unobserved.length) return;
  const match: Match = {
    ...a,
    equal,
    different,
    unobserved,
    finding: different.length ? 'different' : unobserved.length ? 'insufficient' : 'match',
    score: Math.max(a.score, b.score),
  };
  return {
    ...list,
    match,
    origin: 'list-and-detail',
    confidence: Math.max(list.confidence, detail.confidence) + 12,
    stableReads: Math.min(list.stableReads, detail.stableReads),
    detail,
  };
}
