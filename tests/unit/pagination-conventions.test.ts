import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson } from '../../src/evidence/json';
import { mergePages, nextAddress, pagePart } from '../../src/evidence/pagination';
import { bindRest } from '../../src/evidence/rest';
import { hasFilters, Scope } from '../../src/core/rules';
import { Observations } from '../../src/core/decision';
import { matchSample } from '../../src/evidence/match';
import { Reader } from '../../src/runner/read';
import type { Journal, ReadTarget } from '../../src/runner/journal';
import type { Page } from 'playwright';

const root = 'http://127.0.0.1:3050/api/contacts';
const token = 'uv4p788t';
const contact = (id: number) => ({
  id,
  name: 'Nora ' + token,
  email: token + '@example.invalid',
  city: 'Lyon',
});
const marker = {
  token,
  fields: [{ key: 'f1', kind: 'name' as const, value: contact(1).name, aliases: ['name'], distinctive: true }],
};

function inspect(data: unknown, url = root, headers: Record<string, string> = {}, limited = false) {
  const target = new URL(url);
  const samples = bindRest(
    extractJson(data, {
      source: 'rest',
      key: 'feed',
      headers,
      linked: true,
      partial: limited || hasFilters(target),
    }),
    target,
  );
  const part = pagePart(data, headers, url, samples, limited);
  assert.ok(part);
  return part;
}

test('a hidden second creation in paging or metadata can never certify the first visible row', () => {
  const next = root + '?offset=1';
  for (const envelope of [
    { paging: { cursors: { after: 'opaque' }, next } },
    { paging: { cursors: { after: 'opaque' } } },
    { metadata: { page: 1, pageCount: 2, totalCount: 2 } },
    { metadata: { pagination: { page_count: 2 } } },
    { metadata: { paging: { hasMore: true } } },
    { meta: { paging: { next } } },
  ]) {
    const page = inspect({ data: [contact(1)], ...envelope });
    assert.equal(page.rows.partial, true, JSON.stringify(envelope));
    assert.ok(!page.complete);
    assert.equal(matchSample(page.rows, marker).enumerable, false);
  }
  const a = inspect({ data: [contact(1)], paging: { cursors: { after: 'opaque' }, next } });
  assert.equal(a.next, next);
  const b = inspect({ data: [contact(2)], paging: { cursors: { after: 'opaque' } } }, next);
  const joined = mergePages([a, b]);
  assert.equal(matchSample(joined, marker).finding, 'multiple');
  assert.equal(joined.partial, true);
  assert.equal(
    inspect({ data: [contact(1)], metadata: { page: 1, pageCount: 1, totalCount: 1 } }).rows.partial,
    false,
  );
});

test('DataTables counts and nested paging hints prevent false positive confirmations', () => {
  const data = [contact(1)];
  for (const body of [
    { draw: 1, recordsTotal: 2, recordsFiltered: 2, data },
    { draw: 1, recordsTotal: 2, recordsFiltered: 1, data },
    { draw: 1, recordsFiltered: 1, data },
    { data, metadata: { recordsTotal: 2 } },
    { data, metadata: { nextPageToken: 'opaque' } },
    { data, paging: { has_more: true } },
    { data, paging: { hasNextPage: true } },
    { data, paging: { pagination: { totalCount: 2, hasMore: true } } },
    { data, links: [{ rel: 'next', href: root + '?offset=1' }] },
    { data, paging: [{ next: '?offset=1' }] },
    { data, total: 0 },
    { result: { records: data, metadata: { totalCount: 2 } } },
    { docs: data, totalDocs: 2 },
  ]) {
    const page = inspect(body);
    assert.equal(page.rows.partial, true, JSON.stringify(body));
    assert.ok(!page.complete);
    assert.equal(matchSample(page.rows, marker).enumerable, false);
  }
  assert.equal(inspect({ draw: 1, recordsTotal: 1, recordsFiltered: 1, data }).rows.partial, false);
  assert.equal(inspect({ data, links: [] }).rows.partial, false);
  assert.equal(
    inspect({ data, paging: { pagination: { totalCount: 1, hasMore: false } } }).rows.partial,
    false,
  );
  assert.equal(inspect({ docs: data, totalDocs: 1, totalPages: 1, page: 1, limit: 1 }).rows.partial, false);
  assert.equal(inspect({ docs: data, totalDocs: 2, totalPages: 1, page: 1, limit: 1 }).rows.partial, true);
});

test('X-Pagination JSON must affirm the complete count without another page or contradictory hints', () => {
  const headers = (value: unknown) => ({
    'x-pagination': typeof value === 'string' ? value : JSON.stringify(value),
  });
  const first = { totalCount: 1, pageSize: 1, currentPage: 1, totalPages: 1, hasNext: false };
  assert.equal(inspect([contact(1)], root, headers(first)).rows.partial, false);
  for (const value of [
    { ...first, totalCount: 2, totalPages: 2, hasNext: true },
    { ...first, totalCount: 2 },
    { ...first, hasNext: true },
    { ...first, totalPages: 2 },
    { ...first, currentPage: 2 },
    { ...first, filtered: true },
    { ...first, next: '?offset=1' },
    '{invalid',
    '[1,2]',
    ' '.repeat(5000),
    '{"totalCount":2,"totalCount":1}',
    '{"totalCount":1,"hasNext":true,"has\\u004eext":false}',
  ]) {
    const page = inspect([contact(1)], root, headers(value));
    assert.equal(page.rows.partial, true);
    assert.equal(page.next, undefined);
    assert.ok(!page.complete);
  }
});

test('only one consistent continuation may be followed, without a foreign link context', () => {
  const data = [contact(1)],
    next = '?offset=1';
  const link = '<' + next + '>; rel="next"';
  const headers: Record<string, string>[] = [
    { link: link + '; anchor="/other"' },
    { link: link + '; rel="last"' },
    { link: link + ', <?offset=2>; rel="next"' },
    { link, 'x-has-next': 'false' },
    { link, 'x-pagination': '{"totalCount":1,"totalPages":1,"hasNext":false}' },
    { link, 'x-total-count': '1' },
    { link, 'x-total-pages': '1' },
  ];
  for (const entry of headers) {
    const page = inspect({ data, next }, root, entry);
    assert.equal(page.next, undefined);
    assert.ok(page.invalid);
  }
  assert.equal(inspect({ data, next }, root, { link: link + ', <?offset=2>; rel="last"' }).next, root + next);
  assert.equal(inspect({ data, next, metadata: { next_url: '/other?offset=1' } }).next, undefined);
  assert.equal(nextAddress('?offset=3&limit=2', root + '?offset=0&limit=2'), undefined);
});

const service = 'http://127.0.0.1:3050/odata/Contacts';
const pascal = (id: number) => ({ Id: id, Name: contact(id).name, Email: contact(id).email, City: 'Lyon' });
const odata = (value: unknown[], total: number, next?: string) => ({
  '@odata.context': 'http://127.0.0.1:3050/odata/$metadata#Contacts',
  '@odata.count': total,
  value,
  ...(next ? { '@odata.nextLink': next } : {}),
});

test('OData follows an observed contiguous offset, including a path-relative nextLink and PascalCase IDs', () => {
  for (const next of ['?%24skip=2', 'Contacts?$skip=2', './Contacts?offset=2', service + '?$skip=2']) {
    const a = inspect(
      odata(
        [
          { Id: 1, Name: 'A' },
          { Id: 2, Name: 'B' },
        ],
        3,
        next,
      ),
      service,
    );
    assert.equal(a.next, new URL(next, service).href);
    assert.ok(a.rows.partial);
    const b = inspect(odata([pascal(3)], 3), a.next);
    const combined = mergePages([a, b]);
    assert.equal(combined.partial, false);
    assert.equal(combined.pages, 2);
    assert.deepEqual(
      combined.records.map((row) => row.Id),
      [1, 2, 3],
    );
    assert.equal(matchSample(combined, marker).finding, 'match');
    assert.equal(mergePages([a, { ...b, limited: true }]).partial, true);
    assert.ok(mergePages([a, inspect(odata([pascal(2)], 3), a.next)]).partial);
    assert.ok(mergePages([a, inspect(odata([pascal(3)], 4), a.next)]).partial);
  }
});

test('OData cannot skip rows, infer opaque continuations or change the collection scope', () => {
  for (const href of [
    '?$skip=1',
    '?$skip=3',
    '?$skip=02',
    '?$skip=-2',
    '?$skiptoken=2',
    '?$skip=2&offset=2',
    '?$skip=2&$skip=2',
    '?$skip=2&$filter=active',
    '?$skip=2&$top=1',
    '?$skip=2&size=2',
    '?$skip=2&operation=send',
    '?$skip=2#hidden',
    'http://127.0.0.1:4050/odata/Contacts?$skip=2',
    '/odata/Users?$skip=2',
    '//127.0.0.1:3050/odata/Contacts?$skip=2',
    '../odata/Contacts?$skip=2',
    '/odata/x/../Contacts?$skip=2',
    '/odata/%2e/Contacts?$skip=2',
  ]) {
    const page = inspect(odata([pascal(1), pascal(2)], 3, href), service);
    assert.ok(page.invalid, href);
    assert.equal(page.next, undefined, href);
    assert.ok(!page.complete);
  }
  const filtered = service + '?$filter=Active';
  const a = inspect(odata([pascal(1)], 2, '?$filter=Active&$skip=1'), filtered);
  assert.ok(a.next);
  assert.ok(mergePages([a, inspect(odata([pascal(2)], 2), a.next)]).partial);
  assert.equal(nextAddress('?$skip=1', filtered), undefined);
  assert.equal(nextAddress('?$filter=Inactive&$skip=1', filtered), undefined);
  assert.ok(inspect(odata([pascal(1)], 1), service + '?$select=Id,Name,Email,City').complete);
  assert.ok(!inspect({ ...odata([pascal(1)], 1), skip: 4 }, service + '?$select=Id,Name,Email,City').complete);
  for (const query of [
    '?$select=Id&$filter=Active',
    '?$top=1',
    '?$skip=1',
    '?$select=Id&$expand=owner',
    '?size=1',
    '?page=1',
  ]) {
    assert.ok(!inspect(odata([pascal(1)], 1), service + query).complete, query);
  }
});

function halRow(id: number, named = false, self = root + '/' + id) {
  const { name, email, city } = contact(id);
  return { ...(named ? { id } : {}), name, email, city, _links: { self: { href: self } } };
}
function hal(url: string, number: number, contacts: unknown[], totalElements: number, next?: string) {
  return {
    _embedded: { contacts },
    _links: { self: { href: url }, ...(next ? { next: { href: next } } : {}) },
    page: { number, size: 2, totalElements, totalPages: Math.ceil(totalElements / 2) },
  };
}

test('HAL only uses zero-based navigation when the collection gives the index, and keeps identity stable', () => {
  const signatures: string[] = [];
  for (const named of [true, false]) {
    for (const [first, next] of [
      [root, '?page=1'],
      [root, '?page=1&size=2'],
      [root + '?page=0&size=2', '?page=1&size=2'],
    ]) {
      const a = inspect(hal(first, 0, [halRow(1, named), halRow(2, named)], 3, next), first);
      const address = new URL(next, first).href;
      assert.equal(a.next, address);
      assert.equal(a.number, 1);
      const b = inspect(hal(address, 1, [halRow(3, named)], 3), address);
      assert.equal(b.number, 2);
      const joined = mergePages([a, b]);
      assert.equal(joined.partial, false);
      assert.equal(joined.pages, 2);
      assert.ok(!JSON.stringify(joined.records).includes(root));
      const result = matchSample(joined, {
        ...marker,
        trackSnapshot: (ids) => signatures.push(JSON.stringify(ids)),
      });
      assert.equal(result.finding, 'multiple');
      assert.equal(result.count, 3);
    }
  }
  assert.equal(signatures.length, 6);
  assert.equal(new Set(signatures.slice(0, 3)).size, 1);
  assert.equal(new Set(signatures.slice(3)).size, 1);
  const url = root + '?page=0&size=2';
  assert.ok(inspect(hal(url, 0, [halRow(1)], 1), url).complete);
  assert.ok(inspect(hal(url, 0, [], 0), url).complete);
  assert.equal(nextAddress('?page=1&size=2', root), undefined);
  assert.equal(nextAddress('?page=1&size=2', url), root + '?page=1&size=2');
});

test('HAL refuses misleading links, wrong indexes, changing sizes and foreign or repeated self identities', () => {
  const next = root + '?page=1&size=2';
  const first = hal(root, 0, [halRow(1), halRow(2)], 3, next);
  const a = inspect(first);
  for (const href of [
    '?page=2&size=2',
    '?page=1&size=1',
    '?offset=2',
    '?page=1&active=true',
    '/owners?page=1',
  ]) {
    assert.equal(inspect(hal(root, 0, first._embedded.contacts, 3, href)).next, undefined, href);
  }
  for (const self of [
    root + '/1',
    root + '/3?key=private',
    root + '/{id}',
    root + '/3/child',
    'http://127.0.0.1:4040/api/contacts/3',
    '/api/owners/3',
  ]) {
    const b = inspect(hal(next, 1, [halRow(3, false, self)], 3), next);
    assert.equal(mergePages([a, b]).partial, true, self);
  }
  const wrongIndex = inspect(hal(next, 0, [halRow(3)], 3), next);
  assert.ok(wrongIndex.invalid);
  assert.ok(mergePages([a, wrongIndex]).partial);
  const mixed = inspect(hal(next, 1, [halRow(3, true)], 3), next);
  assert.ok(mergePages([a, mixed]).partial);
  assert.ok(inspect({ ...first, page: { ...first.page, totalPages: 1 } }).invalid);
  assert.ok(inspect({ ...first, _links: { ...first._links, self: { href: '/other' } } }).invalid);
  assert.ok(inspect({ ...first, _links: { ...first._links, self: { href: '?active=true' } } }).invalid);
  assert.ok(!inspect({ ...first, _links: { ...first._links, self: { href: '?page=0&size=2' } } }).invalid);
  assert.ok(inspect({ ...first, _links: { ...first._links, next: { url: next } } }).invalid);
  assert.ok(inspect(hal(root, 0, [halRow(1, true, root + '/9')], 1)).invalid);
  assert.ok(inspect(hal(root, 0, [halRow(1, true), halRow(2)], 2)).invalid);
});

test('a generic count cannot stand in for missing HAL or OData pagination evidence', () => {
  const next = root + '?page=1&size=2';
  const first = hal(root, 0, [halRow(1), halRow(2)], 3, next);
  const second = hal(next, 1, [halRow(3)], 3);
  const { number, size, totalElements, totalPages } = first.page;
  for (const page of [
    { number, size, totalPages },
    { number, size, totalElements },
  ]) {
    const incomplete = { ...first, page };
    assert.ok(mergePages([inspect(incomplete), inspect(second, next)]).partial);
  }
  const url = service + '?$skip=1';
  const a = odata([pascal(1)], 2, url),
    b = odata([pascal(2)], 2);
  const { '@odata.count': count, ...withoutCount } = a;
  assert.ok(mergePages([inspect({ ...withoutCount, total: count }, service), inspect(b, url)]).partial);
  assert.equal(
    mergePages([inspect(a, service), inspect({ '@odata.context': b['@odata.context'], value: b.value }, url)])
      .partial,
    false,
  );
});

test('PostgREST can establish a full simple projection only with an exact, consistent Content-Range', () => {
  const base = 'http://127.0.0.1:3050/rest/v1/contacts';
  const target = base + '?select=id,name,email,city';
  const range = { 'range-unit': 'items', 'content-range': '0-0/1' };
  for (const url of [target, base + '?select=id%2Cname%2Cemail%2Ccity', base + '?select=*']) {
    assert.ok(inspect([contact(1)], url, range).complete, url);
    assert.ok(inspect([contact(1)], url, { 'content-range': '0-0/1' }).complete, url);
    assert.ok(inspect([contact(1), contact(2)], url, { 'content-range': 'items 0-1/2' }).complete);
    assert.ok(inspect([], url, { ...range, 'content-range': '*/0' }).complete);
  }
  for (const content of [
    '0-0/*',
    '*/1',
    '0-0/2',
    '1-1/2',
    '0-1/2',
    '0-0/0',
    'bytes 0-0/1',
    'irrelevant 0-0/1',
    '1-1/2, 0-0/1',
    '0-0/1x',
    '0-0/1/1',
    '',
  ]) {
    const page = inspect([contact(1)], target, { ...range, 'content-range': content });
    assert.ok(!page.complete, content);
    assert.ok(page.rows.partial);
  }
  for (const query of [
    '?select=id,name&active=eq.true',
    '?select=*&offset=1',
    '?select=*&select=*',
    '?select=name:fullName,id',
    '?select=*,owner!inner(name)',
    '?select=id,name,id',
    '?fields=id,name',
  ]) {
    assert.ok(!inspect([contact(1)], base + query, range).complete, query);
  }
  const conflicts: Record<string, string>[] = [
    { 'range-unit': 'bytes' },
    { 'x-filtered': 'true' },
    { 'x-total-count': '2' },
    { 'x-next-page': '2' },
    { 'x-pagination': '{"totalCount":2}' },
    { link: '<?offset=1>; rel="next"' },
    { 'preference-applied': 'count=estimated' },
    { 'preference-applied': 'count=planned' },
    { link: '<?offset=1>; rel="alternate next"' },
    { 'x-filtered': 'yes' },
  ];
  for (const extra of conflicts) assert.ok(!inspect([contact(1)], target, { ...range, ...extra }).complete);
  assert.ok(!inspect([contact(1)], target, range, true).complete);
  assert.ok(!inspect([{ id: 1, name: contact(1).name }], target, range).complete);
  assert.ok(!inspect([contact(1), null], target, range).complete);
  assert.ok(!inspect([contact(1), contact(1)], target, { ...range, 'content-range': '0-1/2' }).complete);
  assert.ok(!inspect([{ ...contact(1), huge: 'x'.repeat(2501) }], target, range).complete);
  assert.ok(!inspect([{ __recordId: 'spoofed', name: contact(1).name }], base + '?select=*', range).complete);
});

interface Reply {
  body: unknown;
  headers?: Record<string, string>;
  status?: number;
}

/** Exercise the actual independent reader and verdict logic, with no server,
 * browser, network, or guessed follow-up URL. Record every attempted fetch. */
async function replay(start: string, replies: Record<string, Reply>, change?: () => void) {
  const attempts: string[] = [];
  const request = {
    async fetch(url: string, options: { method: string }) {
      attempts.push(options.method + ' ' + url);
      const reply = replies[url];
      if (!reply) throw Error('Unexpected address');
      return {
        ok: () => true,
        status: () => reply.status ?? 200,
        headers: () => reply.headers ?? {},
        url: () => url,
        body: async () => Buffer.from(JSON.stringify(reply.body)),
        dispose: async () => {},
      };
    },
  };
  const page = { context: () => ({ request }) } as unknown as Page;
  const reader = new Reader(page, { readAttempts: 0 } as Journal, new Scope(start));
  const target: ReadTarget = {
    url: start,
    key: 'read',
    origin: 'observed-list',
    channel: 'rest',
    priority: 1,
    linked: true,
    partial: hasFilters(new URL(start)),
  };
  const observations = new Observations(marker.fields, marker.token, new Map());
  observations.push(await reader.independent(target, 1000), [], 0);
  change?.();
  const latest = observations.push(await reader.independent(target, 1000), [], 700);
  const expected = Object.keys(replies).map((url) => 'GET ' + url);
  assert.deepEqual(attempts, [...expected, ...expected]);
  return observations.decide(
    latest,
    {
      submissions: 1,
      writes: 1,
      accepted: 1,
      rejected: 0,
      failed: 0,
      readAttempts: attempts.length,
      blocked: 0,
    },
    { overflow: false, blockedWrite: false, incomplete: false, failedRead: false, active: false },
  );
}

test('the reader follows exactly the announced OData and HAL pages and detects volatile HAL identities', async () => {
  const next = service + '?%24skip=1';
  const odataResult = await replay(service, {
    [service]: { body: odata([{ Id: 1, Name: 'Existing' }], 2, '?%24skip=1') },
    [next]: { body: odata([pascal(2)], 2) },
  });
  assert.equal(odataResult.outcome, 'confirmed');
  assert.equal(odataResult.evidence.pages, 2);
  const second = root + '?page=1&size=2';
  const seed = (id: number) => ({ ...halRow(id), name: 'Existing', email: 'older@example.invalid' });
  const responses = {
    [root]: { body: hal(root, 0, [seed(1), seed(2)], 3, second) },
    [second]: { body: hal(second, 1, [halRow(3)], 3) },
  };
  const stable = await replay(root, responses);
  assert.equal(stable.outcome, 'confirmed');
  assert.equal(stable.evidence.stableReads, 2);
  const volatile = await replay(root, responses, () => {
    responses[second].body = hal(second, 1, [halRow(4)], 3);
  });
  assert.equal(volatile.outcome, 'inconclusive');
  assert.equal(volatile.evidence.stableReads, 1);
});

test('the reader cannot certify a truncated page, rejected link, stale range or filtered projection', async () => {
  const data = [contact(1)],
    next = root + '?offset=1';
  const duplicate = await replay(root, {
    [root]: { body: { data, paging: { cursors: { after: 'opaque' }, next } } },
    [next]: { body: { data: [contact(2)], paging: { cursors: { after: 'opaque' } } } },
  });
  assert.equal(duplicate.outcome, 'duplicate');
  for (const body of [
    { data, paging: { next: '/api/other?offset=1' } },
    { data, metadata: { page: 1, pageCount: 2, totalCount: 2 } },
    { data, recordsTotal: 2, recordsFiltered: 1, draw: 1 },
    { data, links: [{ rel: 'next', href: next }] },
    { data, paging: { pagination: { totalCount: 2, hasMore: true } } },
  ])
    assert.equal((await replay(root, { [root]: { body } })).outcome, 'observed');
  const paginated = { 'x-pagination': JSON.stringify({ totalCount: 2, totalPages: 2, hasNext: true }) };
  assert.equal((await replay(root, { [root]: { body: data, headers: paginated } })).outcome, 'observed');
  const url = root + '?select=id,name,email,city',
    filtered = url + '&active=eq.true';
  const headers = { 'range-unit': 'items', 'content-range': '0-0/1' };
  assert.equal((await replay(url, { [url]: { body: data, headers } })).outcome, 'confirmed');
  assert.equal((await replay(filtered, { [filtered]: { body: data, headers } })).outcome, 'observed');
  assert.equal((await replay(url, { [url]: { body: data, headers, status: 206 } })).outcome, 'observed');
  assert.equal(
    (await replay(url, { [url]: { body: data, headers: { ...headers, age: '12' } } })).outcome,
    'inconclusive',
  );
});
