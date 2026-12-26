import { hasFilters, localUrl, readAllowed } from '../core/rules';
import {
  activePageFlag,
  asRecord,
  discardedRows,
  fullRange,
  pageMetadata,
  pagePartial,
  partialHeaders,
  totalKey,
  uncertainNavigation,
} from './json';
import { attachHalIdentities } from './rest';
import type { ReadSample, RecordData } from './types';

export const PAGE_LIMIT = 6;
const ROW_LIMIT = 1_000;
const pageKey = /^(?:_?page|p|pageNumber|page_number|page\[number\])$/i;
const offsetKey = /^(?:offset|skip|\$skip)$/i;
const cursorKey = /^(?:after|cursor|page\[after\])$/i;
const sizeKey = /^(?:_?limit|_?per_?page|take|size|page_?size|page\[size\])$/i;
const decimal = /^(?:0|[1-9]\d{0,7})$/;

export interface PagePart {
  url: string;
  rows: ReadSample;
  next?: string;
  total?: number;
  pages?: number;
  /** One-based, including a HAL page that explicitly reports a zero-based index. */
  number?: number;
  convention?: 'hal' | 'odata';
  size?: number;
  previous?: boolean;
  /** Other filters or incomplete records prevent a complete-list claim. */
  limited: boolean;
  end: boolean;
  invalid: boolean;
  /** Explicit evidence that this single projection covers the unfiltered list. */
  complete?: boolean;
}

function integer(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && decimal.test(value)) return Number(value);
}

function pointer(value: unknown) {
  if (asRecord(value)) {
    if (value.templated || (value.href != null && value.url != null && value.href !== value.url)) return;
    value = value.href ?? value.url;
  }
  if (
    typeof value !== 'string' ||
    !value ||
    value.length > 2048 ||
    /^\/\//.test(value) ||
    /[#\\{}]/.test(value)
  )
    return;
  // Reject normalized traversal even if URL resolution would lead back to us.
  const path = value.split('?')[0].replace(/^\.\//, '');
  if (/(?:^|\/)\.{1,2}(?:\/|$)|%(?:2e|2f|5c|25)/i.test(path)) return;
  return value;
}

/** Duplicate keys, two different page selectors, or conflicting page sizes
 * leave the URL's meaning dependent on the server's query parser. */
function unambiguous(url: URL) {
  const keys = new Set<string>();
  let positions = 0,
    sizes = 0;
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase();
    if (!name || keys.has(name) || keys.size >= 64) return false;
    keys.add(name);
    if (pageKey.test(name) || offsetKey.test(name) || cursorKey.test(name)) positions++;
    if (sizeKey.test(name)) {
      if (!integer(value)) return false;
      sizes++;
    }
    if ((pageKey.test(name) || offsetKey.test(name)) && !decimal.test(value)) return false;
  }
  return positions <= 1 && sizes <= 1;
}

function sameCollection(value: unknown, base: URL, index?: number, size?: number) {
  const address = pointer(value);
  if (!address) return false;
  let self: URL;
  try {
    self = localUrl(address, base.href);
  } catch {
    return false;
  }
  if (self.origin !== base.origin || self.pathname !== base.pathname || !unambiguous(self)) return false;
  for (const [key, v] of base.searchParams) if (self.searchParams.get(key) !== v) return false;
  // HAL may spell out defaults in its self link. Accept only values also
  // declared by this page, never an additional filter or a different index.
  for (const [key, v] of self.searchParams) {
    if (
      !base.searchParams.has(key) &&
      !(key === 'page' && Number(v) === index) &&
      !(key === 'size' && Number(v) === size)
    )
      return false;
  }
  return true;
}

type Position = { convention?: PagePart['convention']; received: number; size?: number };

/** Follow one observed step, preserving the path and every unrelated parameter.
 * Offsets must follow precisely the rows seen. An implicit zero-based first
 * page requires HAL's own page.number, never a guess from the next URL. */
function advance(href: string, from: string, position?: Position): string | undefined {
  let target: URL, base: URL;
  if (!pointer(href)) return;
  try {
    base = localUrl(from);
    target = localUrl(href, base.href);
  } catch {
    return;
  }
  if (
    target.origin !== base.origin ||
    target.pathname !== base.pathname ||
    base.hash ||
    target.hash ||
    !readAllowed(base) ||
    !readAllowed(target) ||
    !unambiguous(base) ||
    !unambiguous(target)
  )
    return;
  const keys = new Set([...target.searchParams.keys(), ...base.searchParams.keys()]);
  let changed = 0;
  for (const key of keys) {
    const before = base.searchParams.get(key),
      after = target.searchParams.get(key);
    if (before === after) continue;
    if (after === null) return;
    if (sizeKey.test(key) && before === null) {
      if (position?.convention === 'odata' || (position?.convention === 'hal' && key !== 'size')) return;
      if (position && Number(after) !== (position.size ?? position.received)) return;
      continue;
    }
    if (position?.convention === 'hal' && key !== 'page') return;
    if (position?.convention === 'odata' && !offsetKey.test(key)) return;
    if (pageKey.test(key)) {
      const first = position?.convention === 'hal' ? 0 : 1;
      const number = Number(before ?? first);
      if (Number(after) !== number + 1) return;
    } else if (offsetKey.test(key)) {
      const step = Number(after) - Number(before ?? 0);
      const expected =
        position?.received ?? integer([...base.searchParams].find(([name]) => sizeKey.test(name))?.[1]);
      if (step <= 0 || (expected !== undefined && step !== expected)) return;
    } else if (!cursorKey.test(key) || !/^[\w.+/=-]{1,384}$/.test(after)) return;
    changed++;
  }
  return changed === 1 ? target.href : undefined;
}

export function nextAddress(href: string, from: string): string | undefined {
  return advance(href, from);
}

function simpleProjection(value: string | null) {
  if (value === '*') return true;
  if (!value || value.length > 1024) return false;
  const columns = value.split(',');
  return (
    columns.length <= 80 &&
    new Set(columns.map((k) => k.toLowerCase())).size === columns.length &&
    columns.every((k) => /^[A-Za-z_][A-Za-z0-9_]{0,79}$/.test(k))
  );
}

function projectedColumns(value: string | null, rows: unknown[]) {
  if (!value || !simpleProjection(value)) return false;
  if (value === '*') return true;
  const selected = new Set(value.split(','));
  return rows.every(
    (row) =>
      asRecord(row) &&
      [...selected].every((key) => Object.hasOwn(row, key)) &&
      Object.keys(row).every((key) => selected.has(key) || /^@odata\./i.test(key)),
  );
}

function unfilteredFirst(url: URL, convention?: PagePart['convention']) {
  if (!unambiguous(url)) return false;
  const stripped = new URL(url.href);
  for (const [key, value] of url.searchParams) {
    const pagination =
      convention === 'hal'
        ? key === 'size' || (key === 'page' && value === '0')
        : convention === 'odata'
          ? (offsetKey.test(key) && value === '0') ||
            (key === '$select' && simpleProjection(value)) ||
            (key === '$count' && value === 'true')
          : sizeKey.test(key) || (pageKey.test(key) && value === '1') || (offsetKey.test(key) && value === '0');
    if (pagination) stripped.searchParams.delete(key);
  }
  return !hasFilters(stripped);
}

/** Use the IDs the row matcher actually sees. Do not accept mixed or conflicting
 * identities across pages, array indexes, foreign keys, or case-based aliases. */
function uniqueIdentities(rows: RecordData[]) {
  const seen = new Set<string>();
  let kind: string | undefined;
  for (const row of rows) {
    const keys = Object.keys(row).filter((k) => /^(?:_?id|uuid|uid|guid|pk|__recordId)$/i.test(k));
    if (keys.length !== 1) return false;
    const key = keys[0],
      value = row[key];
    const name = key.toLowerCase();
    if (kind && kind !== name) return false;
    kind = name;
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return false;
    const id = String(value);
    if (!id.trim() || id.length > 256 || /^(?:true|false|null|undefined)$/.test(id) || seen.has(id))
      return false;
    seen.add(id);
  }
  return true;
}

export function pagePart(
  data: unknown,
  headers: Record<string, string>,
  url: string,
  samples: ReadSample[],
  limited = false,
): PagePart | undefined {
  const collections = samples.filter((s) => s.shape === 'collection');
  if (collections.length !== 1 || collections[0].source !== 'rest' || collections[0].auxiliary) return;
  const rows = collections[0],
    count = rows.records.length;
  if (count > ROW_LIMIT) return;
  let target: URL;
  try {
    target = localUrl(url);
  } catch {
    return;
  }
  if (!readAllowed(target) || target.hash) return;
  const layers: RecordData[] = [];
  let raw = data;
  for (const key of rows.hints ?? []) {
    if (!asRecord(raw) || !Object.hasOwn(raw, key)) return;
    layers.push(raw);
    raw = raw[key];
  }
  if (!Array.isArray(raw)) return;
  limited ||= !!rows.stale || discardedRows(rows) || raw.length !== count;
  const root = asRecord(data) ? data : {};
  const hal = rows.hints?.[0] === '_embedded' && asRecord(root._links) ? root._links : undefined;
  const page = hal && asRecord(root.page) ? root.page : {};
  const odata =
    rows.hints?.length === 1 &&
    rows.hints[0] === 'value' &&
    ('@odata.context' in root || '@odata.count' in root || '@odata.nextLink' in root);
  const convention = hal && page.number !== undefined ? 'hal' : odata ? 'odata' : undefined;
  const values = new Set<string>(),
    totals = new Set<number>(),
    pages = new Set<number>(),
    numbers = new Set<number>();
  let end = false,
    previous = false,
    invalid = !unambiguous(target),
    more = false;
  let size: number | undefined;

  if (hal) {
    const index = integer(page.number);
    size = integer(page.size);
    if (index !== undefined) numbers.add(index + 1);
    if (convention === 'hal' && index !== Number(target.searchParams.get('page') ?? 0)) invalid = true;
    if (
      page.size !== undefined &&
      (!size ||
        count > size ||
        (target.searchParams.has('size') && Number(target.searchParams.get('size')) !== size))
    )
      invalid = true;
    if (hal.self !== undefined && !sameCollection(hal.self, target, index, size)) invalid = true;
    if (!attachHalIdentities(rows, raw, target)) invalid = true;
  }
  if (odata && target.searchParams.has('$select') && !projectedColumns(target.searchParams.get('$select'), raw))
    limited = true;
  if ([...target.searchParams.keys()].some((k) => cursorKey.test(k))) limited = true;
  const readNext = (value: unknown) => {
    if (value == null || value === false || value === '') {
      end = true;
      return;
    }
    const candidate = pointer(value);
    const next = candidate && advance(candidate, url, { convention, received: count, size });
    if (next && count > 0) values.add(next);
    else invalid = true;
  };
  const note = (set: Set<number>, value: unknown) => {
    if (value === undefined) return;
    const n = integer(value);
    if (n !== undefined) set.add(n);
    else invalid = true;
  };
  const link = headers.link || '';
  if (link.length > 8192) invalid = true;
  else
    for (const item of link.split(/,\s*(?=<)/)) {
      if (!/\brel\s*=\s*(?:["'][^"',;]*\b)?next\b/i.test(item)) continue;
      const m = item.match(/^\s*<([^<>]+)>\s*;\s*rel\s*=\s*(?:"next"|'next'|next)(?=\s*(?:;|$))/i);
      if (!m || /;\s*(?:anchor|rel)\s*=/i.test(item.slice(m[0].length))) invalid = true;
      else readNext(m[1]);
    }
  previous ||= /\brel\s*=\s*(?:["'][^"',;]*\b)?prev(?:ious)?\b/i.test(link);
  for (const key of ['x-total-count', 'x-total', 'x-wp-total']) note(totals, headers[key]);
  for (const key of ['x-total-pages', 'x-page-count', 'x-wp-totalpages']) note(pages, headers[key]);
  note(numbers, headers['x-page']);
  if (headers['x-pagination'] !== undefined) {
    if (partialHeaders({ 'x-pagination': headers['x-pagination'] }, count)) limited = true;
    else end = true;
  }
  if (
    ((headers['content-range'] !== undefined || headers['range-unit'] !== undefined) &&
      !fullRange(headers, count)) ||
    ['x-filtered', 'x-truncated', 'x-partial'].some((k) => activePageFlag(headers[k]))
  )
    limited = true;
  if (headers['x-next-page']) more = true;
  for (const key of ['x-has-next', 'x-has-more']) {
    if (activePageFlag(headers[key])) more = true;
    else if (headers[key] !== undefined) end = true;
  }
  for (const layer of layers) {
    for (const info of pageMetadata(layer)) {
      if (uncertainNavigation(info)) limited = true;
      if (asRecord(info.cursors) && (info.cursors.after || info.cursors.before)) limited = true;
      const entries = Object.entries(info);
      if (entries.length > ROW_LIMIT) limited = true;
      for (const [key, v] of entries.slice(0, ROW_LIMIT)) {
        if (/^(?:next|next(?:[_-]?page)?[_-]?(?:url|link)|@odata\.nextLink|hydra:next)$/i.test(key)) {
          if (
            v != null &&
            ((key === '@odata.nextLink' && typeof v !== 'string') ||
              (info === hal && (!asRecord(v) || typeof v.href !== 'string')))
          )
            invalid = true;
          else readNext(v);
        }
        if (totalKey.test(key)) note(totals, v);
        if (
          /^records_?filtered$/i.test(key) &&
          !entries.some(([name, total]) => totalKey.test(name) && integer(total) === integer(v))
        )
          limited = true;
        if (/^(?:total_?pages|pages|last_?page|page_?count)$/i.test(key)) note(pages, v);
        if (/^(?:page|current_?page|page_?number)$/i.test(key) && !asRecord(v)) note(numbers, v);
        if (
          /^(?:offset|skip|startIndex)$/i.test(key) &&
          integer(v) !==
            Number(
              target.searchParams.get('offset') ??
                target.searchParams.get('skip') ??
                target.searchParams.get('$skip') ??
                0,
            )
        )
          limited = true;
        if (/^(?:is[_-]?)?(?:truncated|partial|incomplete|filtered)$/i.test(key) && activePageFlag(v))
          limited = true;
        if (
          /^(?:next(?:[_-]?page)?[_-]?(?:cursor|token)|continuation[_-]?token|next[_-]?page)$/i.test(key) &&
          v
        )
          limited = true;
        if (/^(?:prev|previous|has[_-]?prev(?:ious)?(?:[_-]?page)?)$/i.test(key) && activePageFlag(v))
          previous = true;
        if (/^(?:has[_-]?next(?:[_-]?page)?|has[_-]?more)$/i.test(key)) {
          if (activePageFlag(v)) more = true;
          else end = true;
        }
      }
    }
  }
  if (!totals.size && Object.hasOwn(root, 'count') && (values.size || pages.size || end))
    note(totals, root.count);
  if (
    (more && !values.size) ||
    values.size > 1 ||
    totals.size > 1 ||
    numbers.size > 1 ||
    pages.size > 1 ||
    (end && values.size) ||
    (values.size && headers['content-range'] !== undefined)
  )
    invalid = true;
  const [next] = values,
    [total] = totals,
    [pageCount] = pages,
    [number] = numbers;
  // Do not borrow an unrelated total from a wrapper. HAL explicitly declares
  // page indexes and both totals. OData may report the count on page one only.
  if (
    hal &&
    (next || root.page !== undefined || target.searchParams.has('page')) &&
    (page.number === undefined || page.totalElements === undefined || page.totalPages === undefined)
  )
    limited = true;
  if (odata && next && unfilteredFirst(target, convention) && root['@odata.count'] === undefined)
    limited = true;
  if (next && ((total !== undefined && total <= count) || (pageCount !== undefined && pageCount <= 1)))
    invalid = true;
  const empty = !count && total === 0 && number === 1 && pageCount === 0 && !next;
  if (
    !empty &&
    number !== undefined &&
    (number < 1 || (pageCount !== undefined && (number > pageCount || !!next !== number < pageCount)))
  )
    invalid = true;
  if (
    hal &&
    size &&
    number &&
    total !== undefined &&
    ((pageCount !== undefined && pageCount !== Math.ceil(total / size)) ||
      count !== Math.min(size, total - (number - 1) * size))
  )
    invalid = true;
  if (odata && total !== undefined) {
    const start = Number(
      target.searchParams.get('$skip') ??
        target.searchParams.get('offset') ??
        target.searchParams.get('skip') ??
        0,
    );
    if (start + count > total || !!next !== start + count < total) invalid = true;
  }

  // PostgREST select is a column projection only in the simple, explicit
  // form. A wildcard total, embedded relation, row predicate or stale read
  // cannot override the URL's default partial classification.
  const postgrest =
    raw === data &&
    target.searchParams.size === 1 &&
    projectedColumns(target.searchParams.get('select'), raw) &&
    (headers['range-unit']?.toLowerCase() === 'items' ||
      /^items /i.test(headers['content-range'] || '') ||
      (headers['range-unit'] === undefined &&
        /^\/rest\/v1\/[^/]+\/?$/.test(target.pathname) &&
        !/^rows /i.test(headers['content-range'] || ''))) &&
    fullRange(headers, count);
  const counted =
    total === count &&
    unfilteredFirst(target, convention) &&
    ((odata && integer(root['@odata.count']) === count) ||
      (!!hal && number === 1 && (pageCount === 1 || empty)));
  const complete =
    !invalid &&
    !limited &&
    !next &&
    !previous &&
    !more &&
    !partialHeaders(headers, count) &&
    (postgrest || counted) &&
    !layers.some((layer) => pagePartial(layer, count)) &&
    uniqueIdentities(rows.records);
  return {
    url,
    rows,
    next: invalid ? undefined : next,
    number,
    pages: pageCount,
    total,
    size,
    convention,
    previous,
    limited,
    end: !next && !more && !invalid,
    invalid,
    complete,
  };
}

export function mergePages(parts: PagePart[]): ReadSample {
  const head = parts[0];
  const records: RecordData[] = [];
  const seen = new Set<string>(),
    totals = new Set<number>(),
    pages = new Set<number>();
  const fallback = () => ({ ...head.rows, partial: true });
  let start: URL;
  try {
    start = localUrl(head.url);
  } catch {
    return fallback();
  }
  let limited = !!head.previous || !unfilteredFirst(start, head.convention);
  for (const [index, part] of parts.entries()) {
    const previous = parts[index - 1];
    if (
      index >= PAGE_LIMIT ||
      part.invalid ||
      seen.has(part.url) ||
      part.rows.key !== head.rows.key ||
      part.rows.source !== 'rest' ||
      part.rows.shape !== 'collection' ||
      part.rows.auxiliary ||
      part.rows.linked !== head.rows.linked ||
      part.convention !== head.convention ||
      part.size !== head.size ||
      (part.number !== undefined && part.number !== index + 1) ||
      records.length + part.rows.records.length > ROW_LIMIT
    )
      return fallback();
    if (
      previous &&
      (part.url !== previous.next ||
        previous.end ||
        advance(part.url, previous.url, {
          convention: previous.convention,
          received: previous.rows.records.length,
          size: previous.size,
        }) !== part.url)
    )
      return fallback();
    seen.add(part.url);
    if (part.total !== undefined) totals.add(part.total);
    if (part.pages !== undefined) pages.add(part.pages);
    if (part.limited || part.rows.stale || discardedRows(part.rows)) limited = true;
    records.push(...part.rows.records);
  }
  if (seen.size < 2 || totals.size > 1 || pages.size > 1 || !uniqueIdentities(records)) return fallback();
  if ([...totals].some((total) => total < records.length) || [...pages].some((total) => total < parts.length))
    return fallback();
  const last = parts.at(-1)!;
  const complete =
    last.end &&
    !last.next &&
    (totals.size > 0 || (pages.size > 0 && parts.every((p) => p.number !== undefined))) &&
    (!totals.size || totals.has(records.length)) &&
    (!pages.size || pages.has(parts.length));
  return {
    ...head.rows,
    records,
    pages: seen.size,
    partial: limited || !complete,
    stale: parts.some((p) => p.rows.stale),
  };
}
