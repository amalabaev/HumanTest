import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson, idsFromReply, looksRejected, MAX_BODY, parseBody } from '../../src/evidence/json';
import { graphOperation } from '../../src/runner/graphql';
const parse = (item: unknown, headers: Record<string, string> = {}) =>
  extractJson(item, { source: 'rest', key: 'feed', headers, linked: true });

test('a write response supplies identifiers or an explicit refusal, never the read oracle', () => {
  assert.deepEqual(idsFromReply({ data: { createRecipe: { id: 23, chef: { id: 94 } } } }), ['23']);
  assert.deepEqual(idsFromReply({ data: { items: [{ id: 'a' }, { id: 'b' }] } }), []);
  assert.deepEqual(idsFromReply({ data: [{ id: 'a' }] }), ['a']);
  assert.deepEqual(idsFromReply({ id: 42, uuid: 'other' }), []);
  assert.deepEqual(idsFromReply({ meta: { id: 8 }, request: { id: 77 } }), []);
  assert.deepEqual(idsFromReply({ user: { id: 'acme' }, error: 'Unprocessable' }), []);
  for (const v of [
    { success: false },
    { ok: false },
    { accepted: false },
    { status: 409 },
    { error: 'Conflict' },
    { errors: [{ message: 'Conflict' }] },
    { errors: { sku: 'must be unique' } },
    { status: 'failed' },
  ]) {
    assert.ok(looksRejected(v));
    assert.deepEqual(parse(v), []);
  }
  for (const v of [
    { status: 201 },
    { accepted: true },
    { status: 'created' },
    { errors: [] },
    { error: null },
    { error: {} },
    [],
  ])
    assert.equal(looksRejected(v), false);
});
test('bounded parsing and object boundaries, without request echoes or credentials', () => {
  assert.deepEqual(parseBody(Buffer.from('\n  [{"id":1}]')), [{ id: 1 }]);
  for (const value of ['{"broken"', Buffer.alloc(0), 'true', '<h1>saved</h1>', '[{}]' + ' '.repeat(MAX_BODY)])
    assert.equal(parseBody(value), null);
  for (const envelope of [
    'debug',
    'request',
    'requestVariables',
    'echoBody',
    'request_payload',
    'submittedData',
    'extensions',
  ])
    assert.equal(parse({ [envelope]: { id: 3, city: 'fake' } }).length, 0, envelope);
  const obj = parseBody(
    '{"id":1,"__proto__":{},"token":"abc","location":{"city":"Millau"},"privateKey":"z","contact":{"name":"Alex","password":"s"}}',
  );
  const [r] = parse([obj]);
  assert.equal(r.shape, 'collection');
  assert.equal(r.partial, false);
  assert.deepEqual(JSON.parse(JSON.stringify(r.records)), [
    { id: 1, location: { city: 'Millau' }, contact: { name: 'Alex' } },
  ]);
  assert.deepEqual(parse([])[0].records, []);
  assert.equal(parse([1, 2, 3]).length, 0);
  assert.equal(parse({ 1: { name: 'one' }, 2: { name: 'two' } })[0].records[1].id, '2');
});
test('GraphQL nested envelopes retain separate edges and page information', () => {
  const out = extractJson(
    {
      data: {
        shops: {
          edges: [{ node: { id: 's1', name: 'one' } }, { node: { id: 's2', name: 'two' } }],
          pageInfo: { hasNextPage: true },
        },
        cities: { nodes: [{ id: 'c1' }, { id: 'c2' }] },
      },
    },
    { key: 'query', source: 'graphql' },
  );
  const shops = out.find((x) => x.hints?.includes('shops'))!,
    cities = out.find((x) => x.hints?.includes('cities'))!;
  assert.equal(shops.source, 'graphql');
  assert.equal(shops.partial, true);
  assert.equal(cities.partial, false);
  assert.deepEqual(
    shops.records.map((r) => r.id),
    ['s1', 's2'],
  );
  assert.equal(shops.records.length, 2);
  assert.notEqual(shops.key, cities.key);
  assert.equal(parse({ id: 1, children: [{ id: 2 }, { id: 3 }] }).length, 1);
});
test('discarded rows, truncated bodies, ranges and page limits reduce certainty', () => {
  for (const data of [
    { items: [{ id: 1 }], total: 5 },
    { items: [{ id: 1 }], filtered: true },
    { items: [{ id: 1 }], meta: { pagination: { totalPages: 3 } } },
    { data: [{ id: 1 }], total: 0 },
    { items: [{ id: 1 }], has_next_page: true },
    { items: [{ id: 1 }], isFiltered: true },
    { items: [{ id: 1 }], next: '/rows?page=2' },
    { items: [{ id: 1 }], pageInfo: { hasNextPage: true } },
    { items: [{ id: 1 }], limit: 1 },
    { items: [null, { id: 2 }] },
    Array.from({ length: 1001 }, (_, i) => ({ id: i })),
    [{ id: 1 }, { accessToken: 'ignored' }],
  ]) {
    const collections = parse(data).filter((s) => s.shape === 'collection');
    assert.ok(collections.length);
    assert.ok(collections.every((s) => s.partial));
  }
  const cases: Record<string, string>[] = [
    { 'content-range': 'rows 0-0/10' },
    { link: '</items?after=1>; rel="next"' },
    { 'x-total-count': '30' },
    { 'x-total-pages': '2' },
    { 'x-wp-totalpages': '2' },
    { 'x-filtered': 'true' },
    { 'x-page': '2' },
    { 'x-next-page': '3' },
  ];
  for (const headers of cases) assert.ok(parse([{ id: 1 }], headers)[0].partial);
  assert.equal(parse([{ id: 1 }], { 'content-range': 'rows 0-0/1' })[0].partial, false);
});
test('GraphQL read discovery accepts one observed query and keeps mutation direction explicit', () => {
  const op = (query: string, extra: Record<string, unknown> = {}) =>
    graphOperation(JSON.stringify({ query, ...extra }));
  const q = op('query Inventory { list: inventory { id sku label } }');
  assert.equal(q.type, 'query');
  assert.deepEqual(q.roots, ['inventory']);
  assert.equal(q.partial, false);
  assert.equal(op('{ inventory(first: 20) { id } }').partial, true);
  assert.equal(op('{ posts { id author createdAt updatedAt } }').type, 'query');
  assert.equal(op('{ profile(accessToken:"example") { name } }').type, 'other');
  assert.equal(op('{ profile { id } }', { action: 'create' }).type, 'other');
  assert.equal(op('mutation Add($title:String!){ createBook(title:$title){id} }').type, 'mutation');
  assert.equal(op('query Q { inventory { id } }', { operationName: 'Different' }).type, 'other');
  for (const raw of [
    'subscription Changed { books { name } }',
    'query A {items{id}} mutation B {createItem{id}}',
    'query { safe: sendMail { id } }',
    'query { __schema { types { name } } }',
    'bad{}',
  ])
    assert.equal(op(raw).type, 'other', raw);
  assert.equal(op('{ items { id } }', { variables: { meta: { password: 'secret' } } }).type, 'other');
  assert.equal(graphOperation(JSON.stringify([{ query: '{items{id}}' }])).type, 'other');
});
