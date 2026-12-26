import { closeSync, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, join, parse, relative, resolve } from 'node:path';
import { homedir } from 'node:os';
import { HumanTestError } from '../core/rules';

/**
 * Optional capability for one disposable database. The CLI never looks for
 * such a file until --sqlite is explicit. An app URL, a spec, a route, a
 * checkpoint or a value from the page can never name a database file.
 * No configuration or .env file is interpreted.
 */
export interface TestDatabase {
  /** Private. Re-check file identities before every SQLite open. */
  current(): string | undefined;
}
const permittedDirectory =
  /^(?:tests?|testing|e2e|fixtures?|sandbox|spec|prisma|storage|var|database|db|data|instance|app|tmp|backend|server)$/i;
const scopeWord = /(?:^|[._-])(?:tests?|testing|e2e|fixtures?|sandbox|spec)(?:[._-]|$)/i;
const refuseWord =
  /(?:^|[._-])(?:prod(?:uction)?|live|real|release|backup|dump|archive|secrets?|passwords?|auth|cookies?|sessions?|users?-profile|personal|private|customers?-real|credentials?|tokens?|staging)(?:[._-]|$)/i;
const possible = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}\.(?:sqlite3?|db)$/i;
const MAX_FILE = 8 * 1024 * 1024;
const MAX_WAL = 12 * 1024 * 1024;
const sqlite = Buffer.from('SQLite format 3\0', 'ascii');

function reject(code = 'sqlite-file'): never {
  throw new HumanTestError(code);
}
function canonical(name: string) {
  return !relative(name, realpathSync.native(name));
}
function optionalFile(name: string, max: number) {
  const entry = lstatSync(name, { throwIfNoEntry: false });
  if (!entry) return false;
  if (!entry.isFile() || entry.nlink !== 1 || entry.size > max || !canonical(name)) return reject();
  return true;
}
function verifyFile(file: string) {
  if (!optionalFile(file, MAX_FILE) || lstatSync(file + '-journal', { throwIfNoEntry: false })) return reject();
  const fd = openSync(file, 'r');
  try {
    const meta = fstatSync(fd, { bigint: true });
    if (meta.nlink !== 1n || !meta.isFile() || meta.size > BigInt(MAX_FILE)) return reject();
    const header = Buffer.alloc(100);
    if (readSync(fd, header, 0, 100, 0) !== 100 || !header.subarray(0, 16).equals(sqlite)) return reject();
    const wal = optionalFile(file + '-wal', MAX_WAL);
    const shm = optionalFile(file + '-shm', MAX_FILE);
    // A live WAL database may require shared-memory coordination. Only accept
    // an existing pair, avoiding SQLite opening missing auxiliary files.
    if (header[18] === 2 || header[19] === 2) {
      if (!wal || !shm) return reject();
    } else if (header[18] !== 1 || header[19] !== 1 || wal || shm) return reject();
    return [meta.dev, meta.ino].join('/');
  } finally {
    closeSync(fd);
  }
}

function find(root: string): string {
  const candidates: string[] = [];
  let seen = 0,
    folders = 0;
  function visit(path: string, depth: number, insideTestFolder: boolean) {
    if (++folders > 40) return reject('sqlite-limit');
    const dir = opendirSync(path);
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        if (++seen > 2500) return reject('sqlite-limit');
        const name = entry.name;
        if (name.startsWith('.') || refuseWord.test(name)) continue;
        if (depth < 2 && permittedDirectory.test(name)) {
          if (entry.isSymbolicLink()) return reject();
          if (entry.isDirectory()) {
            const next = join(path, name);
            if (!canonical(next)) return reject();
            visit(next, depth + 1, insideTestFolder || scopeWord.test(name));
          }
        } else if (possible.test(name) && (scopeWord.test(name) || insideTestFolder)) {
          if (!entry.isFile()) return reject();
          candidates.push(join(path, name));
          if (candidates.length > 1) return reject('sqlite-many');
        }
      }
    } finally {
      dir.closeSync();
    }
  }
  visit(root, 0, false);
  if (!candidates.length) return reject('sqlite-none');
  return candidates[0];
}

export function discoverTestDatabase(project: string): TestDatabase {
  if (typeof project !== 'string' || !project.trim() || /^[\\/]{2}|[\0\r\n]/.test(project))
    return reject('sqlite-project');
  try {
    const selected = resolve(project);
    if (/^[\\/]{2}/.test(selected) || !lstatSync(selected).isDirectory()) return reject('sqlite-project');
    const root = realpathSync.native(selected);
    if (
      root === parse(root).root ||
      !relative(root, homedir()) ||
      refuseWord.test(basename(root)) ||
      /^[\\/]{2}/.test(root)
    )
      return reject('sqlite-project');
    const file = find(root);
    const identity = verifyFile(file);
    // Neither serialized CLI output nor a copied regression can retain a path.
    return Object.freeze({
      current() {
        try {
          let path = dirname(file);
          for (;;) {
            if (!lstatSync(path).isDirectory() || !canonical(path)) return;
            if (path === root) break;
            const parent = dirname(path);
            if (parent === path) return;
            path = parent;
          }
          return verifyFile(file) === identity ? file : undefined;
        } catch {
          return;
        }
      },
    });
  } catch (error) {
    if (error instanceof HumanTestError) throw error;
    return reject();
  }
}
