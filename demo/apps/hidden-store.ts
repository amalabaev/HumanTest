import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Contact } from './index';

/** Owned, temporary example app. A real project is never reset by HumanTest. */
export async function hiddenStore() {
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const path = await mkdtemp(join(await realpath(tmpdir()), 'ht-directory-'));
  let db: import('node:sqlite').DatabaseSync | undefined;
  const close = async () => {
    try {
      if (db) {
        const active = db;
        db = undefined;
        active.close();
      }
    } finally {
      await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 110 });
    }
  };
  try {
    db = new DatabaseSync(join(path, 'catalogue.test.sqlite'));
    db.exec('CREATE TABLE entries (id INTEGER PRIMARY KEY, nom TEXT, email TEXT, ville TEXT)');
    const put = db.prepare('INSERT INTO entries(nom,email,ville) VALUES (?,?,?)');
    const append = (c: Omit<Contact, 'id'>, shortcut: boolean) => {
      // The wire payload is correct. Only the server's alternate save path
      // accidentally stores a fallback for the city.
      const fallback = c.ville === 'Tours' ? 'Metz' : 'Tours';
      put.run(c.nom, c.email, shortcut ? fallback : c.ville);
    };
    return { path, append, close };
  } catch (error) {
    await close();
    throw error;
  }
}
