import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bare,
  collectionOf,
  hasFilters,
  HumanTestError,
  localUrl,
  optionsFor,
  readAllowed,
  stem,
  Scope,
  validTarget,
  writeAllowed,
} from '../../src/core/rules';
import type { RunOptions } from '../../src/core/types';
import { carriesInput } from '../../src/runner/guard';
const app = 'http://127.0.0.1:4020';
const page = app + '/items/new';
const url = (path: string) => new URL(path, app);

test('static GET aliases and creation actions use identical case-preserving resource names', () => {
  for (const end of [
    'save',
    'insert/',
    'submit',
    'create',
    'store',
    'list.json',
    'index.json/',
    'all',
    'add',
    'new',
  ]) {
    assert.equal(stem(url('/api/tickets/' + end)), app + '/api/tickets');
  }
  for (const path of [
    '/api/Tickets/list.json',
    '/api/tickets/other',
    '/api/tickets/submit/preview',
    '/api/tickets/resubmit',
    '/api/tickets/47',
  ]) {
    assert.notEqual(stem(url(path)), app + '/api/tickets');
  }
});

test('loopback target validation uses explicit HTTP origins and exact host syntax', () => {
  for (const value of [page, 'https://localhost:8443/app', 'http://[::1]/', 'http://LOCALHOST:80']) {
    assert.ok(localUrl(value));
  }
  for (const value of [
    'http://0.0.0.0',
    'http://127.1',
    'http://0177.0.0.1',
    'http://127.0.0.2',
    'http://2130706433',
    'http://localhost.test',
    'http://localhost.',
    'http://localhost:4000@localhost',
    'http://localhost:4000\\demo',
    'file:///demo',
    'data:text/plain,ok',
    'ftp://localhost/a',
    'http://[::ffff:127.0.0.1]/',
    'http:/localhost',
    'http:///localhost',
    'http://localhost /',
    '//localhost',
  ])
    assert.throws(() => localUrl(value), HumanTestError, value);
  const s = new Scope(page, 'http://localhost:3111/');
  assert.equal(s.resolve('/items', page)?.href, app + '/items');
  assert.equal(s.resolve('http://localhost:3111/items')?.pathname, '/items');
  assert.equal(s.resolve('http://localhost:3112/items'), null);
  assert.equal(s.resolve('/items'), null);
  assert.equal(s.resolve('https://127.0.0.1:4020'), null);
  assert.throws(() => new Scope(page, app + '/api'), /api-origin/);
});

test('sensitive actions are refused in routes, query strings and app fragments', () => {
  for (const path of [
    '/delete',
    '/api/removeItem',
    '/%64elete',
    '/%2564elete',
    '/deconnexion',
    '/d%C3%A9connexion',
    '/checkout',
    '/auth',
    '/signIn',
    '/api/logout',
    '/items#?token=private',
    '/items#/reset',
    '/items?access_token=private',
    '/items?password=private',
    '/items?cmd=deleteRecord',
    '/items?method=purge',
    '/items?_method=DELETE',
  ]) {
    assert.throws(() => validTarget(app + path), /sensitive-url/, path);
  }
  assert.equal(bare(url('/items?locale=fr#view')), app + '/items?locale=fr');
  assert.equal(hasFilters(url('/items?status=active')), true);
  assert.equal(hasFilters(url('/items?sort=name&locale=fr')), false);
  for (const path of ['/api/contacts', '/api/shipments', '/my-posts', '/api/v1/recipes.json']) {
    assert.ok(readAllowed(url(path)));
    assert.ok(writeAllowed(url(path)));
  }
  for (const path of [
    '/api/analytics',
    '/api/health',
    '/metrics',
    '/api/debug',
    '/api/secret',
    '/graphql-playground',
  ])
    assert.equal(readAllowed(url(path)), false);
  for (const path of ['/items/42/edit', '/items/replace', '/users/update'])
    assert.equal(writeAllowed(url(path)), false);
});

test('only infer verbatim creation collections and use POST input markers', () => {
  assert.equal(collectionOf(url('/api/items'), 'POST'), app + '/api/items');
  for (const path of [
    '/',
    '/api/create',
    '/api/123',
    '/graphql',
    '/api/items?foo=1',
    '/api/save',
    '/api/upload',
  ])
    assert.equal(collectionOf(url(path), 'POST'), null);
  assert.equal(collectionOf(url('/api/items'), 'PUT'), null);
  const field = {
    key: 'f1',
    kind: 'phone' as const,
    value: '0100000000',
    aliases: ['phone'],
    distinctive: true,
  };
  assert.ok(carriesInput('{"name":"Item ABC123"}', 'abc123', [field]));
  assert.ok(carriesInput('phone=0100000000', 'abc123', [field]));
  assert.equal(carriesInput('phone=0100000000', 'abc123', [{ ...field, distinctive: false }]), false);
  assert.equal(carriesInput('phone=01000000', 'abc123', [field]), false);
});

test('run options contain a click reference and bounded test settings', () => {
  assert.deepEqual(optionsFor(page, { gestures: undefined }).gestures, [
    'click',
    'type',
    'enter-button',
    'enter-field',
  ]);
  assert.equal(optionsFor(page, { target: 'http://localhost:9999/' } as RunOptions).target, page);
  for (const wrong of [
    { repetitions: 0 },
    { repetitions: 7 },
    { observationMs: NaN },
    { settleMs: 100 },
    { actionMs: 61_000 },
    { gestures: [] },
    { gestures: ['type'] },
    { gestures: ['click', 'click'] },
    { gestures: ['click', 'foo'] },
    { settleMs: 550, observationMs: 600 },
  ])
    assert.throws(() => optionsFor(page, wrong as Partial<RunOptions>), HumanTestError);
});
