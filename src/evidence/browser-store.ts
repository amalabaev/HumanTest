import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import type { ReadSample, RecordData } from './types';
import { pagePartial } from './json';
import { captureStorage, type StorageSnapshot } from './browser-store-scan';

const isObject = (value: unknown): value is RecordData =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const textDocuments =
  /(?:^|[.\/:_ -])(?:drafts?|brouillons?|documents?|notes?|tasks?|todos?|t[âa]ches?|messages?|entries|items?|contents?|texts?|textes?|m[ée]mo|body|description|title|titre)(?:$|[.\/:_ -])/i;
const dictionary = new Set([
  'entities',
  'records',
  'rows',
  'items',
  'documents',
  'entries',
  'contacts',
  'notes',
  'tasks',
  'todos',
  'clients',
  'customers',
  'people',
  'users',
  'products',
  'taches',
  'brouillons',
  'messages',
  'articles',
  'profiles',
  'posts',
  'projects',
  'cards',
  'tickets',
  'orders',
]);
const documentPart = new Set([
  'profile',
  'profil',
  'person',
  'customer',
  'contact',
  'address',
  'adresse',
  'billing',
  'shipping',
  'name',
  'fields',
  'attributes',
  'details',
  'info',
  'identity',
  'identite',
  'location',
  'coordonnees',
]);
const wrapperKey = new Set([
  'data',
  'state',
  'payload',
  'root',
  'store',
  'model',
  'entities',
  'byid',
  'content',
  'result',
]);
const metadata = new Set([
  'id',
  'ids',
  'version',
  'revision',
  'schema',
  'schemaversion',
  'createdat',
  'updatedat',
  'modifiedat',
  'lastmodified',
  'timestamp',
  'loading',
  'error',
  'isloading',
  'hasmore',
  'page',
  'pagesize',
  'total',
  'totalcount',
  'offset',
  'limit',
  'cursor',
  'nextcursor',
  'nextpage',
  'hasnextpage',
  'hydrated',
  'meta',
  'partial',
  'totalpages',
  'pagecount',
  'currentpage',
  'pageno',
  'pagenumber',
  'links',
  'count',
  'pages',
  'lastpage',
  'totalrecords',
  'totalitems',
  'totalelements',
  'odatacount',
  'hydratotalitems',
  'skip',
  'startindex',
  'perpage',
  'take',
  'hasnext',
  'hasprevious',
  'haspreviouspage',
  'filtered',
  'truncated',
  'incomplete',
  'isfiltered',
  'istruncated',
  'isincomplete',
  'ispartial',
  'metadata',
  'pagination',
  'pageinfo',
  'initialized',
  'isready',
  'appstatus',
  'ishydrated',
  'activetab',
  'selectedid',
]);
const navigation = new Set(['meta', 'metadata', 'pagination', 'pageinfo', 'links', 'page']);
const pageAliases = new Map([
  ['pageno', 'page'],
  ['pagenumber', 'page'],
  ['odatacount', 'total'],
  ['hydratotalitems', 'total'],
]);
const documentHint =
  /^(?:_?links|meta(?:data)?|pagination|page(?:[_-]?info)?|has[_-]?(?:more|(?:next|previous)(?:[_-]?page)?)|(?:is[_-]?)?(?:partial|filtered|truncated|incomplete))$/i;
const normalized = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();
const identifier = (key: string) =>
  /^(?:\d+|[a-f\d]{8}-[a-f\d-]{27,}|[a-f\d]{24,64}|[0-9A-HJKMNP-TV-Z]{26}|(?:id|row|record|item|doc)\d+|[a-z]{1,8}[-_:]\d+)$/i.test(
    key,
  );

/** A private, origin-scoped source handle, stable regardless of row values. */
function keyFor(origin: string, item: StorageSnapshot, path: (string | number)[]) {
  return (
    item.source +
    ':' +
    createHash('sha256')
      .update(JSON.stringify([origin, item.location, path]))
      .digest('hex')
      .slice(0, 24)
  );
}

function hasBusinessField(record: RecordData, depth = 0): boolean {
  return Object.entries(record).some(
    ([key, value]) =>
      !metadata.has(normalized(key)) &&
      value != null &&
      (typeof value !== 'object' || (depth > 0 && isObject(value) && hasBusinessField(value, depth - 1))),
  );
}

// Several structured sections of a profile can describe the same record.
// Never merge arbitrary sibling records just because an ID is absent.
function hasDocumentParts(record: RecordData): boolean {
  const parts = Object.keys(record).filter((k) => !metadata.has(normalized(k)));
  return parts.length > 0 && parts.every((k) => documentPart.has(normalized(k)) && isObject(record[k]));
}

function containsTable(value: RecordData, label: string): boolean {
  return (
    isRecordMap(value, label) ||
    Object.entries(value).some(([key, child]) => isObject(child) && containsTable(child, key))
  );
}

function asRow(
  value: unknown,
  label: string,
  id?: string | number | null,
  nested = false,
): RecordData | undefined {
  let row: RecordData;
  if (typeof value === 'string' && value.trim() && textDocuments.test(label)) {
    row = { __text: value };
  } else if (isObject(value)) {
    row = value;
    // The matcher follows object properties within a record. Separate nested
    // dictionaries first, or two different contacts could satisfy one intent.
    for (const [key, child] of Object.entries(value)) {
      if (!isObject(child) || !containsTable(child, key)) continue;
      if (row === value) row = { ...value };
      delete row[key];
    }
    if (!hasBusinessField(row, nested || row.id != null || hasDocumentParts(row) ? 4 : 0)) return undefined;
  } else {
    return undefined;
  }
  // Only keys supplied by the database or a genuine dictionary are identities.
  // Array positions are not stable and must never become row IDs.
  return id != null && row.id == null ? { ...row, __recordId: id } : row;
}

function isRecordMap(value: RecordData, label: string): boolean {
  const pairs = Object.entries(value);
  const byId = /(?:entities|by(?:id|uuid|key|slug))$/.test(normalized(label));
  const named = byId || label.split(/[.\/:_-]/).some((part) => dictionary.has(normalized(part)));
  if (!pairs.length) return named;
  // Keep the same collection key at zero, one, and many rows. Exclude
  // document sections and UI state, even under a plural storage name.
  return pairs.every(([key, entry]) => {
    if (!isObject(entry) || !hasBusinessField(entry, 4)) return false;
    const confirmsKey =
      (typeof entry.id === 'string' || typeof entry.id === 'number') && String(entry.id) === key;
    if (byId || identifier(key) || confirmsKey) return true;
    const field = normalized(key);
    return (
      named &&
      !documentPart.has(field) &&
      !wrapperKey.has(field) &&
      !dictionary.has(field) &&
      !metadata.has(field) &&
      !/^(?:current|active|selected|latest|draft|editor|form|view|detail|item|record|row|ui)$/.test(field)
    );
  });
}

function isPage(value: RecordData, size: number, document = false): boolean {
  if (!document && pagePartial(value, size)) return true;
  // A row's own "total" or "count" can be ordinary business data. Only use
  // explicit truncation flags and navigation objects on an individual row.
  // Check alias spellings separately, even late in a large state object.
  // Conflicting hints must not overwrite an indication of partial data.
  for (const [name, v] of Object.entries(value)) {
    if (document && !documentHint.test(name)) continue;
    const key = normalized(name);
    if (navigation.has(key) && isObject(v)) {
      if (isPage(v, size)) return true;
      continue;
    }
    if (!metadata.has(key) || (document && key === 'page')) continue;
    const flag = typeof v === 'string' && /^(?:true|yes)$/i.test(v) ? true : v;
    if (pagePartial({ [pageAliases.get(key) ?? key]: flag }, size)) return true;
  }
  return false;
}

/** Group e.g. contact:14 and contact:15 only if each document confirms its own
 * suffix as the row ID. Keys such as contact:v1 and contact:v2 stay separate. */
function groupById(snapshots: StorageSnapshot[]): StorageSnapshot[] {
  const groups = new Map<string, StorageSnapshot>();
  const independent: StorageSnapshot[] = [];
  for (const item of snapshots) {
    const value = item.entries[0]?.value;
    const name = item.location[0];
    if (
      item.mode === 'document' &&
      isObject(value) &&
      hasBusinessField(value, 4) &&
      (typeof value.id === 'string' || typeof value.id === 'number')
    ) {
      const id = String(value.id);
      const stem = name.slice(0, name.length - id.length);
      if (id && name.endsWith(id) && stem.length > 1 && /[:.#/_-]$/.test(stem)) {
        const groupKey = item.source + '/' + stem;
        const group = groups.get(groupKey) ?? {
          source: item.source,
          location: [stem, 'rows'],
          mode: 'table',
          partial: false,
          entries: [] as StorageSnapshot['entries'],
        };
        group.entries.push({ key: value.id, value });
        group.partial ||= item.partial;
        groups.set(groupKey, group);
        continue;
      }
    }
    independent.push(item);
  }
  for (const group of groups.values()) {
    if (
      independent.some((item) => item.source === group.source && item.location[0].startsWith(group.location[0]))
    ) {
      group.partial = true;
    }
  }
  return [...independent, ...groups.values()];
}

/**
 * A browser collection is evidence about one local store, not its server.
 * No guesses about server URLs or links to writes are made in this layer.
 */
function samplesFrom(origin: string, snapshots: StorageSnapshot[]): ReadSample[] {
  const out: ReadSample[] = [];
  const cap = 96;
  for (const item of groupById(snapshots)) {
    if (out.length >= cap) break;
    const rootLabel = item.location.at(-1) ?? '';
    const add = (
      path: (string | number)[],
      records: RecordData[],
      shape: ReadSample['shape'],
      partial = false,
    ) => {
      if (out.length >= cap) return;
      out.push({
        source: item.source,
        key: keyFor(origin, item, path),
        records,
        shape,
        partial: partial || item.partial || records.some((row) => isPage(row, records.length, true)),
        linked: false,
      });
    };

    const visit = (
      value: unknown,
      path: (string | number)[],
      label: string,
      parents: RecordData[] = [],
      insideRow = false,
    ): void => {
      if (out.length >= cap || path.length > 8) return;
      if (Array.isArray(value)) {
        if (normalized(label) === 'ids') return;
        const rows = value.map((v) => asRow(v, label, null, true)).filter((v): v is RecordData => !!v);
        if (rows.length || !value.length) {
          add(
            path,
            rows,
            'collection',
            rows.length !== value.length || parents.some((p) => isPage(p, rows.length)),
          );
        }
        return;
      }
      if (isObject(value) && isRecordMap(value, label)) {
        const pairs = Object.entries(value);
        const rows = pairs.map(([id, v]) => asRow(v, label, id, true)).filter((v): v is RecordData => !!v);
        add(
          path,
          rows,
          'collection',
          pairs.length !== rows.length || parents.some((p) => isPage(p, rows.length)),
        );
        return;
      }
      const own = insideRow ? undefined : asRow(value, label);
      // A single document may have nested fields; never conflate its children
      // with a separate table that establishes uniqueness of the document.
      if (own)
        add(
          path,
          [own],
          'detail',
          parents.some((p) => isPage(p, 1)),
        );
      if (!isObject(value)) return;
      for (const [name, child] of Object.entries(value)) {
        if (!Array.isArray(child) && !isObject(child)) continue;
        // Continue looking for deeply nested lists even when this object
        // already contributed fields to a detail. Never emit that detail twice.
        const included = !!own && Object.hasOwn(own, name) && !wrapperKey.has(normalized(name));
        visit(child, [...path, name], name, [...parents, value], insideRow || included);
      }
    };

    if (item.mode === 'document') {
      visit(item.entries[0]?.value, [], rootLabel);
      continue;
    }

    // IndexedDB may hold a collection directly or a key-value store whose
    // individual values contain application snapshots (e.g. localForage).
    const rows: RecordData[] = [];
    for (const { key, value } of item.entries) {
      const label = typeof key === 'string' ? key : rootLabel;
      // Some key-path stores wrap each application snapshot as { key, value }.
      // Require the primary key to agree and reject business rows with siblings.
      if (
        typeof key === 'string' &&
        isObject(value) &&
        value.key === key &&
        (isObject(value.value) || Array.isArray(value.value)) &&
        Object.keys(value).every((k) => k === 'key' || k === 'value' || metadata.has(normalized(k)))
      ) {
        visit(value.value, [key, 'value'], label, [value]);
        continue;
      }
      const isDocument =
        item.mode === 'key-value' &&
        typeof key === 'string' &&
        !identifier(key) &&
        (!isObject(value) || value.id == null) &&
        (/^(?:store|kv|keyval|keyvalue|keyvalstore|localforage|state)$/i.test(normalized(rootLabel)) ||
          /^(?:profile|current|app|root|draft|brouillon|state|document|snapshot)$/i.test(normalized(key)));
      const row = isDocument ? undefined : asRow(value, rootLabel, key, item.mode === 'table');
      if (row) rows.push(row);
      else if (key != null) visit(value, [key], label);
    }
    if (rows.length || !item.entries.length) add([], rows, 'collection', rows.length !== item.entries.length);
  }
  return out;
}

/**
 * Sample the main frame of an authorized, isolated browser context. The caller
 * controls the origin and verifies persistence after reload or in a clean page.
 * A missing, inaccessible, or timed-out store is not proof of missing data.
 */
export async function readBrowserStore(page: Page): Promise<ReadSample[]> {
  let alarm: ReturnType<typeof setTimeout> | undefined;
  try {
    const { origin, protocol } = new URL(page.url());
    if (!['http:', 'https:'].includes(protocol) || page.isClosed()) return [];
    const snapshots = await Promise.race([
      page.evaluate(captureStorage, { origin, textDocuments }),
      new Promise<null>((resolve) => {
        alarm = setTimeout(() => resolve(null), 1300);
      }),
    ]);
    if (!snapshots || page.isClosed() || new URL(page.url()).origin !== origin) return [];
    return samplesFrom(origin, snapshots);
  } catch {
    // Navigation, sandboxed storage denial and unavailable frames are expected.
    return [];
  } finally {
    if (alarm) clearTimeout(alarm);
  }
}
