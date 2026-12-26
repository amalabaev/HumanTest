import type { RecordData, ReadSample } from '../evidence/types';
import { asRecord } from '../evidence/json';
import { collectionParent, creationLinks } from '../evidence/created-links';
import { matchSample } from '../evidence/match';
import type { Journal, ReadTarget } from './journal';
import type { Reading } from './read';

/** Only validated relations survive JSON extraction. A WeakMap keeps every
 * URL out of the sanitized record, field matcher, report and checkpoint. */
const links = new WeakMap<RecordData, { id: string; href: string }>();

function explicitId(record: RecordData) {
  const ids = Object.keys(record).filter((k) => /^(?:_?id|uuid|uid|guid|pk)$/i.test(k));
  if (ids.length !== 1) return;
  const id = record[ids[0]];
  if (typeof id === 'number' && Number.isSafeInteger(id) && id >= 0) return String(id);
  // A short route word such as "all" or "new" is not a record identifier.
  if (typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) && /\d/.test(id)) return id;
}

/** Bind only a real child of this collection to the corresponding raw row.
 * The HAL fallback identity inferred only from a link is never sufficient.
 * An explicit ID and a separate matching self relation are both required. */
export function rememberRowLinks(data: unknown, samples: ReadSample[], base: URL) {
  if (base.search || base.hash) return;
  const parent = collectionParent(base);
  for (const sample of samples) {
    if (!sample.linked || sample.shape !== 'collection' || sample.auxiliary || sample.partial || sample.stale)
      continue;
    let rows: unknown = data;
    for (const key of sample.hints ?? []) {
      if (!asRecord(rows) || !Object.hasOwn(rows, key)) {
        rows = null;
        break;
      }
      rows = rows[key];
    }
    if (!Array.isArray(rows) || rows.length !== sample.records.length) continue;
    for (const [i, record] of sample.records.entries()) {
      const row: unknown = rows[i];
      if (!asRecord(row) || !(row.links || row._links)) continue;
      const id = explicitId(record);
      if (!id || explicitId(row) !== id) continue;
      const href = creationLinks(base, {}, { links: row.links, _links: row._links }, [id]).detail;
      if (!href) continue;
      const path = new URL(href).pathname.replace(/\/$/, '').replace(/\.json$/i, '');
      if (path === parent + '/' + id) links.set(record, { id, href });
    }
  }
}

export function observedRowLink(sample: ReadSample, id: string) {
  const rows = sample.records.filter((r) => explicitId(r) === id);
  if (rows.length !== 1) return;
  const link = links.get(rows[0]);
  if (link?.id === id) return link.href;
}

/** A link on a different row never grants an opportunity to read that row.
 * Limit added work to one uniquely related detail per round and only when
 * the complete list omitted fields and no explicit detail was already used. */
export function linkedDetail(
  reads: Reading[],
  targets: ReadTarget[],
  journal: Journal,
): ReadTarget | undefined {
  const lists = reads.filter(
    ({ sample: s, target: t }) =>
      s.source === 'rest' &&
      s.linked &&
      !s.stale &&
      !s.partial &&
      !s.auxiliary &&
      s.shape === 'collection' &&
      t?.linked &&
      t.channel === 'rest' &&
      !t.partial,
  );
  if (lists.length !== 1 || !lists[0].sample.records.some((r) => links.has(r))) return;
  if (
    targets.some(
      (t) =>
        t.key !== lists[0].target?.key &&
        t.linked &&
        (t.origin === 'write-location' || t.origin === 'observed-detail'),
    )
  )
    return;
  const intent = journal.detailIntent;
  if (!intent) return;
  const { sample, target } = lists[0];
  let identities: string[] = [];
  const match = matchSample(sample, {
    ...intent,
    before: journal.baseline.get(sample.key),
    trackIdentities: (ids) => {
      identities = ids;
    },
  });
  if (
    !match.enumerable ||
    match.count !== 1 ||
    match.basis !== 'token' ||
    !match.unobserved.length ||
    match.different.length ||
    identities.length !== 1
  )
    return;
  const [id] = identities;
  const reply = target!.replyIds;
  if (reply?.length && (reply.length !== 1 || reply[0] !== id)) return;
  const url = observedRowLink(sample, id);
  if (!url || journal.carriesAddress(new URL(url)) || targets.some((t) => t.url === url)) return;
  return {
    key: 'self|' + url,
    url,
    origin: 'observed-detail',
    channel: 'rest',
    partial: false,
    linked: true,
    priority: 80,
    replyIds: [id],
    rowLink: true,
  };
}
