import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, StatementSync } from 'node:sqlite';
import { test } from 'node:test';
import type { ExpectedField } from '../../src/form/types';
import { matchSample } from '../../src/evidence/match';
import { readSqlite } from '../../src/evidence/sqlite';

const token = 's7m2r1n9';
const title = 'Dossier ' + token;
const fields: ExpectedField[] = [
  { key: 'f1', kind: 'title', aliases: ['title'], value: title, distinctive: true },
  { key: 'f2', kind: 'city', aliases: ['city'], value: 'Lyon', distinctive: false },
];
const read = (file: string) => readSqlite(file, fields, token);

function absent(file: string): string[] {
  const result = read(file);
  assert.equal(result.state, 'absent');
  assert.ok(result.searchedKeys.length > 0);
  assert.ok(result.searchedKeys.every((key) => /^sqlite:[a-f0-9]{24}$/.test(key)));
  assert.deepEqual(Object.keys(result).sort(), ['searchedKeys', 'state']);
  return result.searchedKeys;
}

function withPath(fn: (file: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'humantest-sqlite-'));
  const file = join(dir, 'synthetic.sqlite');
  try {
    fn(file);
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(file + suffix, { force: true });
    rmdirSync(dir);
  }
}

function fixture(fn: (file: string, db: DatabaseSync) => void) {
  withPath((file) => {
    const db = new DatabaseSync(file);
    try {
      fn(file, db);
    } finally {
      db.close();
    }
  });
}

function seed(db: DatabaseSync) {
  db.exec('CREATE TABLE entries(id INTEGER PRIMARY KEY, title TEXT, city TEXT)');
  db.prepare('INSERT INTO entries(title,city) VALUES (?,?)').run(title, 'Lyon');
}

test('SQLite returns only projected fields from token-bearing rows and leaves the file unchanged', (t) =>
  fixture((file, db) => {
    db.exec(
      'CREATE TABLE clients(id INTEGER PRIMARY KEY, titre VARCHAR(80), ville TEXT, email TEXT, api_key TEXT, password_hash TEXT)',
    );
    const insert = db.prepare(
      'INSERT INTO clients(titre,ville,email,api_key,password_hash) VALUES (?,?,?,?,?)',
    );
    insert.run('UNRELATED_PERSON', 'UNRELATED_CITY', 'OTHER_MAIL', title, 'PRIVATE_CONTENT');
    insert.run(title, 'Lyon', 'EXTRA_MAIL', 'PRIVATE_CONTENT', 'PRIVATE_HASH');
    const before = readFileSync(file);
    const all = StatementSync.prototype.all;
    const witnessed: string[] = [];
    t.mock.method(StatementSync.prototype, 'all', function (this: StatementSync, ...args: unknown[]) {
      const rows = Reflect.apply(all, this, args);
      witnessed.push(JSON.stringify(rows));
      return rows;
    });
    const prepare = DatabaseSync.prototype.prepare;
    const statements: string[] = [];
    t.mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
      statements.push(sql);
      return prepare.call(this, sql);
    });
    const result = read(file);
    assert.equal(result.state, 'matched');
    const sample = result.sample;
    assert.deepEqual(sample.records, [{ titre: title, ville: 'Lyon' }]);
    assert.equal(sample.source, 'sqlite');
    assert.equal(sample.shape, 'collection');
    assert.ok(sample.linked && !sample.partial);
    assert.match(sample.key, /^sqlite:[a-f0-9]{24}$/);
    assert.equal(read(file).sample?.key, sample.key);
    assert.equal(JSON.stringify(sample).includes('clients'), false);
    assert.equal(matchSample(sample, { fields, token }).finding, 'match');
    assert.ok(witnessed.some((text) => text.includes(token)));
    assert.ok(
      witnessed.every((text) => !/UNRELATED|EXTRA_MAIL|OTHER_MAIL|PRIVATE_CONTENT|PRIVATE_HASH/.test(text)),
    );
    assert.ok(statements.every((sql) => !sql.includes(token) && !/\bSELECT\s+\*/i.test(sql)));
    assert.deepEqual(readFileSync(file), before);
  }));

test('SQLite keeps a wrong field visible and counts duplicate rows in the same table', () =>
  fixture((file, db) => {
    seed(db);
    db.prepare('UPDATE entries SET city=?').run('Brest');
    const first = read(file);
    assert.equal(first.state, 'matched');
    assert.deepEqual(matchSample(first.sample, { fields, token }).different, ['f2']);
    db.exec('UPDATE entries SET city=NULL');
    const missing = read(file);
    assert.equal(missing.state, 'matched');
    assert.deepEqual(matchSample(missing.sample, { fields, token }).different, ['f2']);
    db.prepare('INSERT INTO entries(title,city) VALUES (?,?)').run(title, 'Lyon');
    const second = read(file);
    assert.equal(second.state, 'matched');
    assert.equal(second.sample.records.length, 2);
    assert.equal(second.sample.key, first.sample.key);
    const match = matchSample(second.sample, { fields, token });
    assert.equal(match.finding, 'multiple');
    assert.equal(match.count, 2);
  }));

test('SQLite recognizes field styles, case-folded email, booleans and large integers', () =>
  fixture((file, db) => {
    const email = 'lou.' + token + '@example.test';
    const intent: ExpectedField[] = [
      { key: 'a', kind: 'email', aliases: ['email'], value: email, distinctive: true },
      { key: 'b', kind: 'name', aliases: ['fullName'], value: 'Lou Martin', distinctive: false },
      { key: 'c', kind: 'boolean', aliases: ['enabled'], value: 'true', distinctive: false },
      { key: 'd', kind: 'number', aliases: ['orderNumber'], value: '9007199254740993', distinctive: true },
    ];
    db.exec(
      'CREATE TABLE customers(email_address TEXT PRIMARY KEY, full_name TEXT, enabled INTEGER, order_number INTEGER) WITHOUT ROWID',
    );
    db.prepare('INSERT INTO customers VALUES (?,?,?,?)').run(
      email.toUpperCase(),
      'Lou Martin',
      1,
      9007199254740993n,
    );
    const result = readSqlite(file, intent, token);
    assert.equal(result.state, 'matched');
    assert.equal(result.sample.records[0].order_number, '9007199254740993');
    assert.equal(matchSample(result.sample, { fields: intent, token }).finding, 'match');
  }));

test('SQLite quotes identifiers from metadata and supports typeless text columns', () =>
  fixture((file, db) => {
    const intent: ExpectedField[] = [
      { key: 'f', kind: 'text', aliases: ['projectCode'], value: title, distinctive: true },
    ];
    db.exec('CREATE TABLE "orders ""2026"""("project ""code""")');
    db.prepare('INSERT INTO "orders ""2026""" VALUES (?)').run(title);
    const result = readSqlite(file, intent, token);
    assert.equal(result.state, 'matched');
    assert.equal(matchSample(result.sample, { fields: intent, token }).finding, 'match');
  }));

test('SQLite ignores logs, credentials, drafts, history, views, generated fields, FTS and shadow tables', () =>
  fixture((file, db) => {
    db.exec('CREATE TABLE entries(title TEXT, city TEXT, api_token TEXT, raw_title TEXT, owner_title TEXT)');
    db.prepare('INSERT INTO entries VALUES (?,?,?,?,?)').run('Other', title, title, title, title);
    for (const name of [
      'event_log',
      'drafts',
      'activityHistory',
      'outbox',
      'apiCache',
      'contactDrafts',
      'AuditLog',
      'users',
      'secrets',
      'accounts',
      'credentials',
      'files',
      'sql_text',
      'metadata',
      'receipts_archive',
      'payments',
      'staging',
      'searchResults',
    ]) {
      db.exec('CREATE TABLE "' + name + '"(title TEXT,city TEXT)');
      db.prepare('INSERT INTO "' + name + '" VALUES (?,?)').run(title, 'Lyon');
    }
    db.exec('CREATE VIEW entries_view AS SELECT title,city FROM event_log');
    // FTS5 is included on Node 24 but is not present in the Node 22.13 Windows build.
    if (db.prepare("SELECT 1 FROM pragma_module_list WHERE name='fts5'").get()) {
      db.exec('CREATE VIRTUAL TABLE indexer USING fts5(title,city)');
      db.prepare('INSERT INTO indexer VALUES (?,?)').run(title, 'Lyon');
      // Simulate an auxiliary table not identified as "shadow" by this runtime.
      db.exec('CREATE TABLE indexer_auxiliary(title TEXT,city TEXT)');
      db.prepare('INSERT INTO indexer_auxiliary VALUES (?,?)').run(title, 'Lyon');
    }
    db.exec('CREATE TABLE calculated(memo TEXT,title TEXT GENERATED ALWAYS AS (memo) STORED)');
    db.prepare('INSERT INTO calculated(memo) VALUES (?)').run(title);
    assert.equal(absent(file).length, 1);
    db.prepare('INSERT INTO entries(title,city) VALUES (?,?)').run(title, 'Lyon');
    assert.equal(read(file).state, 'matched');
  }));

test('SQLite with no eligible marker column is unsupported; an empty candidate table is absent', () =>
  fixture((file, db) => {
    db.exec('CREATE TABLE unbound(raw_title TEXT, api_token TEXT, file_name TEXT, city TEXT, title BLOB)');
    db.prepare('INSERT INTO unbound VALUES (?,?,?,?,?)').run(title, title, title, title, title);
    assert.deepEqual(read(file), { state: 'unsupported' });
    db.exec('CREATE TABLE articles(title TEXT, city TEXT)');
    assert.equal(absent(file).length, 1);
  }));

test('SQLite absence identifies only searched tables, even after a migration', () =>
  fixture((file, db) => {
    seed(db);
    db.exec('CREATE TABLE orders(title TEXT); CREATE TABLE events(title TEXT); CREATE TABLE people(city TEXT)');
    const first = read(file);
    assert.equal(first.state, 'matched');
    const key = first.sample.key;
    db.exec('DELETE FROM entries');
    const initial = absent(file);
    assert.ok(initial.includes(key));
    assert.equal(initial.length, 2);
    assert.deepEqual(absent(file), initial);
    db.exec('ALTER TABLE entries RENAME TO replacements');
    const renamed = absent(file);
    assert.ok(!renamed.includes(key));
    assert.equal(renamed.length, 2);
    db.exec('ALTER TABLE replacements RENAME TO entries; ALTER TABLE entries RENAME COLUMN title TO payload');
    assert.deepEqual(
      absent(file),
      initial.filter((k) => k !== key),
    );
  }));

test('SQLite rechecks keep the marker-column scope stable and distinguish a renamed column', () =>
  fixture((file, db) => {
    db.exec('CREATE TABLE entries(title TEXT, email TEXT, city TEXT)');
    const intent: ExpectedField[] = [
      ...fields,
      { key: 'f3', kind: 'email', aliases: ['email'], value: token + '@example.test', distinctive: true },
    ];
    const insert = db.prepare('INSERT INTO entries VALUES (?,?,?)');
    insert.run(title, 'Lyon@example.test', 'Lyon');
    const first = readSqlite(file, intent, token);
    assert.equal(first.state, 'matched');
    const key = first.sample.key;
    assert.equal(readSqlite(file, [...intent].reverse(), token).sample?.key, key);
    db.exec('ALTER TABLE entries ADD COLUMN category TEXT');
    assert.equal(readSqlite(file, intent, token).sample?.key, key);
    db.exec('DELETE FROM entries; ALTER TABLE entries RENAME COLUMN title TO subject');
    const second = readSqlite(file, intent, token);
    assert.equal(second.state, 'absent');
    assert.equal(second.searchedKeys.length, 1);
    assert.ok(!second.searchedKeys.includes(key));
  }));

test('SQLite distinguishes compound diagnostic names from inventory catalogs, blogs and dialogs', () =>
  fixture((file, db) => {
    db.exec('BEGIN');
    for (const table of [
      'audittrail',
      'contactlog',
      'draftcontacts',
      'cachedcontacts',
      'contactscache',
      'request_history',
      'itemRevisions',
      'undo',
      'product_versions',
      'failed_submissions',
      'filevault',
      'sqlstatements',
      'deletedentries',
    ]) {
      db.exec('CREATE TABLE "' + table + '"(title TEXT, city TEXT)');
      db.prepare('INSERT INTO "' + table + '" VALUES (?,?)').run(title, 'Lyon');
    }
    db.exec(
      'CREATE TABLE inventory_catalog(title TEXT,city TEXT); CREATE TABLE publicBlogs(title TEXT); CREATE TABLE support_dialog(title TEXT); COMMIT',
    );
    const initial = absent(file);
    assert.equal(initial.length, 3);
    db.prepare('INSERT INTO inventory_catalog VALUES (?,?)').run(title, 'Lyon');
    const result = read(file);
    assert.equal(result.state, 'matched');
    assert.ok(initial.includes(result.sample.key));
  }));

test('SQLite does not offer a row if two business tables contain the token', (t) =>
  fixture((file, db) => {
    seed(db);
    db.exec('CREATE TABLE other_entries(title TEXT, city TEXT)');
    db.prepare('INSERT INTO other_entries VALUES (?,?)').run(title, 'Toulouse');
    const seen: string[] = [];
    const all = StatementSync.prototype.all;
    t.mock.method(StatementSync.prototype, 'all', function (this: StatementSync, ...args: unknown[]) {
      const rows = Reflect.apply(all, this, args);
      seen.push(JSON.stringify(rows));
      return rows;
    });
    assert.deepEqual(read(file), { state: 'ambiguous' });
    assert.ok(seen.every((text) => !text.includes(token)));
  }));

test('SQLite abstains on equally plausible mappings without picking the matching value', () =>
  fixture((file, db) => {
    db.exec('CREATE TABLE articles(titre TEXT, subject TEXT, city TEXT)');
    db.prepare('INSERT INTO articles VALUES (?,?,?)').run(title, 'Something else', 'Lyon');
    assert.deepEqual(read(file), { state: 'ambiguous' });
  }));

test('SQLite declines inactive rows, oversized cells, arbitrary binary data and structured echoes', () =>
  fixture((file, db) => {
    db.exec('CREATE TABLE entries(title TEXT, city TEXT, status TEXT, deleted_at TEXT)');
    const insert = db.prepare('INSERT INTO entries VALUES (?,?,?,?)');
    for (const row of [
      [title, 'Lyon', 'draft', null],
      [title, 'Lyon', 'active', '2026-01-01'],
      [title, 'a'.repeat(4097), 'active', null],
      [title, Buffer.from('Lyon'), 'active', null],
      [title, 'Lyon\0Extra', 'active', null],
      [title, '{"password":"PRIVATE_CONTENT"}', 'active', null],
      [JSON.stringify({ title }), 'Lyon', 'active', null],
    ]) {
      db.exec('DELETE FROM entries');
      insert.run(...row);
      assert.deepEqual(read(file), { state: 'unsupported' });
    }
  }));

test('SQLite only sees committed rows in a live WAL database', () =>
  fixture((file, db) => {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE entries(title TEXT, city TEXT); BEGIN IMMEDIATE');
    db.prepare('INSERT INTO entries VALUES (?,?)').run(title, 'Lyon');
    const initial = absent(file);
    db.exec('COMMIT');
    const result = read(file);
    assert.equal(result.state, 'matched');
    assert.deepEqual(initial, [result.sample.key]);
    db.exec('BEGIN IMMEDIATE; DELETE FROM entries; COMMIT');
    assert.deepEqual(absent(file), initial);
  }));

test('SQLite enables read-only controls and drops a snapshot when data changes', (t) =>
  fixture((file, db) => {
    seed(db);
    let readOnly = false;
    let changed = false;
    const exec = DatabaseSync.prototype.exec;
    t.mock.method(DatabaseSync.prototype, 'exec', function (this: DatabaseSync, sql: string) {
      exec.call(this, sql);
      if (this === db) return;
      if (/^BEGIN/.test(sql)) {
        readOnly =
          this.prepare('PRAGMA query_only').get()?.query_only === 1 &&
          this.prepare('PRAGMA trusted_schema').get()?.trusted_schema === 0;
      }
      if (/^ROLLBACK/.test(sql)) {
        db.prepare('UPDATE entries SET city=?').run('Annecy');
        changed = true;
      }
    });
    assert.deepEqual(read(file), { state: 'unavailable' });
    assert.ok(readOnly && changed);
  }));

test('SQLite refuses a locked file and releases its reader connection', () =>
  fixture((file, db) => {
    seed(db);
    db.exec('BEGIN EXCLUSIVE');
    try {
      assert.deepEqual(read(file), { state: 'unavailable' });
    } finally {
      db.exec('ROLLBACK');
    }
    assert.equal(read(file).state, 'matched');
    db.exec('BEGIN EXCLUSIVE; ROLLBACK');
  }));

test('SQLite never creates a missing file; invalid formats and absent literal markers emit no details', () =>
  withPath((file) => {
    assert.deepEqual(readSqlite(file, fields, 'nothere77'), { state: 'unsupported' });
    assert.deepEqual(readSqlite(file, fields, 'x'), { state: 'unsupported' });
    assert.deepEqual(readSqlite(file, fields, 's7m2%r1n9'), { state: 'unsupported' });
    assert.deepEqual(readSqlite(file, [fields[0], fields[0]], token), { state: 'unsupported' });
    assert.deepEqual(read(file), { state: 'unavailable' });
    assert.equal(existsSync(file), false);
    writeFileSync(file, 'not a database');
    assert.deepEqual(read(file), { state: 'unavailable' });
  }));

test('SQLite never treats a truncated query or oversized table as unique', () =>
  fixture((file, db) => {
    seed(db);
    const insert = db.prepare('INSERT INTO entries(title,city) VALUES (?,?)');
    db.exec('BEGIN');
    for (let i = 0; i < 16; i++) insert.run(title, 'Lyon');
    db.exec('COMMIT');
    assert.deepEqual(read(file), { state: 'unsupported' });
    db.exec(
      'DELETE FROM entries WHERE id>1; WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10000) INSERT INTO entries(title) SELECT CAST(i AS TEXT) FROM n',
    );
    assert.deepEqual(read(file), { state: 'unsupported' });
  }));

test('SQLite bounds total work across marker columns without losing ordinary matches', () =>
  fixture((file, db) => {
    const intent = Array.from(
      { length: 9 },
      (_, n): ExpectedField => ({
        key: 'f' + n,
        aliases: ['item' + n],
        kind: 'text',
        value: title + ' ' + n,
        distinctive: true,
      }),
    );
    db.exec('CREATE TABLE entries(' + intent.map((f) => f.aliases[0] + ' TEXT').join(',') + ')');
    db.prepare('INSERT INTO entries VALUES (' + intent.map(() => '?').join(',') + ')').run(
      ...intent.map((f) => f.value),
    );
    assert.equal(readSqlite(file, intent, token).state, 'matched');
    db.exec(
      'WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<9000) INSERT INTO entries(item0) SELECT CAST(i AS TEXT) FROM n',
    );
    assert.deepEqual(readSqlite(file, intent, token), { state: 'unsupported' });
  }));

test('SQLite enforces schema and database size budgets before making a positive claim', () => {
  fixture((file, db) => {
    seed(db);
    db.exec('BEGIN');
    for (let n = 0; n < 64; n++) db.exec('CREATE TABLE group' + n + '(id INTEGER)');
    db.exec('COMMIT');
    assert.deepEqual(read(file), { state: 'unsupported' });
  });
  fixture((file, db) => {
    seed(db);
    db.exec('CREATE TABLE extra(' + Array.from({ length: 81 }, (_, n) => 'c' + n + ' TEXT').join(',') + ')');
    assert.deepEqual(read(file), { state: 'unsupported' });
  });
  fixture((file, db) => {
    seed(db);
    db.exec('CREATE TABLE padding(bytes BLOB); INSERT INTO padding VALUES (zeroblob(8388608))');
    assert.deepEqual(read(file), { state: 'unsupported' });
  });
});
