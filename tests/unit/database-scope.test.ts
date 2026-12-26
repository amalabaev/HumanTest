import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { join, resolve } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { discoverTestDatabase } from '../../src/discovery/database';

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'ht-db-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  return root;
}
function create(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec('CREATE TABLE addresses (id INTEGER PRIMARY KEY,name TEXT)');
  } finally {
    db.close();
  }
}
function expectCode(root: string, code: string) {
  assert.throws(
    () => discoverTestDatabase(root),
    (e: unknown) => (e as { code: string }).code === code,
  );
}

test('SQLite opt-in resolves a single test database in a bounded project without persisting its path', (t) => {
  const root = setup(t);
  const path = join(root, 'prisma', 'catalog.test.sqlite');
  mkdirSync(join(root, 'prisma'));
  create(path);
  create(join(root, 'production.test.sqlite'));
  create(join(root, 'data.sqlite3'));
  create(join(root, 'backup-test.db'));
  create(join(root, 'app.db'));
  const capability = discoverTestDatabase(root);
  assert.equal(capability.current(), path);
  assert.equal(JSON.stringify(capability), '{}');
  const db = new DatabaseSync(path);
  try {
    db.exec("INSERT INTO addresses(name) VALUES('Synthetic')");
  } finally {
    db.close();
  }
  assert.equal(capability.current(), path);
  renameSync(path, path + '.old');
  create(path);
  assert.equal(capability.current(), undefined, 'a replacement requires fresh discovery');
});

test('ignores unmarked stores, rejects ambiguity, and never searches a whole drive or home directory', (t) => {
  const root = setup(t);
  expectCode(homedir(), 'sqlite-project');
  expectCode(resolve(root, '/'), 'sqlite-project');
  expectCode('\\\\host\\share\\tests', 'sqlite-project');
  expectCode('', 'sqlite-project');
  const prod = join(root, 'app.db');
  create(prod);
  expectCode(root, 'sqlite-none');
  expectCode(prod, 'sqlite-project');
  const scoped = join(root, 'tests', 'data');
  mkdirSync(scoped, { recursive: true });
  const db = join(scoped, 'application.sqlite3');
  create(db);
  assert.equal(discoverTestDatabase(root).current(), db);
  create(join(root, 'e2e.db'));
  expectCode(root, 'sqlite-many');
});

test('SQLite candidate must be an existing, bounded, direct regular file with a valid header', (t) => {
  const root = setup(t);
  const path = join(root, 'test.db');
  writeFileSync(path, 'an arbitrary file');
  expectCode(root, 'sqlite-file');
  rmSync(path);
  create(path);
  const initial = statSync(path);
  const duplicate = join(root, 'other-file');
  linkSync(path, duplicate);
  expectCode(root, 'sqlite-file');
  rmSync(duplicate);
  const cap = discoverTestDatabase(root);
  writeFileSync(path + '-journal', 'busy');
  assert.equal(cap.current(), undefined);
  rmSync(path + '-journal');
  assert.equal(cap.current(), path);
  truncateSync(path, 9 * 1024 * 1024);
  expectCode(root, 'sqlite-file');
  truncateSync(path, initial.size);
  assert.equal(cap.current(), path);
});

test('refuses linked test folders and coordination files', (t) => {
  const root = setup(t);
  const elsewhere = setup(t);
  create(join(elsewhere, 'test.db'));
  symlinkSync(elsewhere, join(root, 'data'), process.platform === 'win32' ? 'junction' : 'dir');
  expectCode(root, 'sqlite-file');
  const path = join(elsewhere, 'test.db');
  const other = join(elsewhere, 'other');
  writeFileSync(other, 'stand-in');
  linkSync(other, path + '-shm');
  expectCode(elsewhere, 'sqlite-file');
});

test('supports an active WAL database only when both coordination files already exist', (t) => {
  const root = setup(t);
  const path = join(root, 'sandbox.sqlite');
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);');
    assert.equal(discoverTestDatabase(root).current(), path);
  } finally {
    db.close();
  }
  expectCode(root, 'sqlite-file');
});
