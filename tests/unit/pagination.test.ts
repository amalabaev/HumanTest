import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAddress, mergePages, pagePart, PAGE_LIMIT } from '../../src/evidence/pagination';
import { extractJson } from '../../src/evidence/json';

const start = 'http://127.0.0.1:3050/items?page=1&limit=2';
const next = '/items?page=2&limit=2';
const second = new URL(next, start).href;
function part(data: unknown, url: string, headers: Record<string, string> = {}) {
  const samples = extractJson(data, { source: 'rest', key: 'root', headers, partial: true });
  const page = pagePart(data, headers, url, samples);
  assert.ok(page);
  return page;
}

test('same collection, same scope, a single explicit page step', () => {
  assert.equal(nextAddress(next, start), second);
  assert.equal(nextAddress('?limit=2&page=2', start), new URL('?limit=2&page=2', start).href);
  assert.equal(
    nextAddress('http://127.0.0.1:3050/items?cursor=abc', 'http://127.0.0.1:3050/items'),
    'http://127.0.0.1:3050/items?cursor=abc',
  );
  const offset = 'http://127.0.0.1:3050/items?offset=0&limit=3';
  assert.ok(nextAddress('?offset=3&limit=3', offset));
  for (const address of [
    '?page=3&limit=2',
    '?page=2',
    '?page=2&limit=1',
    '?page=2&page=2&limit=2',
    '?page=2&limit=2&publish=true',
    '?page=2&limit=2&query=*',
    '?page=2&limit=2&token=xyz',
    'http://127.0.0.1:3051/items?page=2&limit=2',
    '//localhost:3050/items?page=2&limit=2',
    '/other?page=2&limit=2',
    '/items?page=2&limit=2#here',
    '/delete?page=2&limit=2',
    start,
  ])
    assert.equal(nextAddress(address, start), undefined, address);
});

test('only a coherent, complete set of declared pages permits an exact count', () => {
  const a = part({ results: [{ id: 1 }, { id: 2 }], page: 1, count: 3, pages: 2, next }, start);
  const b = part({ results: [{ id: 3 }], page: 2, count: 3, pages: 2, next: null }, second);
  const joined = mergePages([a, b]);
  assert.equal(joined.partial, false);
  assert.equal(joined.pages, 2);
  assert.deepEqual(
    joined.records.map((r) => r.id),
    [1, 2, 3],
  );
  assert.ok(mergePages([a]).partial);
  for (const changed of [
    { total: 4 },
    { limited: true },
    { pages: 3 },
    { invalid: true },
    { number: 3 },
    { end: false },
    { url: start },
    { rows: { ...b.rows, records: [{ id: 1 }] } },
    { rows: { ...b.rows, records: [{ name: 'sample' }] } },
  ]) {
    assert.ok(mergePages([a, { ...b, ...changed }]).partial, JSON.stringify(changed));
  }
  assert.ok(mergePages([{ ...a, url: start + '&search=smith' }, b]).partial);
  assert.ok(mergePages([{ ...a, next: undefined }, b]).partial);
});

test('link header and nested links work, an invalid or missing total keeps evidence partial', () => {
  const a = part([{ id: 1 }, { id: 2 }], start, { link: '<' + next + '>; rel="next"', 'x-total-count': '3' });
  const b = part([{ id: 3 }], second, { 'x-total-count': '3' });
  assert.equal(mergePages([a, b]).partial, false);
  assert.equal(
    mergePages([
      { ...a, total: undefined },
      { ...b, total: undefined },
    ]).partial,
    true,
  );
  const nested = part(
    { data: [{ id: 1 }, { id: 2 }], links: { next: { href: next } }, meta: { total: 3 } },
    start,
  );
  assert.equal(nested.next, second);
  assert.ok(part({ data: [{ id: 1 }], next: 'http://localhost:4040/items?page=2' }, start).invalid);
  assert.ok(part({ data: [{ id: 1 }], links: { next }, next: null }, start).invalid);
  assert.ok(part({ data: [{ id: 1 }], next: false, hasMore: true }, second).invalid);
});

test('stop at the hard reader budget and refuse paginated proof over ambiguous envelopes', () => {
  const parts = Array.from({ length: PAGE_LIMIT + 1 }, (_, i) => {
    const url = start.replace('page=1', 'page=' + (i + 1));
    return part(
      {
        results: [{ id: i }],
        page: i + 1,
        pages: PAGE_LIMIT + 1,
        next: i < PAGE_LIMIT ? next.replace('page=2', 'page=' + (i + 2)) : null,
      },
      url,
    );
  });
  const data = { rows: [{ id: 1 }], related: [{ id: 2 }], next };
  assert.equal(pagePart(data, {}, start, extractJson(data, { source: 'rest', key: 'x' })), undefined);
  assert.ok(mergePages(parts).partial);
  assert.ok(mergePages(parts).records.length <= PAGE_LIMIT);
  assert.equal(
    pagePart([{ id: 1 }], {}, start, extractJson([{ id: 1 }], { source: 'graphql', key: 'x' })),
    undefined,
  );
});
