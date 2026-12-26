import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { chromium, type Browser, type Page } from 'playwright';
import { readBrowserStore } from '../../src/evidence/browser-store';
import { captureStorage } from '../../src/evidence/browser-store-scan';
import { matchSample } from '../../src/evidence/match';
import type { MatchOptions } from '../../src/evidence/types';

let browser: Browser;
const origin = 'http://127.0.0.1:41011';
before(async () => {
  browser = await chromium.launch({ headless: true });
});
after(async () => {
  await browser.close();
});

async function isolated(fn: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    await context.route('**/*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Test</title>',
      }),
    );
    const page = await context.newPage();
    await page.goto(origin);
    await fn(page);
  } finally {
    await context.close();
  }
}

test('separate web stores, reload, stable before/after and origin scope', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('customers', '[]');
      sessionStorage.setItem('customers', JSON.stringify([{ name: 'Session' }]));
      localStorage.setItem('lastTab', 'tab3');
      localStorage.setItem('theme', 'night');
    });
    const before = await readBrowserStore(page);
    const key = before.find((x) => x.source === 'local-storage')?.key;
    assert.equal(before.length, 2);
    assert.ok(key && !key.includes('customers') && !key.includes('127.0.0.1'));
    assert.ok(before.every((x) => x.shape === 'collection' && !x.linked && !x.partial));
    assert.notEqual(key, before.find((x) => x.source === 'session-storage')?.key);

    await page.evaluate(() => {
      localStorage.setItem(
        'customers',
        JSON.stringify([
          { id: 7, name: 'Luc' },
          { id: 8, name: 'Ada' },
        ]),
      );
    });
    const raw = await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
    const current = await readBrowserStore(page);
    assert.deepEqual(current.find((x) => x.key === key)?.records, [
      { id: 7, name: 'Luc' },
      { id: 8, name: 'Ada' },
    ]);
    assert.deepEqual(current.find((x) => x.source === 'session-storage')?.records, [{ name: 'Session' }]);
    assert.deepEqual(
      await page.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]),
      raw,
    );
    await page.reload();
    assert.deepEqual(await readBrowserStore(page), current);

    const other = await page.context().newPage();
    await other.goto(origin + '/second');
    const second = await readBrowserStore(other);
    assert.equal(second.length, 1);
    assert.equal(second[0].key, key);
    await other.goto('http://127.0.0.1:41012/');
    await other.evaluate(() => localStorage.setItem('customers', '[]'));
    assert.notEqual((await readBrowserStore(other))[0].key, key);
  }));

test('recognizes nested JSON, Redux entities, text documents and versioned local state', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem(
        'persist:root',
        JSON.stringify({
          _persist: JSON.stringify({ version: 2, rehydrated: true }),
          contacts: JSON.stringify({
            ids: ['abc', 'def'],
            entities: { abc: { prenom: 'Ada' }, def: { prenom: 'Bob' } },
          }),
        }),
      );
      localStorage.setItem(
        'zustand',
        JSON.stringify({
          state: { projects: [{ name: 'Summer', address: { city: 'Nancy' } }], notes: ['first', 'second'] },
          version: 3,
        }),
      );
      localStorage.setItem(
        'dashboard',
        JSON.stringify({ owner: 'Alicia', workspace: { board: { cards: [{ name: 'Trello' }] } } }),
      );
      localStorage.setItem('draft', 'Budget de printemps');
      localStorage.setItem('document', JSON.stringify({ name: 'A', address: { city: 'Metz' } }));
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 7);
    assert.equal(samples.filter((x) => x.shape === 'detail').length, 3);
    assert.ok(samples.every((x) => !x.partial && x.source === 'local-storage' && !x.linked));
    assert.equal(new Set(samples.map((x) => x.key)).size, 7);
    assert.equal(samples.find((x) => x.records[0]?.name === 'Trello')?.shape, 'collection');
    assert.deepEqual(samples.find((x) => x.records[0]?.prenom)?.records, [
      { prenom: 'Ada', __recordId: 'abc' },
      { prenom: 'Bob', __recordId: 'def' },
    ]);
    assert.deepEqual(samples.find((x) => x.records[0]?.name === 'Summer')?.records, [
      { name: 'Summer', address: { city: 'Nancy' } },
    ]);
    assert.deepEqual(samples.find((x) => x.records[0]?.__text === 'first')?.records, [
      { __text: 'first' },
      { __text: 'second' },
    ]);
    assert.ok(samples.some((x) => x.records[0]?.__text === 'Budget de printemps'));
  }));

test('filters credential material, pending queues, API caches and unsafe JSON properties', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      for (const key of [
        'auth-token',
        'firebaseLocalStorageDb',
        'queryClient',
        'analytics',
        'apolloCache',
        'pending',
        'sb-server-auth-token',
        'privateKey',
        'AUTH_SESSION',
        'theme',
        'offlineQueue',
        'cache-v1',
        'telemetry',
        'lastSubmission',
        'http-response',
        'echo',
        'optimisticContacts',
        'lastSearch',
        'sentry',
      ]) {
        localStorage.setItem(key, JSON.stringify([{ name: 'SENSITIVE' }]));
      }
      localStorage.setItem(
        'records',
        JSON.stringify([
          {
            id: 42,
            name: 'Row',
            access_token: 'SENSITIVE',
            clientSecret: 'SENSITIVE',
            apiKey: 'SENSITIVE',
            credentials: { name: 'SENSITIVE' },
            mot_de_passe: 'SENSITIVE',
            header: 'Bearer SENSITIVE',
            passcode: 'SENSITIVE',
            twoFactorCode: 'SENSITIVE',
            sid: 'SENSITIVE',
            recoveryCodes: ['SENSITIVE'],
            memo: 'has glpat-SENSITIVE01234567890',
            note: 'sk_live_SENSITIVE01234567890',
            given: 'sk-SENSITIVE01234567890',
            uri: 'https://example.invalid/a?token=SENSITIVE',
            profile: { phone: '087654321', refreshToken: 'SENSITIVE', secret: 'SENSITIVE' },
          },
        ]),
      );
      localStorage.setItem(
        'persisted',
        JSON.stringify({ buster: 1, clientState: { customers: [{ name: 'SENSITIVE' }] } }),
      );
      localStorage.setItem('graphql', JSON.stringify({ ROOT_QUERY: {}, 'Contact:1': { name: 'SENSITIVE' } }));
      localStorage.setItem(
        'state',
        JSON.stringify({
          list: {
            queries: { 'getAllContacts()': { data: [{ name: 'SENSITIVE' }] } },
            mutations: {},
            provided: { markers: [{ name: 'SENSITIVE' }] },
          },
        }),
      );
      sessionStorage.setItem(
        'unsafe',
        '{"__proto__":{"pwn":"SENSITIVE"},"name":"Fine","constructor":{"x":"SENSITIVE"},"prototype":"SENSITIVE"}',
      );
      sessionStorage.setItem(
        'query-state',
        JSON.stringify({ queryKey: 'key', queryHash: 'h', state: { data: [{ name: 'SENSITIVE' }] } }),
      );
    });
    const samples = await readBrowserStore(page);
    assert.ok(!JSON.stringify(samples).includes('SENSITIVE'));
    assert.equal(samples.length, 2);
    assert.deepEqual(samples.find((x) => x.source === 'local-storage')?.records, [
      { id: 42, name: 'Row', profile: { phone: '087654321' } },
    ]);
    assert.deepEqual(samples.find((x) => x.source === 'session-storage')?.records, [{ name: 'Fine' }]);
  }));

test('bounded collections, paginated states and malformed payloads are not asserted complete', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem(
        'tasks',
        JSON.stringify(Array.from({ length: 500 }, (_, id) => ({ id, text: 'Task ' + id }))),
      );
      localStorage.setItem('page', JSON.stringify({ total: 9, records: [{ text: 'Page' }] }));
      localStorage.setItem('chunk', JSON.stringify({ meta: { pageCount: 3 }, rows: [{ text: 'First page' }] }));
      localStorage.setItem('oversize', 'X'.repeat(600 * 1024));
      localStorage.setItem('notes', '[{"text":"broken"');
      localStorage.setItem('small', JSON.stringify([{ name: 'Intact' }]));
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 4);
    const tasks = samples.find((x) => x.records[0]?.text === 'Task 0');
    assert.ok(tasks && tasks.partial && tasks.records.length > 0 && tasks.records.length < 500);
    assert.equal(tasks.records.at(-1)?.text, 'Task 499');
    assert.equal(new Set(tasks.records.map((x) => x.id)).size, tasks.records.length);
    assert.equal(samples.find((x) => x.records[0]?.text === 'Page')?.partial, true);
    assert.equal(samples.find((x) => x.records[0]?.text === 'First page')?.partial, true);
    assert.equal(samples.find((x) => x.records[0]?.name === 'Intact')?.partial, false);
  }));

test('local pagination signals never allow a claim of uniqueness, including redacted cursors', async () =>
  isolated(async (page) => {
    const clipped = [
      { filtered: true },
      { truncated: true },
      { is_partial: 1 },
      { incomplete: 'true' },
      { isFiltered: '1' },
      { next: '?page=2' },
      { next_page: 2 },
      { next_page_url: '/items?token=SENSITIVE' },
      { nextPageToken: 'SENSITIVE' },
      { continuationToken: 'SENSITIVE' },
      { links: { next: '/items?cursor=SENSITIVE' } },
      { _links: { prev: '/previous' } },
      { meta: { pagination: { total: 2 } } },
      { meta: { total: 2 } },
      { meta: { page_info: { has_next_page: true } } },
      { pagination: { pageNo: 2 } },
      { metadata: { pagination: { hasMore: true } } },
      { page: 2 },
      { pageCount: 3 },
      { pageNo: 2, page: 1 },
      { pagination: { page_number: 2 } },
      { '@odata.count': 2 },
      { 'hydra:next': 'SENSITIVE' },
      { limit: 1 },
      { page_size: '1' },
      { perPage: 1 },
      { total: 0 },
      { offset: 1 },
      { hasMore: true },
      { hasPrevious: true },
      { count: 2 },
      { total_records: 5 },
      { take: 1 },
      { has_next: 1 },
      { startIndex: 2 },
      { ...Object.fromEntries(Array.from({ length: 125 }, (_, i) => ['padding' + i, {}])), filtered: true },
    ];
    const complete = [
      {},
      { filtered: false },
      { truncated: 0 },
      { hasMore: 'false' },
      { next: null },
      { pageNo: 1 },
      { limit: 10, total: 1 },
      { meta: { pagination: { total: 1 } } },
      { hasNextPage: false, nextPageToken: null },
    ];
    const inputs = [...clipped, ...complete];
    await page.evaluate((inputs) => {
      inputs.forEach((metadata, id) => {
        const items = [{ id, title: 'Title q39t5dr8' }];
        localStorage.setItem('batch-' + id, JSON.stringify({ items, ...metadata }));
      });
    }, inputs);
    const raw = await page.evaluate(captureStorage, { origin, textDocuments: /^notes$/ });
    assert.ok(!JSON.stringify(raw).includes('SENSITIVE'));
    const samples = await readBrowserStore(page);
    for (const id of inputs.keys()) {
      const sample = samples.find((s) => s.shape === 'collection' && s.records[0]?.id === id);
      assert.ok(sample, 'Missing collection ' + id);
      assert.equal(sample.partial, id < clipped.length, 'Wrong completeness in fixture ' + id);
      const match = matchSample(sample, {
        token: 'q39t5dr8',
        fields: [{ key: 'f1', kind: 'title', aliases: ['title'], value: 'Title q39t5dr8', distinctive: true }],
      });
      assert.equal(match.finding, 'match');
      assert.equal(match.enumerable, id >= clipped.length, 'Wrong uniqueness in fixture ' + id);
    }
    assert.equal(samples.length, inputs.length, 'Do not emit pagination metadata as a separate document');
  }));

test('incomplete storage documents remain partial through maps, ID-keyed groups and wrappers', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      sessionStorage.setItem(
        'app',
        JSON.stringify({
          state: { people: { meta: { pagination: { limit: 1 } }, entities: { a: { name: 'A' } } } },
          version: 1,
        }),
      );
      localStorage.setItem('people:7', JSON.stringify({ id: 7, name: 'B', truncated: true }));
      localStorage.setItem('profile', JSON.stringify({ name: 'C', partial: true }));
      localStorage.setItem('orders', JSON.stringify([{ id: 1, name: 'D', total: 100, count: 12 }]));
      const request = indexedDB.open('AppState');
      return new Promise<void>((resolve, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore('states', { keyPath: 'key' });
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('states', 'readwrite');
          tx.objectStore('states').put({
            key: 'orders',
            value: [{ name: 'E' }],
            meta: { pagination: { total: 2 } },
          });
          tx.objectStore('states').put({ key: 'customers', value: [{ name: 'F' }], isTruncated: true });
          tx.objectStore('states').put({ key: 'notes', value: [{ name: 'G' }], meta: { total: 1 } });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      });
    });
    const samples = await readBrowserStore(page);
    for (const name of 'ABCDEFG') {
      const sample = samples.find((s) => s.records[0]?.name === name);
      assert.ok(sample, 'Missing document ' + name);
      assert.equal(sample.partial, !['D', 'G'].includes(name), 'Wrong completeness for ' + name);
      assert.equal(sample.shape, name === 'C' ? 'detail' : 'collection');
    }
    assert.equal(samples.length, 7);
  }));

test('reads native IndexedDB records and localForage values without changing the DB or locking upgrades', async () =>
  isolated(async (page) => {
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('Business', 3);
        req.onupgradeneeded = () => {
          req.result.createObjectStore('customers', { keyPath: 'id' });
          req.result.createObjectStore('documents');
          req.result.createObjectStore('kv');
          req.result.createObjectStore('states', { keyPath: 'key' });
          req.result.createObjectStore('empty');
          req.result.createObjectStore('auth');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
      tx.objectStore('customers').put({ id: 1, name: 'Sasha', password: 'SENSITIVE' });
      tx.objectStore('customers').put({ id: 2, name: 'Ming' });
      tx.objectStore('documents').put({ title: 'Test' }, 12);
      tx.objectStore('kv').put(
        JSON.stringify({ state: { contacts: [{ name: 'Lin' }] }, version: 5 }),
        'persisted',
      );
      tx.objectStore('states').put({
        key: 'workspace',
        value: JSON.stringify({ version: 1, state: { notes: [{ name: 'Kim' }] } }),
      });
      tx.objectStore('kv').put({ name: 'SENSITIVE' }, 'apiKey');
      tx.objectStore('auth').put({ name: 'SENSITIVE' }, 1);
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    const before = await page.evaluate(() => indexedDB.databases());
    const first = await readBrowserStore(page);
    assert.ok(!JSON.stringify(first).includes('SENSITIVE'));
    assert.equal(first.length, 5);
    assert.ok(first.every((x) => x.source === 'indexed-db' && !x.linked && x.shape === 'collection'));
    assert.deepEqual(first.find((x) => x.records[0]?.name === 'Sasha')?.records, [
      { id: 1, name: 'Sasha' },
      { id: 2, name: 'Ming' },
    ]);
    assert.deepEqual(first.find((x) => x.records[0]?.title === 'Test')?.records, [
      { title: 'Test', __recordId: 12 },
    ]);
    assert.deepEqual(first.find((x) => x.records[0]?.name === 'Lin')?.records, [{ name: 'Lin' }]);
    assert.deepEqual(first.find((x) => x.records[0]?.name === 'Kim')?.records, [{ name: 'Kim' }]);
    assert.ok(first.some((x) => x.records.length === 0));
    await page.reload();
    assert.deepEqual(await readBrowserStore(page), first);
    assert.deepEqual(await page.evaluate(() => indexedDB.databases()), before);
    const blocked = await page.evaluate(
      () =>
        new Promise<boolean>((resolve, reject) => {
          const drop = indexedDB.deleteDatabase('Business');
          drop.onblocked = () => resolve(true);
          drop.onsuccess = () => resolve(false);
          drop.onerror = () => reject(drop.error);
        }),
    );
    assert.equal(blocked, false);
  }));

test('an IndexedDB name stale at open time never creates a new persistent database', async () =>
  isolated(async (page) => {
    await page.evaluate(async () => {
      const real = await indexedDB.databases();
      if (real.length > 0) throw Error('Fresh profile required');
      Object.defineProperty(indexedDB, 'databases', {
        async value() {
          return [{ name: 'Removed', version: 2 }];
        },
        configurable: true,
      });
    });
    assert.deepEqual(await readBrowserStore(page), []);
    await page.reload();
    assert.deepEqual(await page.evaluate(() => indexedDB.databases()), []);
  }));

test('storage access denied does not hide other channels, blank and closed pages are safe', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Denied', 'SecurityError');
        },
      });
      Object.defineProperty(window, 'indexedDB', {
        get() {
          throw new DOMException('Denied', 'SecurityError');
        },
      });
      sessionStorage.setItem('notes', JSON.stringify([{ title: 'Session only' }]));
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 1);
    assert.equal(samples[0].source, 'session-storage');
    await page.goto('about:blank');
    assert.deepEqual(await readBrowserStore(page), []);
    await page.close();
    assert.deepEqual(await readBrowserStore(page), []);
  }));

test('namespaced documents stay distinct from real ID-keyed collections', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem(
        'crm:contact:14',
        JSON.stringify({ id: 14, profile: { name: 'Ada', email: 'ada@example.test' } }),
      );
      localStorage.setItem(
        'crm:contact:15',
        JSON.stringify({ id: 15, profile: { name: 'Bob', email: 'bob@example.test' } }),
      );
      localStorage.setItem('crm:profile:v1', JSON.stringify({ id: 1, name: 'Previous version' }));
      localStorage.setItem('crm:profile:v2', JSON.stringify({ id: 1, name: 'Current version' }));
      localStorage.setItem('app:notes:v2', JSON.stringify(['First', 'Second']));
      localStorage.setItem(
        'crm:external',
        JSON.stringify({ pageInfo: { hasNextPage: true }, data: { people: [{ fields: { name: 'Eve' } }] } }),
      );
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 5);
    const contacts = samples.find((s) => s.records[0]?.profile);
    assert.ok(
      contacts && contacts.records.length === 2 && !contacts.partial && contacts.shape === 'collection',
    );
    assert.deepEqual(contacts.records.map((r) => r.id).sort(), [14, 15]);
    assert.deepEqual(samples.find((s) => s.records[0]?.__text)?.records, [
      { __text: 'First' },
      { __text: 'Second' },
    ]);
    assert.equal(samples.filter((s) => s.shape === 'detail').length, 2);
    assert.equal(samples.find((s) => s.records[0]?.fields)?.partial, true);
    await page.evaluate(() => localStorage.setItem('crm:contact:17', JSON.stringify({ id: 17, name: 'Chen' })));
    assert.equal((await readBrowserStore(page)).find((s) => s.key === contacts.key)?.records.length, 3);
  }));

test('incomplete document groups cannot establish uniqueness or leak arbitrary text', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('contacts:1', JSON.stringify({ id: 1, name: 'Ada' }));
      localStorage.setItem('contacts:2', JSON.stringify({ id: 2, name: 'B'.repeat(550 * 1024) }));
      localStorage.setItem('state', 'SENSITIVE');
      localStorage.setItem('drafts', 'Plan de quartier');
      localStorage.setItem('changes', JSON.stringify({ id: 3, name: 'Ben' }));
    });
    const raw = await page.evaluate(captureStorage, { origin, textDocuments: /^drafts$/ });
    assert.ok(!JSON.stringify(raw).includes('SENSITIVE'));
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 3);
    const group = samples.find((s) => s.records[0]?.name === 'Ada');
    assert.ok(group && group.partial && group.shape === 'collection' && group.records.length === 1);
    assert.equal(samples.find((s) => s.records[0]?.name === 'Ben')?.partial, false);
    assert.equal(samples.find((s) => s.records[0]?.__text)?.records[0].__text, 'Plan de quartier');
  }));

test('losing storage access during enumeration preserves only partial evidence', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('contacts:1', JSON.stringify({ id: 1, name: 'Jules' }));
      localStorage.setItem('contacts:2', JSON.stringify({ id: 2, name: 'Jeanne' }));
      sessionStorage.setItem('notes', JSON.stringify(['OK']));
      const getKey = Storage.prototype.key;
      Object.defineProperty(Storage.prototype, 'key', {
        value(this: Storage, index: number) {
          if (this === localStorage && index > 0) throw new DOMException('Denied', 'SecurityError');
          return getKey.call(this, index);
        },
      });
    });
    const samples = await readBrowserStore(page);
    const group = samples.find((s) => s.source === 'local-storage');
    assert.ok(group && group.partial && group.records.length === 1);
    assert.equal(samples.find((s) => s.source === 'session-storage')?.partial, false);
  }));

test('stable collections also cover explicit slug maps and object identifiers', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('persist', JSON.stringify({ state: { projectsBySlug: {} }, version: 2 }));
      localStorage.setItem('crm:customers:v2', JSON.stringify({}));
    });
    const before = await readBrowserStore(page);
    assert.equal(before.length, 2);
    assert.ok(before.every((s) => s.shape === 'collection' && !s.partial && !s.records.length));
    await page.evaluate(() => {
      localStorage.setItem(
        'persist',
        JSON.stringify({ state: { projectsBySlug: { 'old-street': { title: 'Rue ancienne' } } }, version: 2 }),
      );
      localStorage.setItem(
        'crm:customers:v2',
        JSON.stringify({ '603cfe97584c81cbfeded77b': { name: 'Rita' } }),
      );
    });
    const after = await readBrowserStore(page);
    assert.equal(after.length, 2);
    assert.ok(
      after.every((s) => s.shape === 'collection' && !s.partial && before.some((b) => b.key === s.key)),
    );
    assert.equal(after.find((s) => s.records[0]?.title)?.records[0].__recordId, 'old-street');
    assert.equal(after.find((s) => s.records[0]?.name)?.records[0].__recordId, '603cfe97584c81cbfeded77b');
  }));

test('a structured profile stays a detail while a named dictionary keeps its first row', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('tasks', '{}');
      localStorage.setItem(
        'contacts',
        JSON.stringify({ profile: { name: 'Noor' }, address: { city: 'Liège' } }),
      );
    });
    const before = await readBrowserStore(page);
    const empty = before.find((s) => s.shape === 'collection');
    assert.ok(empty && !empty.records.length);
    assert.deepEqual(before.find((s) => s.shape === 'detail')?.records, [
      { profile: { name: 'Noor' }, address: { city: 'Liège' } },
    ]);
    await page.evaluate(() => localStorage.setItem('tasks', JSON.stringify({ alpha: { title: 'First' } })));
    const after = await readBrowserStore(page);
    assert.equal(after.length, 2);
    assert.deepEqual(after.find((s) => s.key === empty.key)?.records, [
      { title: 'First', __recordId: 'alpha' },
    ]);
  }));

test('state scalars and parent rows cannot merge fields of two different contacts', async () =>
  isolated(async (page) => {
    const name = 'Ada q39t5dr8';
    const email = 'ada-q39t5dr8@example.test';
    await page.evaluate(
      ({ name, email }) => {
        const contacts = { entities: { a: { name }, b: { email } } };
        localStorage.setItem('app', JSON.stringify({ version: 2, state: { workspace: 'Sales', contacts } }));
        localStorage.setItem('activity', JSON.stringify([{ id: 1, status: 'Open', contacts }]));
      },
      { name, email },
    );
    const samples = await readBrowserStore(page);
    const results = samples.map((sample) =>
      matchSample(sample, {
        token: 'q39t5dr8',
        fields: [
          { key: 'first', kind: 'name', aliases: ['name'], value: name, distinctive: true },
          { key: 'mail', kind: 'email', aliases: ['email'], value: email, distinctive: true },
        ],
      }),
    );
    assert.ok(!results.some((rule) => rule.finding === 'match'));
    assert.ok(samples.some((s) => s.shape === 'collection' && s.records.length === 2));
    assert.ok(
      samples.every((s) =>
        s.records.every((row) => !JSON.stringify(row).includes(name) || !JSON.stringify(row).includes(email)),
      ),
    );
  }));

test('IDB cycles, blobs, mixed records and a singleton KV profile stay bounded', async () =>
  isolated(async (page) => {
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('App');
        req.onupgradeneeded = () => {
          req.result.createObjectStore('rows', { autoIncrement: true });
          req.result.createObjectStore('kv');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['rows', 'kv'], 'readwrite');
      const circular: Record<string, unknown> = { title: 'Circular' };
      circular.loop = circular;
      tx.objectStore('rows').put(circular);
      tx.objectStore('rows').put(new Blob(['opaque']));
      tx.objectStore('rows').put({ profile: { name: 'Alex' } });
      tx.objectStore('kv').put({ name: 'Chris', email: 'chris@example.test' }, 'profile');
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 2);
    const rows = samples.find((s) => s.shape === 'collection');
    assert.ok(rows && rows.partial);
    assert.deepEqual(rows.records, [
      { title: 'Circular', __recordId: 1 },
      { profile: { name: 'Alex' }, __recordId: 3 },
    ]);
    assert.deepEqual(samples.find((s) => s.shape === 'detail')?.records, [
      { name: 'Chris', email: 'chris@example.test' },
    ]);
  }));

test('an unavailable IndexedDB catalogue never causes name guessing or hangs the caller', async () =>
  isolated(async (page) => {
    await page.evaluate(() => {
      localStorage.setItem('draft', 'Keep this');
      Object.defineProperty(indexedDB, 'open', {
        value() {
          throw Error('Avoid opening a guessed database name');
        },
      });
      Object.defineProperty(indexedDB, 'databases', {
        value() {
          return new Promise(() => {});
        },
      });
    });
    const start = performance.now();
    const samples = await readBrowserStore(page);
    assert.ok(performance.now() - start < 3000);
    assert.deepEqual(
      samples.map((s) => s.records),
      [[{ __text: 'Keep this' }]],
    );
  }));

test('database-open timeout closes late connections after an application upgrade', async () =>
  isolated(async (page) => {
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open('Contacts', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('profiles');
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      Object.assign(window, { heldDb: db });
      await new Promise<void>((resolve, reject) => {
        const upgrade = indexedDB.open('Contacts', 2);
        upgrade.onsuccess = () => upgrade.result.close();
        upgrade.onblocked = () => resolve();
        upgrade.onerror = () => reject(upgrade.error);
      });
      localStorage.setItem('draft', 'Still readable');
    });
    const samples = await readBrowserStore(page);
    assert.deepEqual(
      samples.map((s) => s.records),
      [[{ __text: 'Still readable' }]],
    );
    const blocked = await page.evaluate(
      () =>
        new Promise<boolean>((resolve, reject) => {
          (window as unknown as { heldDb: IDBDatabase }).heldDb.close();
          const drop = indexedDB.deleteDatabase('Contacts');
          drop.onblocked = () => resolve(true);
          drop.onsuccess = () => resolve(false);
          drop.onerror = () => reject(drop.error);
        }),
    );
    assert.equal(blocked, false);
  }));

test('bounded IDB sampling keeps both ends without inventing duplicates or proving completeness', async () =>
  isolated(async (page) => {
    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('Inbox');
        req.onupgradeneeded = () => {
          req.result.createObjectStore('before', { keyPath: 'id' });
          req.result.createObjectStore('after', { keyPath: 'id' });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const tx = db.transaction(['before', 'after'], 'readwrite');
      for (let id = 1; id <= 450; id++) {
        if (id <= 160) tx.objectStore('before').put({ id, label: 'Short' });
        tx.objectStore('after').put({ id, label: 'Long' });
      }
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      db.close();
    });
    const samples = await readBrowserStore(page);
    assert.equal(samples.length, 2);
    const large = samples.find((r) => r.records[0]?.label === 'Long');
    assert.ok(large && large.partial);
    assert.equal(large.records.length, 160);
    assert.equal(large.records[0].id, 1);
    assert.equal(large.records.at(-1)?.id, 450);
    assert.equal(new Set(large.records.map((row) => row.id)).size, 160);
    const small = samples.find((r) => r.records[0]?.label === 'Short');
    assert.ok(small && !small.partial && small.records.length === 160);
  }));

test('the matcher can verify a fresh page without counting a cache or a pre-existing row', async () =>
  isolated(async (page) => {
    const input = { name: 'Ada f87mt49x', email: 'ada-f87mt49x@example.test' };
    const intent: MatchOptions = {
      token: 'f87mt49x',
      fields: [
        { key: 'f1', kind: 'name', aliases: ['name'], value: input.name, distinctive: true },
        { key: 'f2', kind: 'email', aliases: ['email'], value: input.email, distinctive: true },
      ],
    };
    await page.evaluate(() => {
      localStorage.setItem('persist:root', JSON.stringify({ state: { people: { entities: {} } }, version: 1 }));
    });
    const [before] = await readBrowserStore(page);
    const second = await page.context().newPage();
    await second.goto(origin + '/readback');
    const read = async (rows: Record<string, typeof input>) => {
      await page.evaluate(
        ({ rows, input }) => {
          localStorage.setItem('cache', JSON.stringify([input]));
          localStorage.setItem(
            'persist:root',
            JSON.stringify({ state: { people: { entities: rows } }, version: 1 }),
          );
        },
        { rows, input },
      );
      await second.reload();
      const samples = await readBrowserStore(second);
      assert.equal(samples.length, 1);
      assert.equal(samples[0].key, before.key);
      return samples[0];
    };
    const valid = await read({ a: input });
    assert.equal(matchSample(valid, { ...intent, before }).finding, 'match');
    assert.notEqual(matchSample(valid, { ...intent, before: valid }).finding, 'match');
    const wrong = await read({ a: { ...input, email: 'different@example.test' } });
    assert.deepEqual(matchSample(wrong, { ...intent, before }).different, ['f2']);
    const duplicate = await read({ a: input, b: input });
    const match = matchSample(duplicate, { ...intent, before });
    assert.equal(match.finding, 'multiple');
    assert.equal(match.count, 2);
    assert.equal(JSON.stringify(match).includes(intent.token), false);
  }));
