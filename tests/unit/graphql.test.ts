import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Observations } from '../../src/core/decision';
import { graphReplyIds, graphSamples, relatedGraph } from '../../src/evidence/graphql';
import { matchSample } from '../../src/evidence/match';
import type { ExpectedField } from '../../src/form/types';
import { graphOperation, type Operation } from '../../src/runner/graphql';

function op(query: string, variables?: Record<string, unknown>): Operation {
  return graphOperation(Buffer.from(JSON.stringify({ query, variables })));
}
const write = op('mutation Create($input: ItemInput!) { saved: createItem(input: $input) { id } }');
const read = op('query List { items { id title city } }');
const token = 'aff8be58';
const first = { id: 1, title: 'Notes ' + token, city: 'Brest' };
const second = { ...first, id: 2 };
const fields: ExpectedField[] = [
  { key: 'f1', kind: 'title', aliases: ['title'], value: first.title, distinctive: true },
  { key: 'f2', kind: 'city', aliases: ['city'], value: first.city, distinctive: false },
];
const samples = (query: Operation, data: unknown, writes = [write]) =>
  graphSamples({ data }, { key: 'observed' }, query, writes);

test('only selections reached by the operation contribute roots, paths and restrictions', () => {
  const doc = [
    'query Read($show: Boolean! = true) { ...Root @include(if: $show) favorites { id } }',
    'fragment Root on Query { ... on Query { space: workspace { key: id ...Entries } } }',
    'fragment Entries on Workspace { list: items { ...Keys ...Values } }',
    'fragment Keys on Item { key: id }',
    'fragment Values on Item { label: title town: city }',
    'fragment NeverUsed on Query { items(active: true) { id } }',
  ].join('\n');
  const query = op(doc);
  assert.equal(query.type, 'query');
  assert.deepEqual(query.roots, ['workspace', 'favorites']);
  assert.equal(query.partial, false);
  assert.ok(relatedGraph(query, [write]));
  const data = {
    space: { key: 99, list: [{ key: 1, label: first.title, town: first.city }] },
    favorites: [second],
  };
  const result = samples(query, data);
  assert.equal(result.length, 1);
  assert.deepEqual(result[0].hints, ['data', 'workspace', 'items']);
  assert.deepEqual({ ...result[0].records[0] }, first);
  const omitted = op(doc, { show: false });
  assert.deepEqual(omitted.roots, ['favorites']);
  assert.equal(relatedGraph(omitted, [write]), false);
  assert.deepEqual(samples(omitted, data), []);
});

test('a query cannot hide a mutation, secret or ambiguous selection behind a spread or alias', () => {
  const mutation = op('mutation Save { ...Root } fragment Root on Mutation { items: createItem { id } }');
  assert.equal(mutation.type, 'mutation');
  assert.deepEqual(mutation.roots, ['createItem']);
  assert.ok(relatedGraph(read, [mutation]));
  assert.equal(relatedGraph(mutation, [write]), false);
  assert.equal(relatedGraph(read, [read]), false);
  assert.deepEqual(samples(mutation, { items: [first] }, []), []);
  for (const query of [
    'query A { items { id } } mutation B { createItem { id } }',
    'subscription Changes { items { id } }',
    'query { ...Root } fragment Root on Query { list: addItem { id } }',
    'query { items { ... on Item { info: sendMail @skip(if: true) } } }',
    'query { items(filter: { nested: { accessToken: "private" } }) { id } }',
    'query { items { id } } type Item { id: ID }',
    'query { items { id } ...Missing }',
    'query { ...A } fragment A on Query { ...B } fragment B on Query { ...A }',
    'query { ...A } fragment A on Query { items { id } } fragment A on Query { favorites { id } }',
    'query { one: items { id } one: favorites { id } }',
    'query { items { key: id key: city } }',
  ])
    assert.equal(op(query).type, 'other', query);
});

test('all query arguments limit their branch, including application-specific restrictions', () => {
  for (const arg of ['active: true', 'active: false', 'first: 20', 'mode: PUBLIC', 'unrecognized: $arg']) {
    const query = op('query Read($arg: String) { items(' + arg + ') { id title } }', { arg: 'private-value' });
    assert.equal(query.type, 'query');
    assert.equal(query.partial, true, arg);
    assert.equal(samples(query, { items: [first] })[0].partial, true, arg);
    assert.ok(!JSON.stringify(query).includes('private-value'));
  }
  const scoped = op('{ workspace(id: 12) { id items { id title } } }');
  assert.ok(samples(scoped, { workspace: { id: 12, items: [first] } })[0].partial);
  const mixed = op('{ workspace { items { id title } favorites(active: true) { id title } } }');
  assert.ok(mixed.partial);
  assert.equal(samples(mixed, { workspace: { items: [first], favorites: [second] } })[0].partial, false);
  const unknown = op('query Read($include: Boolean) { items @include(if: $include) { id } }');
  assert.ok(samples(unknown, { items: [first] })[0].partial);
});

test('schema names govern correlation even when aliases reverse the JSON keys', () => {
  const query = op('query Favorites { items: favorites { id title city } favorites: items { id title city } }');
  const [only] = samples(query, { items: [second], favorites: [first] });
  assert.deepEqual(
    only.records.map((r) => r.id),
    [1],
  );
  assert.deepEqual(only.hints, ['data', 'items']);
  assert.deepEqual(samples(query, { items: [second] }), []);
  for (const document of [
    'query Items { items: favorites { id title city } }',
    '{ favoriteItems { id title city } }',
    '{ favorites { items { id title city } } }',
    '{ workspace { favorites { items { id title city } } } }',
    '{ a: workspace(id: 1) { items { id } } b: workspace(id: 2) { items { id } } }',
  ])
    assert.equal(relatedGraph(op(document), [write]), false, document);
  const wrong = op('mutation CreateItem { createItem: createFavorite { id } }');
  assert.equal(relatedGraph(read, [wrong]), false);
  assert.equal(relatedGraph(read, [wrong, write]), false);
  assert.equal(relatedGraph(read, []), false);
  assert.deepEqual(samples(read, { items: [first] }, [wrong]), []);
  assert.ok(relatedGraph(op('{ allCities { id } }'), [op('mutation { insert_city_one { id } }')]));
  assert.ok(relatedGraph(op('{ getLineItems { id } }'), [op('mutation { line_item_create { id } }')]));
});

test('initial and linked snapshots share keys without mixing parallel views or appending sibling fields', () => {
  const query = op('{ all: items { id title } visible: items(active: true) { id title } cities { id city } }');
  const data = { all: [first], visible: [second], cities: [{ id: 1, city: 'Paris' }] };
  const before = samples(query, data, []);
  assert.equal(before.length, 3);
  assert.ok(before.every((item) => !item.linked));
  const after = samples(query, data);
  assert.equal(after.length, 2);
  assert.notEqual(after[0].key, after[1].key);
  assert.deepEqual(
    after.map((s) => s.partial),
    [false, true],
  );
  for (const sample of after) {
    assert.equal(sample.linked, true);
    assert.equal(sample.source, 'graphql');
    assert.equal(sample.records[0].city, undefined);
    const prior = before.find((s) => s.key === sample.key);
    assert.ok(prior);
    assert.equal(matchSample(sample, { token, fields, before: prior, responseIds: ['1'] }).basis, 'none');
  }
});

test('Relay aliases preserve projected node fields, counts, page flags and transport limits', () => {
  const query = op(
    '{ feed: listItemsConnection { links: edges { row: node { key: id title } } ' +
      'paging: pageInfo { more: hasNextPage } size: totalCount favorites { id title } } }',
  );
  const data = {
    feed: {
      links: [{ row: { key: 1, title: first.title } }],
      paging: { more: false },
      size: 1,
      favorites: [second],
    },
  };
  const [initial] = samples(query, data);
  assert.equal(initial.partial, false);
  assert.deepEqual(
    initial.records.map((r) => r.id),
    [1],
  );
  data.feed.paging.more = true;
  assert.ok(samples(query, data)[0].partial);
  data.feed.paging.more = false;
  data.feed.size = 2;
  assert.ok(samples(query, data)[0].partial);
  data.feed.size = 1;
  for (const extra of [{ partial: true }, { headers: { 'x-total-count': '2' } }]) {
    assert.ok(graphSamples({ data }, { key: 'list', ...extra }, query, [write])[0].partial);
  }
  assert.ok(graphSamples({ data, hasNext: true }, { key: 'list' }, query, [write])[0].partial);
  assert.deepEqual(
    graphSamples({ data, errors: [{ message: 'failed' }] }, { key: 'list' }, query, [write]),
    [],
  );
  const nested = op('{ items { list: nodes(first: 1) { id title } } }');
  assert.ok(samples(nested, { items: { list: [first] } })[0].partial);
});

test('a matching ID must never turn a sibling, an extra response key or a nested entity into evidence', () => {
  const query = op('{ items { id owner { id title city } } cities { id city } }');
  const [only] = samples(query, {
    items: [{ id: 1, owner: first, title: first.title }],
    cities: [{ id: 1, city: 'Paris' }],
  });
  assert.deepEqual({ ...only.records[0] }, { id: 1 });
  assert.equal(matchSample(only, { token, fields, responseIds: ['1'] }).basis, 'none');
  const detail = op('{ item(id: 1) { id title city favorites { id title city } } }');
  const [one] = samples(detail, { item: { ...first, favorites: [second] } });
  assert.equal(one.shape, 'detail');
  assert.deepEqual({ ...one.records[0] }, first);
  assert.equal(matchSample(one, { token, fields }).enumerable, false);
});

test('only the selected mutation resource supplies a reply ID, even under aliases and fragments', () => {
  const saved = { data: { saved: { id: 1, owner: { id: 2 } } } };
  assert.deepEqual(graphReplyIds(saved, write), ['1']);
  const nested = op(
    'mutation { m: createItem { ...Return } } fragment Return on Payload { newRow: item { key: id } }',
  );
  assert.deepEqual(graphReplyIds({ data: { m: { newRow: { key: 'abc' } } } }, nested), ['abc']);
  assert.deepEqual(graphReplyIds(saved, read), []);
  assert.deepEqual(graphReplyIds({ ...saved, errors: [{ message: 'rejected' }] }, write), []);
  assert.deepEqual(graphReplyIds({ data: { saved: [first] } }, write), []);
  for (const fields of ['id: ownerId', 'owner { id }', 'item: owner { id }', 'name']) {
    assert.deepEqual(graphReplyIds(saved, op('mutation { saved: createItem { ' + fields + ' } }')), [], fields);
  }
  const ambiguous = op('mutation { saved: createItem { id } other: createCity { id } }');
  assert.deepEqual(graphReplyIds(saved, ambiguous), []);
});

test('bounded expansion, invalid rows and long responses fail closed or lose completeness', () => {
  const fragments = Array.from(
    { length: 11 },
    (_, i) => 'fragment F' + i + ' on Query { ...F' + (i + 1) + ' ...F' + (i + 1) + ' }',
  );
  assert.equal(
    op('query { ...F0 } ' + fragments.join(' ') + ' fragment F11 on Query { items { id } }').type,
    'other',
  );
  const many = op(
    'query { ' + Array.from({ length: 17 }, (_, i) => 'i' + i + ': items { id }').join(' ') + ' }',
  );
  assert.equal(relatedGraph(many, [write]), false);
  assert.ok(samples(read, { items: [first, null] })[0].partial);
  assert.ok(samples(read, { items: Array.from({ length: 1001 }, (_, i) => ({ ...first, id: i })) })[0].partial);
  for (const data of [null, [], { items: null }, { items: [1, 2, 3] }, { favorites: [first] }]) {
    assert.deepEqual(samples(read, data), []);
  }
});

test('synthetic GraphQL reads produce scoped verdicts after two stable observations', () => {
  const cases: [string, unknown, string][] = [
    ['{ items { id title city } }', { items: [first] }, 'confirmed'],
    ['{ items(active: true) { id title city } }', { items: [first] }, 'observed'],
    ['{ items(first: 1) { id title city } }', { items: [first] }, 'observed'],
    ['{ items { id title city } }', { items: [first, second] }, 'duplicate'],
    [
      '{ workspace { id items { id title city } } }',
      { workspace: { id: 123, items: [first, second] } },
      'duplicate',
    ],
    [
      'query Read { ...List } fragment List on Query { items { id title city } }',
      { items: [first, second] },
      'duplicate',
    ],
    ['{ items { id title city } favorites { id title city } }', { items: [], favorites: [first] }, 'unseen'],
    [
      '{ items { id title city } cities { id city } }',
      { items: [], cities: [{ id: 1, city: 'Paris' }] },
      'unseen',
    ],
  ];
  for (const [doc, data, expected] of cases) {
    const query = op(doc);
    const observer = new Observations(fields, token, new Map());
    const observe = (now: number) =>
      observer.push(
        samples(query, data).map((sample) => ({ origin: 'query', sample })),
        ['1'],
        now,
      );
    observe(0);
    const result = observer.decide(
      observe(700),
      { submissions: 1, writes: 1, accepted: 1, rejected: 0, failed: 0, readAttempts: 2, blocked: 0 },
      { overflow: false, blockedWrite: false, incomplete: false, failedRead: false, active: false },
    );
    assert.equal(result.outcome, expected, doc);
  }
});
