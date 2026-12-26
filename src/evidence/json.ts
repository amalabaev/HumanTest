import type { ReadSample, RecordData } from './types';

/** Small, transient views. The browser and API response are disposed separately. */
export const MAX_BODY = 1_600_000;
const MAX_ROWS = 1_000;
const MAX_NODES = 22_000;
const MAX_DEPTH = 7;
// A page join may explain a count mismatch, never discarded or truncated rows.
// Keep this local to the extracted sample without exporting any original data.
const incompleteRows = new WeakSet<ReadSample>();
export function discardedRows(sample: ReadSample) {
  return incompleteRows.has(sample);
}
const metadata =
  /^(?:_?links|meta|metadata|pagination|paging|page_info|pageInfo|errors?|extensions|__typename|notices?|message|logs?|cursors?|request|input|debug|echo|(?:echo|request|submitted)[_-]?(?:body|data|values|input|params|payload|variables|fields|headers)|filters?|search|query|headers?|parameters?|params|payloadSent|context|tracking|trace|warnings?|responseHeaders|config|userAgent|original|previous|stats|temporary|validation|telemetry|analytics|success|ok)$/i;
const unsafe =
  /^(?:__proto__|prototype|constructor|__recordId|__text)$|(?:secret|token|creditcard|cardnumber|password|passcode|credential|sessionid|authenticat|authoriz|apikey|api_key|privatekey|private_key|signature|passwordhash|csrf|cookie|bearer|jwt|signedurl|cvv)/i;

export function asRecord(v: unknown): v is RecordData {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function parseBody(body: string | Buffer): unknown {
  if (body.length > MAX_BODY || !body.length) return null;
  const text = (typeof body === 'string' ? body : body.toString('utf8')).trimStart();
  if (text[0] !== '[' && text[0] !== '{') return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Ignore error envelopes and acknowledgements even when a server returns status 200. */
export function looksRejected(item: unknown): boolean {
  if (!asRecord(item)) return false;
  if (item.ok === false || item.success === false || item.accepted === false) return true;
  if (typeof item.status === 'number' && item.status >= 400) return true;
  if (typeof item.status === 'string' && /^(error|fail(?:ed|ure)?|rejected|invalid)$/i.test(item.status))
    return true;
  if (
    typeof item.error === 'string'
      ? !!item.error.trim()
      : asRecord(item.error)
        ? Object.keys(item.error).length > 0
        : item.error === true
  )
    return true;
  return Array.isArray(item.errors)
    ? item.errors.length > 0
    : asRecord(item.errors) && Object.keys(item.errors).length > 0;
}

/** IDs in successful write replies are only a correlation signal. Never a persistence check. */
export function idsFromReply(value: unknown): string[] {
  const ids = new Set<string>();
  let remaining = 120;
  function walk(v: unknown, depth: number) {
    if (--remaining < 0 || depth > 4 || ids.size >= 8) return;
    // Some creation endpoints return their entire list. None of those IDs
    // can safely be attributed to this write without an independent marker.
    if (Array.isArray(v)) {
      if (v.length === 1) walk(v[0], depth + 1);
      return;
    }
    if (!asRecord(v) || looksRejected(v)) return;
    const entries = Object.entries(v).slice(0, 50);
    for (const [k, x] of entries)
      if (
        /^(?:id|_id|uuid|uid|insertId|lastInsertRowid)$/i.test(k) &&
        (typeof x === 'string' || typeof x === 'number') &&
        String(x).length > 0 &&
        String(x).length <= 100
      )
        ids.add(String(x));
    if (ids.size > 0) return;
    for (const [k, x] of entries)
      if (
        !unsafe.test(k) &&
        !metadata.test(k) &&
        (/^(?:data|result|item|record|node|payload|document|created|resource|entity|contact|user)$/i.test(k) ||
          entries.length === 1)
      )
        walk(x, depth + 1);
  }
  walk(value, 0);
  return ids.size === 1 ? [...ids] : [];
}

function num(v: unknown) {
  return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^\d+$/.test(v))
    ? Number(v)
    : undefined;
}
export const totalKey =
  /^(?:total|total_?(?:count|records|items|elements|docs)|records_?total|@odata\.count|hydra:totalItems)$/i;
export const activePageFlag = (value: unknown) =>
  value != null &&
  value !== 0 &&
  value !== false &&
  !(typeof value === 'string' && /^(?:false|no|0|)$/i.test(value.trim()));
/** A nonempty list of navigation relations may point to another page. Never
 * reinterpret its elements as rows or choose one from an unknown link format. */
export function uncertainNavigation(item: RecordData) {
  return [item.links, item._links, item.paging, item.pagination, item.pageInfo, item.page_info].some(
    (value) => value != null && !asRecord(value) && !(Array.isArray(value) && value.length === 0),
  );
}
/** Read only known navigation envelopes. Their contents are never rows. Keep
 * extraction and follow-up reads in agreement about where a page can end. */
export function pageMetadata(obj: RecordData): RecordData[] {
  const nav = new Set<RecordData>();
  for (const root of [obj, obj.meta, obj.metadata]) {
    if (!asRecord(root)) continue;
    nav.add(root);
    for (const part of [
      root.pagination,
      root.paging,
      root.pageInfo,
      root.page_info,
      root.page,
      root.links,
      root._links,
    ]) {
      if (!asRecord(part)) continue;
      nav.add(part);
      for (const nested of [part.links, part._links, part.pagination, part.paging]) {
        if (asRecord(nested)) nav.add(nested);
      }
    }
  }
  return [...nav];
}
export function pagePartial(obj: RecordData, received: number): boolean {
  for (const item of pageMetadata(obj)) {
    if (uncertainNavigation(item)) return true;
    if (asRecord(item.cursors) && (item.cursors.after || item.cursors.before)) return true;
    if (item === obj.page && (num(item.number) ?? 0) > (asRecord(obj._embedded) ? 0 : 1)) return true;
    const entries = Object.entries(item);
    if (entries.length > MAX_ROWS) return true;
    const exact = entries.some(([key, value]) => totalKey.test(key) && num(value) === received);
    const last = entries.some(
      ([key, value]) =>
        (/^(?:total_?pages|page_?count|pages|last_?page)$/i.test(key) && num(value) === 1) ||
        (/^has[_-]?(?:more|next(?:[_-]?page)?)$/i.test(key) && (value === false || value === 0)),
    );
    for (const [k, v] of entries) {
      if (
        /^(?:has[_-]?(?:next(?:[_-]?page)?|more|prev(?:ious)?(?:[_-]?page)?)|(?:is[_-]?)?(?:partial|truncated|incomplete|filtered))$/i.test(
          k,
        ) &&
        activePageFlag(v)
      )
        return true;
      if (
        /^(?:next(?:[_-]?page)?(?:[_-]?(?:url|link|cursor|token))?|continuation[_-]?token|prev|previous|@odata\.nextLink|hydra:next)$/i.test(
          k,
        ) &&
        !!v
      )
        return true;
      const n = num(v);
      if (totalKey.test(k) && n !== received) return true;
      if (/^records_?filtered$/i.test(k) && (n !== received || !entries.some(([key]) => totalKey.test(key))))
        return true;
      if (n === undefined) continue;
      if (/^count$/i.test(k) && n > received) return true;
      if (/^(?:pages|last_?page|total_?pages|page_?count|current_?page|page_?number|page)$/i.test(k) && n > 1)
        return true;
      if (/^(?:skip|offset|startIndex)$/i.test(k) && n > 0) return true;
      if (
        /^(?:page_?size|per_?page|limit|take)$/i.test(k) &&
        n > 0 &&
        (received > n || (received === n && !(exact && last)))
      )
        return true;
    }
  }
  return false;
}

/** A declared row range covers a snapshot only when its unit, boundaries,
 * denominator and observed row count agree, including a known empty list. */
export function fullRange(headers: Record<string, string>, size: number) {
  const unit = headers['range-unit'];
  if (unit !== undefined && !/^(?:rows|items)$/i.test(unit)) return false;
  if (/\bcount\s*=\s*["']?(?:planned|estimated)\b/i.test(headers['preference-applied'] || '')) return false;
  const match = headers['content-range']?.match(
    /^(?:(rows|items) )?(\*|0-(?:0|[1-9]\d{0,7}))\/(0|[1-9]\d{0,7})$/i,
  );
  if (!match || (unit && match[1] && unit.toLowerCase() !== match[1].toLowerCase())) return false;
  return Number(match[3]) === size && match[2] === (size === 0 ? '*' : '0-' + (size - 1));
}

/** Some APIs serialize page metadata as JSON in X-Pagination. Treat missing
 * or contradictory evidence as partial. Never obtain a follow-up URL here. */
function fullHeaderPage(text: string, size: number): boolean {
  const value = text.length <= 4096 ? parseBody(text) : null;
  if (!asRecord(value) || Object.keys(value).length > 24) return false;
  // The supported header is flat. A duplicate JSON key must not overwrite
  // an earlier, contradictory count or continuation flag.
  let keys = 0;
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) if (match[1]) keys++;
  if (keys !== Object.keys(value).length) return false;
  let counted = false;
  for (const [key, raw] of Object.entries(value)) {
    const n = num(raw);
    if (totalKey.test(key)) {
      if (n !== size) return false;
      counted = true;
    } else if (/^(?:current_?page|page_?number|page)$/i.test(key)) {
      if (n !== 1) return false;
    } else if (/^(?:total_?pages|page_?count|pages)$/i.test(key)) {
      if (n !== 1 && !(n === 0 && size === 0)) return false;
    } else if (/^(?:page_?size|per_?page|limit)$/i.test(key)) {
      if (!Number.isSafeInteger(n) || !n || n < size) return false;
    } else if (
      /^(?:has[_-]?(?:next|previous|prev|more)(?:[_-]?page)?|filtered|truncated|partial)$/i.test(key)
    ) {
      if (raw !== false && raw !== 0 && !(typeof raw === 'string' && /^(?:false|0)$/i.test(raw))) return false;
    } else return false;
  }
  return counted;
}

export function partialHeaders(headers: Record<string, string>, size: number) {
  if (headers['x-pagination'] !== undefined && !fullHeaderPage(headers['x-pagination'], size)) return true;
  if (/\brel\s*=\s*(?:["'][^"',;]*\b)?(?:prev(?:ious)?|next|last)\b/i.test(headers.link || '')) return true;
  for (const key of ['x-total-count', 'x-total', 'x-wp-total']) {
    if (headers[key] !== undefined && num(headers[key]) !== size) return true;
  }
  for (const key of ['x-total-pages', 'x-page-count', 'x-wp-totalpages']) {
    if (headers[key] !== undefined && num(headers[key]) !== 1 && !(size === 0 && num(headers[key]) === 0))
      return true;
  }
  if ((num(headers['x-page']) ?? 0) > 1 || (headers['x-next-page'] || '').trim()) return true;
  if (
    ['x-filtered', 'x-has-next', 'x-has-more', 'x-truncated', 'x-partial'].some((k) =>
      activePageFlag(headers[k]),
    )
  )
    return true;
  if (
    (headers['content-range'] !== undefined || headers['range-unit'] !== undefined) &&
    !fullRange(headers, size)
  )
    return true;
  return false;
}

interface JsonSource {
  source: 'rest' | 'graphql';
  key: string;
  partial?: boolean;
  linked?: boolean;
  headers?: Record<string, string>;
}
type Group = { data: unknown; envelope: RecordData[]; path: string[] };

/**
 * Extract separate collections from REST and GraphQL envelopes. Keep the actual
 * record boundary intact. A nested list inside a record does not become another
 * copy of the parent. Treat scalar arrays as ambiguous rather than as rows.
 */
export function extractJson(value: unknown, info: JsonSource): ReadSample[] {
  if (!value || looksRejected(value)) return [];
  const list: ReadSample[] = [];
  let nodes = 0,
    clipped = false;
  const scrub = (v: unknown, depth: number): unknown => {
    if (depth > MAX_DEPTH || ++nodes > MAX_NODES) {
      clipped = true;
      return undefined;
    }
    if (typeof v === 'string') {
      if (v.length <= 2500) return v;
      clipped = true;
      return undefined;
    }
    if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
    if (Array.isArray(v))
      return v
        .slice(0, 24)
        .map((x) => scrub(x, depth + 1))
        .filter((x) => x !== undefined);
    if (!asRecord(v)) return undefined;
    const result: RecordData = Object.create(null);
    const fields = Object.entries(v);
    if (fields.length > 80) clipped = true;
    for (const [name, x] of fields.slice(0, 80)) {
      if (
        name.length > 125 ||
        unsafe.test(name) ||
        metadata.test(name) ||
        /^@odata\./i.test(name) ||
        nodes > MAX_NODES
      )
        continue;
      if (/^location$/i.test(name) && typeof x === 'string' && /^(?:https?:|\/)/i.test(x)) continue;
      const child = scrub(x, depth + 1);
      if (child !== undefined) result[name] = child;
    }
    return result;
  };
  function insert(group: Group, rows: unknown[], shape: 'collection' | 'detail', extraPartial = false) {
    const records: RecordData[] = [];
    clipped = false;
    let invalid = false;
    for (const r of rows.slice(0, MAX_ROWS)) {
      if (!asRecord(r)) {
        invalid = true;
        continue;
      }
      const clean = scrub(r, 0);
      if (asRecord(clean) && Object.keys(clean).length > 0) records.push(clean);
      else invalid = true;
      if (nodes > MAX_NODES) break;
    }
    if (rows.length && !records.length) return;
    const { path, envelope } = group;
    const loss = clipped || invalid || nodes > MAX_NODES || rows.length > MAX_ROWS;
    const partial =
      !!info.partial ||
      extraPartial ||
      loss ||
      envelope.some((obj) => pagePartial(obj, records.length)) ||
      partialHeaders(info.headers || {}, records.length);
    const sample = {
      source: info.source,
      key: JSON.stringify([info.key, path, shape]),
      shape,
      records,
      partial,
      linked: !!info.linked,
      hints: path,
    };
    if (loss) incompleteRows.add(sample);
    list.push(sample);
  }
  const queue: Group[] = [{ data: value, envelope: [], path: [] }];
  let groupBudget = 90;
  while (queue.length && list.length < 10 && groupBudget-- > 0 && nodes < MAX_NODES) {
    const group = queue.shift()!;
    const { data, envelope, path } = group;
    if (path.length > 5) continue;
    if (Array.isArray(data)) {
      if (path.at(-1) === 'edges') {
        insert(
          group,
          data.map((x) => (asRecord(x) ? x.node : null)),
          'collection',
        );
      } else if (data.length === 0 || data.some(asRecord)) {
        insert(group, data, 'collection');
      }
      continue;
    }
    if (!asRecord(data) || looksRejected(data)) continue;
    const entries = Object.entries(data)
      .slice(0, MAX_ROWS + 1)
      .filter(
        ([key, item]) =>
          key.length <= 125 &&
          !unsafe.test(key) &&
          !metadata.test(key) &&
          !/^@odata\./i.test(key) &&
          !(
            key === 'page' &&
            asRecord(item) &&
            ('number' in item || 'totalElements' in item || 'totalPages' in item)
          ),
      );
    if (!entries.length) continue;
    // Dictionary keyed by numeric IDs / UUIDs. Arbitrary object maps remain ambiguous.
    if (
      entries.every(
        ([key, item]) =>
          asRecord(item) &&
          (/^(?:\d+|[a-f\d]{8}-[a-f\d-]{20,})$/i.test(key) || String(item.id ?? item._id ?? '') === key),
      )
    ) {
      insert(
        { ...group, envelope: [...envelope, data] },
        entries.map(([key, item]) => ({
          ...(item as RecordData),
          id: (item as RecordData).id ?? (item as RecordData)._id ?? key,
        })),
        'collection',
      );
      continue;
    }
    const entity = entries.some(
      ([name, x]) => /^(?:id|_id|uuid|uid)$/i.test(name) && ['number', 'string'].includes(typeof x),
    );
    const containers = entries.filter(([, item]) => Array.isArray(item) || asRecord(item));
    const obviousList = containers.some(
      ([name, item]) =>
        Array.isArray(item) &&
        (/^(?:items|data|rows|docs|list|nodes|edges|value|entries|results|records|content|hydra:member)$/i.test(
          name,
        ) ||
          (item.length > 0 && asRecord(item[0]))),
    );
    const likelyFields = entries.filter(
      ([name, item]) =>
        !asRecord(item) &&
        !Array.isArray(item) &&
        !/^(?:total|code|count|timestamp|offset|page|limit|size|status|version|duration|time|length|hasMore|next|prev|type|totalCount|pageSize|totalPages)$/i.test(
          name,
        ),
    );
    if (entity || (!obviousList && likelyFields.length)) {
      insert(group, [data], 'detail');
      if (entity || containers.length === 0) continue;
    }
    for (const [name, item] of containers.slice(0, 24)) {
      if (queue.length >= 64) break;
      queue.push({ data: item, envelope: [...envelope, data], path: [...path, name] });
    }
  }
  return list;
}
