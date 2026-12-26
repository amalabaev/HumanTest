import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creationLinks } from '../../src/evidence/created-links';

const root = 'http://127.0.0.1:4532';
const submit = new URL(root + '/api/notes/create');
const list = '/api/notes';
const detail = '/api/notes/123';
test('creation links need an explicit relation, direct resource scope and one detail ID', () => {
  for (const [body, headers] of [
    [{ links: { collection: list, self: detail } }, {}],
    [{ _links: { collection: { href: list }, self: { href: detail } } }, {}],
    [
      {
        links: [
          { rel: 'collection', href: list },
          { rel: 'self', href: detail },
        ],
      },
      {},
    ],
    [{}, { link: '<' + root + list + '>; rel="collection", <' + detail + '>; rel=self' }],
  ] as const) {
    const found = creationLinks(submit, headers, body, ['123']);
    assert.deepEqual(found, { collection: root + list, detail: root + detail });
  }
  assert.equal(creationLinks(submit, {}, { links: { self: detail } }, []).detail, undefined);
  assert.equal(creationLinks(submit, {}, { links: { self: detail } }, ['22']).detail, undefined);
  assert.equal(creationLinks(submit, {}, { links: { self: detail } }, ['123', '22']).detail, undefined);
});
test('arbitrary URLs, commands, origin changes, query overrides and unrelated resources cannot become reads', () => {
  for (const href of [
    '//127.0.0.1:4532/api/notes',
    'https://example.invalid/api/notes',
    'http://127.0.0.1:4230/api/notes',
    '/api/admins',
    '/api/notes?visible=true',
    '/api/notes/delete',
    '/api/public/../notes',
    '/api/not%65s',
    '/api/posts',
    '/api/notes/{id}',
    '/api/notes#list',
    'file:///api/notes',
  ]) {
    assert.equal(
      creationLinks(submit, { link: '<' + href + '>; rel="collection"' }, {}, []).collection,
      undefined,
      href,
    );
    assert.equal(
      creationLinks(submit, {}, { links: { collection: { href } } }, []).collection,
      undefined,
      href,
    );
  }
  for (const obj of [
    { href: list, templated: true },
    { href: list, method: 'POST' },
    { href: list, anchor: 'https://example.invalid' },
  ]) {
    assert.equal(creationLinks(submit, {}, { links: { collection: obj } }, []).collection, undefined);
  }
  assert.equal(creationLinks(submit, {}, { collection: list, url: list }, []).collection, undefined);
  assert.equal(
    creationLinks(submit, { link: '</api/notes/all>; rel=collection' }, { links: { collection: list } }, [])
      .collection,
    undefined,
  );
  assert.equal(creationLinks(submit, { link: '</api/notes>; rel=next' }, {}, []).collection, undefined);
  assert.equal(
    creationLinks(submit, { link: '</api/notes>; rel=collection; anchor="x"' }, {}, []).collection,
    undefined,
  );
});

test('a JSON:API self link must describe the attributed primary entity', () => {
  const data = { id: '123', type: 'notes', links: { self: detail } };
  assert.equal(creationLinks(submit, {}, { data }, ['123']).detail, root + detail);
  for (const body of [
    { data: { ...data, id: '77' } },
    { data: { ...data, type: 'people' } },
    { data: [data] },
    { included: [data] },
    { data: { ...data, links: { self: '/api/notes/122' } } },
    { id: '123', data },
    { data, links: { self: '/api/notes/22' } },
    { data: { id: '123', type: 'notes', relationships: { notes: data } } },
  ])
    assert.equal(creationLinks(submit, {}, body, ['123']).detail, undefined);
});
