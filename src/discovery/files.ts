import { constants, type BigIntStats, type Dirent } from 'node:fs';
import { lstat, open, opendir, realpath } from 'node:fs/promises';
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path';

const limits = {
  directories: 320,
  entries: 16_000,
  perDirectory: 3000,
  depth: 10,
  checks: 1536,
  files: 512,
  bytes: 8 * 1024 * 1024,
  perFile: 192 * 1024,
};

const ignored = new Set([
  'node_modules',
  'bower_components',
  'jspm_packages',
  'vendor',
  'vendors',
  'third_party',
  'dist',
  'dist-ssr',
  'build',
  'out',
  'target',
  'cache',
  'caches',
  'tmp',
  'temp',
  'bin',
  'coverage',
  'playwright-report',
  'test-results',
  'blob-report',
  'reports',
  'logs',
  'artifacts',
  'storybook-static',
  'generated',
  '__generated__',
  '__snapshots__',
  '__pycache__',
  'venv',
]);
const sensitive =
  /(?:^|[^a-z0-9])(?:env|dotenv|secrets?|credentials?|passwords?|passwds?|tokens?|cookies?|vault|keystore|keychain|keys?|certs?|certificates?|pem|p12|pfx|crt|auth|oauth|authstate|storagestate|private|serviceaccount|id_rsa|ssh|jwt|sessions?|login|signin|signup|passwordless|backups?|dumps?)(?:[^a-z0-9]|$)/i;
const suspicious =
  /(?:access|refresh|bearer|api|private|session|encryption|signing)[._-]?(?:keys?|tokens?)|(?:storage|auth)[._-]?state|service[._-]?account|(?:apikey|password|secret|credential)/i;
const supported = /\.(?:[cm]?[jt]sx?|vue|svelte|html?)$/i;
// Read only conventional Python entry points, excluding settings, setup
// scripts, migrations, arbitrary modules and virtual environments.
export const pythonEntry =
  /^(?:(?:app|backend|api|src|server|web)\/){0,3}(?:main|app|application|api|server)\.py$/;
const generated =
  /(?:\.d\.[cm]?ts|[.-](?:min|bundle|chunk|generated|snap|map|prod|production)\.[^.]+|[.-][a-f0-9]{12,}\.[^.]+)$/i;
export const testFile = /(?:^|[./_-])(?:spec|test|e2e)\.[cm]?[jt]sx?$/i;
export const playwrightConfig = /(?:^|\/)playwright(?:[.-][\w.-]+)?\.config(?:\.[\w-]+)?\.[cm]?[jt]s$/i;
export const cypressConfig = /(?:^|\/)cypress(?:[.-][\w.-]+)?\.config(?:\.[\w-]+)?\.[cm]?[jt]s$/i;
export const cypressFile = /(?:\.cy\.[cm]?[jt]sx?$|(?:^|\/)cypress\/(?:e2e|integration)\/)/i;
export const devConfig =
  /(?:^|\/)(vite|webpack|astro|vue|nuxt|svelte|rsbuild|rspack)\.config(?:\.[\w-]+)?\.[cm]?[jt]s$/i;

function safeName(name: string): boolean {
  if (name.startsWith('.') || name.length > 130 || /[\\/@:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(name))
    return false;
  const words = name.replace(/([a-z])([A-Z])/g, '$1-$2');
  return !sensitive.test(words) && !suspicious.test(words);
}

/** A demo or fixture can live next to the actual app in a workspace. */
export function sourcePenalty(file: string): number {
  if (/(?:^|[/.])(?:__mocks__|mocks?|__fixtures__|fixtures?|stories)(?:[/.]|$)/i.test(file)) return 55;
  if (/(?:^|\/)(?:examples?|demos?|docs?|samples?|tutorials?)(?:\/|$)/i.test(file)) return 45;
  return 0;
}

function priority(file: string): number {
  if (playwrightConfig.test(file) || cypressConfig.test(file)) return 0;
  if (
    file === 'package.json' ||
    file === 'angular.json' ||
    file === 'openapi.json' ||
    file === 'swagger.json' ||
    devConfig.test(file)
  )
    return 1;
  if (
    testFile.test(file) ||
    cypressFile.test(file) ||
    /^(?:test[s]?|e2e|playwright|cypress|specs?)$/i.test(file)
  )
    return 2;
  if (/^(?:src|frontend|client|app|apps|pages|routes|web|ui|api|components|services)$/i.test(file)) return 3;
  return 4;
}
const lexical = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
function byPriority(a: Dirent, b: Dirent): number {
  return (
    sourcePenalty(a.name) - sourcePenalty(b.name) ||
    priority(a.name) - priority(b.name) ||
    lexical(a.name, b.name)
  );
}

type Folder = { file: string; prefix: string; depth: number };
type Candidate = { folder: Folder; name: string; rank: number };
const clientFolder = /(?:^|\/)(?:src|frontend|client|app|apps|pages|routes|web|ui|api|components|services)\//i;
const clientSource =
  /(?:^|[._+-])(?:api|client|http|fetch|requests?|axios|router|routes?|services?|app|create|new|form|page|index|list)[._-]/i;
const testFolder = /(?:^|\/)(?:tests?|e2e|playwright|cypress|specs?)\//i;

/** Share the scan budget among configurations, tests, clients and general code.
 * Enumerate bounded names first so a large sibling cannot hide a nested app.
 * Folder prefixes are shared, even when a directory has thousands of entries. */
function sourceQueue() {
  const batches = [4, 4, 12, 2];
  const groups = batches.map((): Candidate[] => []);
  return {
    add(folder: Folder, name: string) {
      const p = priority(name);
      const relevant = clientSource.test(name);
      const group =
        p < 2
          ? 0
          : p === 2 || testFolder.test(folder.prefix)
            ? 1
            : relevant || clientFolder.test(folder.prefix)
              ? 2
              : 3;
      const rank = sourcePenalty(folder.prefix + name) + (group === 2 && relevant ? 0 : p);
      groups[group].push({ folder, name, rank });
    },
    *ordered(): Generator<Candidate> {
      for (const group of groups)
        group.sort(
          (a, b) =>
            a.rank - b.rank ||
            a.folder.depth - b.folder.depth ||
            lexical(a.folder.prefix, b.folder.prefix) ||
            lexical(a.name, b.name),
        );
      for (let round = 0; ; round++) {
        let more = false;
        for (const [i, group] of groups.entries()) {
          const start = round * batches[i];
          const end = Math.min(start + batches[i], group.length);
          for (let j = start; j < end; j++) yield group[j];
          if (end < group.length) more = true;
        }
        if (!more) return;
      }
    },
  };
}

function inside(root: string, file: string): boolean {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

async function safeEntry(root: string, file: string) {
  const stat = await lstat(file, { bigint: true });
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) return;
  // Refuse junctions and links, including an ancestor replaced since enumeration.
  const actual = await realpath(file);
  if (!inside(root, actual) || relative(file, actual)) return;
  return stat;
}

const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);

// Some Windows Node releases return dev=0 for path metadata but a real
// volume serial for open handles. Obtain it once from the checked project
// directory. Compare 64-bit NTFS identifiers without rounding them to Number.
export async function directoryVolume(root: string, before: BigIntStats) {
  const handle = await open(root, flags);
  try {
    const current = await handle.stat({ bigint: true });
    if (!current.isDirectory() || current.ino !== before.ino || !current.dev)
      throw new Error('Cannot confirm project volume');
    return current.dev;
  } finally {
    await handle.close();
  }
}

export async function readChecked(file: string, before: BigIntStats, decoder: TextDecoder, volume?: bigint) {
  const handle = await open(file, flags);
  try {
    const current = await handle.stat({ bigint: true });
    if (
      !current.isFile() ||
      current.nlink !== 1n ||
      current.size !== before.size ||
      current.ino !== before.ino ||
      current.dev !== (before.dev || volume || 0n) ||
      current.mtimeNs !== before.mtimeNs
    )
      throw new Error('Source changed before opening');
    const data = Buffer.alloc(Number(current.size));
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (
      offset !== data.length ||
      after.nlink !== 1n ||
      after.size !== current.size ||
      after.mtimeNs !== current.mtimeNs
    ) {
      throw new Error('Source changed during inspection');
    }
    return data.includes(0) ? undefined : decoder.decode(data);
  } finally {
    await handle.close();
  }
}

/** Bounded local source reads. Do not resolve imports or follow links to their targets. */
export async function visitSources(
  input: string,
  visit: (file: string, source: string) => void,
  incomplete: () => void,
): Promise<void> {
  if (typeof input !== 'string' || !input || input.includes('\0') || /^[\\/]{2}/.test(input))
    return incomplete();
  const selected = resolve(input);
  const location = parse(selected);
  const ancestors = selected.slice(location.root.length).split(sep);
  if (
    selected === location.root ||
    /^[\\/]{2}/.test(selected) ||
    !safeName(location.base) ||
    ignored.has(location.base.toLowerCase()) ||
    ancestors.some((s) =>
      /^(?:\.git|\.env(?:\..+)?|\.ssh|node_modules|\.aws|\.npm|\.gnupg|\.cache|cache|secrets?|credentials?)$/i.test(
        s,
      ),
    )
  ) {
    return incomplete();
  }
  let root: string;
  try {
    // Check each component before looking inside it, including a selected path
    // under a symlink or junction whose target would be outside the workspace.
    let current = location.root;
    for (const part of ancestors) {
      current = join(current, part);
      const stat = await lstat(current);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return incomplete();
    }
    root = await realpath(selected);
    if (root === parse(root).root || relative(selected, root)) return incomplete();
  } catch {
    return incomplete();
  }

  let checks = 0,
    files = 0,
    bytes = 0,
    entries = 0;
  const queue: Folder[] = [{ file: root, prefix: '', depth: 0 }];
  const sources = sourceQueue();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let volume: bigint | undefined;
  for (let i = 0; i < queue.length; i++) {
    const { file: folder, depth } = queue[i];
    const children: Dirent[] = [];
    let count = 0;
    try {
      const identity = await safeEntry(root, folder);
      if (!identity?.isDirectory()) continue;
      if (i === 0 && process.platform === 'win32' && identity.dev === 0n)
        volume = await directoryVolume(root, identity);
      const directory = await opendir(folder);
      for await (const entry of directory) {
        if (++entries > limits.entries || ++count > limits.perDirectory) {
          incomplete();
          break;
        }
        const name = entry.name;
        if (entry.isSymbolicLink() || !safeName(name)) continue;
        if (entry.isDirectory() && !ignored.has(name.toLowerCase())) children.push(entry);
        else if (
          entry.isFile() &&
          (name === 'package.json' ||
            name === 'angular.json' ||
            name === 'openapi.json' ||
            name === 'swagger.json' ||
            pythonEntry.test(queue[i].prefix + name) ||
            (supported.test(name) && !generated.test(name)))
        )
          sources.add(queue[i], name);
      }
    } catch {
      incomplete();
      continue;
    }

    if (entries > limits.entries) break;
    for (const entry of children.sort(byPriority)) {
      if (depth >= limits.depth || queue.length >= limits.directories) {
        incomplete();
        break;
      }
      queue.push({
        file: join(folder, entry.name),
        prefix: queue[i].prefix + entry.name + '/',
        depth: depth + 1,
      });
    }
  }
  for (const { folder, name } of sources.ordered()) {
    if (++checks > limits.checks || files >= limits.files || bytes >= limits.bytes) return incomplete();
    const file = join(folder.file, name);
    try {
      const before = await safeEntry(root, file);
      if (!before?.isFile() || before.nlink !== 1n) continue;
      if (before.size > Math.min(limits.perFile, limits.bytes - bytes)) {
        incomplete();
        continue;
      }
      files++;
      bytes += Number(before.size);
      const text = await readChecked(file, before, decoder, volume);
      if (text !== undefined) visit(folder.prefix + name, text);
    } catch {
      incomplete();
    }
  }
}
