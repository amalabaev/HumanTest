import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { routeTag } from '../../core/checkpoint';
import { validTarget } from '../../core/rules';
import { VERSION } from '../../core/types';
import { directoryVolume, readChecked } from '../../discovery/files';
import { parseJson } from '../../review/codec';

export const messages = {
  'bad-config': 'Use --help for local server options. Choose a trusted disposable project or loopback URL.',
  'bad-storage': 'Choose a private HUMANTEST_MCP_HOME folder outside the project. Do not use links.',
  'scope-changed': 'The project or target differs from the original one. No new check was started.',
  'plan-changed': 'The form or its read candidates changed. Inspect the current form before making a new plan.',
  'unknown-plan': 'This plan is not available in this local store.',
  'unknown-run': 'This run is not available in this local store.',
  'plan-expired': 'The unused plan expired. Review the current form in a new plan.',
  'writes-disabled': 'Writing test data is disabled. Only the operator can enable it at server startup.',
  'sqlite-disabled': 'Reading a test database requires an authorized project and --allow-test-sqlite.',
  'not-ready': 'No complete checkpoint is available. Do not submit again to retrieve a result.',
  'runtime-missing': 'Prepare the trusted local HumanTest runner and Chromium first.',
  'target-unavailable': 'Choose one running disposable application with --project or --url at startup.',
  'engine-error': 'The local runner could not complete this operation. Check the local setup.',
  'no-markers': 'No eligible markers for this kind of readback. No form was submitted.',
  'database-unavailable': 'No eligible unambiguous SQLite test database could be read. No form was submitted.',
  'readback-unavailable': 'The saved form or target no longer matches this checkpoint. No form was submitted.',
  'invalid-input': 'Use only the fields and opaque identifiers specified by the tool.',
  'local-error': 'Could not confirm the operation. Look up the existing run before making any new submission.',
} as const;

export class LocalError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}

export interface Config {
  project?: string;
  url?: string;
  home: string;
  allowWrites: boolean;
  allowSqlite: boolean;
  scope: string;
}

const privateMode = 0o700;
const sha = /^[0-9a-f]{64}$/;
const nonce = /^[0-9a-f]{32}$/;
export const ttl = 10 * 60_000;

export function tag(...items: unknown[]) {
  return createHash('sha256').update(JSON.stringify(items)).digest('hex');
}
export function missing(e: unknown) {
  return (e as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function localPath(input: string, code: 'bad-config' | 'bad-storage') {
  if (
    !input.trim() ||
    /^[\\/]{2}|[\x00-\x1f\x7f]/.test(input) ||
    input.replace(/^[a-z]:[\\/]/i, '').includes(':')
  )
    throw new LocalError(code);
  const path = resolve(input);
  if (path === parse(path).root || !relative(path, homedir())) throw new LocalError(code);
  return path;
}

/** Resolve no link, including a Windows junction in a parent folder. Private
 * state is separate from project discovery and belongs to this OS user. */
export async function directory(path: string, mode: 'project' | 'store' | 'create' = 'store') {
  const code = mode === 'project' ? 'bad-config' : 'bad-storage';
  const root = parse(path).root;
  let current = root;
  for (const component of path.slice(root.length).split(sep)) {
    current = join(current, component);
    let info = await lstat(current, { bigint: true }).catch((e) => {
      if (mode === 'create' && missing(e)) return undefined;
      throw e;
    });
    if (!info) {
      await mkdir(current, { mode: privateMode }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
      info = await lstat(current, { bigint: true });
    }
    if (info.isSymbolicLink() || !info.isDirectory()) throw new LocalError(code);
    if (current === path) {
      const resolved = await realpath(path);
      if (relative(path, resolved)) throw new LocalError(code);
      if (
        mode !== 'project' &&
        process.getuid &&
        (BigInt(process.getuid()) !== info.uid || Boolean(info.mode & 0o077n))
      )
        throw new LocalError(code);
      const device =
        mode === 'project' && process.platform === 'win32' && !info.dev
          ? await directoryVolume(path, info)
          : info.dev;
      return tag(resolved, String(device), String(info.ino));
    }
  }
  throw new LocalError(code);
}

function contains(root: string, file: string) {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

async function identify(project: string | undefined, url: string | undefined) {
  return tag(VERSION, project ? await directory(project, 'project') : null, url);
}

export async function configure(args: string[], storage?: string): Promise<Config> {
  try {
    const { values, tokens } = parseArgs({
      args,
      tokens: true,
      strict: true,
      allowPositionals: false,
      options: {
        project: { type: 'string' },
        url: { type: 'string' },
        'allow-test-data': { type: 'boolean' },
        'allow-test-sqlite': { type: 'boolean' },
      },
    });
    const used = new Set<string>();
    for (const token of tokens) {
      if (token.kind !== 'option' || used.has(token.name) || token.value?.startsWith('--'))
        throw new LocalError('bad-config');
      used.add(token.name);
    }
    const url = values.url !== undefined ? validTarget(values.url).href : undefined;
    const project =
      values.project !== undefined || !url
        ? localPath(values.project ?? process.cwd(), 'bad-config')
        : undefined;
    if (!project && values['allow-test-sqlite']) throw new LocalError('bad-config');
    const home = localPath(storage ?? join(homedir(), '.humantest', 'mcp'), 'bad-storage');
    if (project && (contains(project, home) || contains(home, project))) throw new LocalError('bad-storage');
    const scope = await identify(project, url);
    try {
      await directory(home, 'create');
    } catch {
      throw new LocalError('bad-storage');
    }
    return {
      project,
      url,
      home,
      scope,
      allowWrites: !!values['allow-test-data'],
      allowSqlite: !!values['allow-test-sqlite'],
    };
  } catch (e) {
    if (e instanceof LocalError) throw e;
    throw new LocalError('bad-config');
  }
}

export async function assertScope(config: Config) {
  const now = await identify(config.project, config.url).catch(() => null);
  if (now !== config.scope) throw new LocalError('scope-changed');
}

export interface Plan {
  scope: string;
  target: string;
  route: string;
  form: string;
  issued: number;
}

export function storagePath(config: Config, id: string) {
  if (!nonce.test(id)) throw new LocalError('invalid-input');
  const folder = join(config.home, 'run_' + id);
  const claim = join(folder, 'claim');
  const check = join(claim, 'check');
  return { folder, claim, check };
}

/** Files and reservations are append-only. A partial creation never grants a
 * second chance to launch the same plan, even when the process exits abruptly. */
export async function writeNew(file: string, value: unknown) {
  const fd = await open(file, 'wx', 0o600);
  try {
    await fd.writeFile(JSON.stringify(value) + '\n');
    await fd.sync();
  } finally {
    await fd.close();
  }
}

export async function readPrivate(file: string, limit: number) {
  await directory(dirname(file));
  const before = await lstat(file, { bigint: true });
  if (
    before.isSymbolicLink() ||
    !before.isFile() ||
    before.nlink !== 1n ||
    before.size > BigInt(limit) ||
    (process.getuid && (before.uid !== BigInt(process.getuid()) || Boolean(before.mode & 0o077n)))
  )
    throw new LocalError('bad-storage');
  const parent = dirname(file);
  const volume =
    process.platform === 'win32' && !before.dev
      ? await directoryVolume(parent, await lstat(parent, { bigint: true }))
      : undefined;
  const content = await readChecked(file, before, new TextDecoder('utf-8', { fatal: true }), volume);
  if (content === undefined) throw new LocalError('bad-storage');
  return content;
}

export async function createPlan(config: Config, target: string, form: string) {
  await directory(config.home);
  const id = randomBytes(16).toString('hex');
  const { folder } = storagePath(config, id);
  await mkdir(folder, { mode: privateMode });
  // Bind the metadata to its unique folder as well as the operator's scope.
  // A copy under a different identifier must not grant another submission.
  const plan: Plan = {
    scope: tag(config.scope, id),
    issued: Date.now(),
    target: tag(target),
    route: routeTag(target),
    form,
  };
  await writeNew(join(folder, 'plan.json'), plan);
  return { planId: 'plan_' + id, expiresAt: new Date(plan.issued + ttl).toISOString() };
}

export async function readPlan(config: Config, id: string, kind: 'plan' | 'run') {
  const { folder } = storagePath(config, id);
  try {
    await directory(config.home);
    const plan = parseJson(await readPrivate(join(folder, 'plan.json'), 1024)) as Plan;
    if (
      ![plan?.target, plan?.form, plan?.route, plan?.scope].every(
        (value) => typeof value === 'string' && sha.test(value),
      ) ||
      !Number.isSafeInteger(plan?.issued) ||
      Object.keys(plan).length !== 5
    )
      throw new LocalError('bad-storage');
    if (plan.scope !== tag(config.scope, id)) throw new LocalError('scope-changed');
    return plan;
  } catch (e) {
    if (missing(e)) throw new LocalError(kind === 'plan' ? 'unknown-plan' : 'unknown-run');
    if (e instanceof LocalError) throw e;
    throw new LocalError('bad-storage');
  }
}

export function assertUnexpired(plan: Plan) {
  const age = Date.now() - plan.issued;
  if (age < 0 || age >= ttl) throw new LocalError('plan-expired');
}

export async function reserved(claim: string) {
  try {
    await directory(claim);
    return true;
  } catch (e) {
    if (missing(e)) return false;
    throw e;
  }
}

export async function reserve(claim: string) {
  await directory(dirname(claim));
  try {
    await mkdir(claim, { mode: privateMode });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
  // Flush the directory entry on platforms where directory fsync is available.
  if (process.platform !== 'win32') {
    const handle = await open(dirname(claim), 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  return true;
}
