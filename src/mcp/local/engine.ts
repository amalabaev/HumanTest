import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, open } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import type { buildRecheckSummary } from '../../cli/summary';
import type { Resolved, resolveInput } from '../../cli/target';
import { validTarget } from '../../core/rules';
import { GESTURES, VERSION } from '../../core/types';
import { parseJson } from '../../review/codec';
import type { PlanSummary } from '../../runner/run';
import { type Config, LocalError, type storagePath } from './state';

type Summary = ReturnType<typeof buildRecheckSummary>;
type Storage = ReturnType<typeof storagePath>;
export type Inspection = PlanSummary & { command?: string };

/** The wire protocol cannot supply arguments, paths or a runner. */
export interface Engine {
  resolve(): Promise<Resolved>;
  preview(target: string, signal?: AbortSignal): Promise<Inspection>;
  launch(target: string, gestures: PlanSummary['gestures'], files: Storage, command: string): Promise<number>;
  recheck(target: string, files: Storage, sqlite: boolean, signal?: AbortSignal): Promise<Summary>;
}

const executable = join(__dirname, 'humantest.cjs');
const summaryLimit = 512 * 1024;

function childOptions() {
  // No project working directory, shell, Node hooks, tokens or inherited
  // debug flags. Keep the operator's trusted browser/runtime cache settings.
  const env: NodeJS.ProcessEnv = {};
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'SystemDrive',
    'COMSPEC',
    'PATHEXT',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'LOCALAPPDATA',
    'APPDATA',
    'HOME',
    'TMP',
    'TEMP',
    'TMPDIR',
    'LANG',
    'LC_ALL',
    'TZ',
    'XDG_RUNTIME_DIR',
    'XDG_CACHE_HOME',
    'XDG_CONFIG_HOME',
  ])
    if (process.env[key]) env[key] = process.env[key];
  if (process.env.HUMANTEST_HOME) env.HUMANTEST_HOME = resolve(process.env.HUMANTEST_HOME);
  const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (browsers) env.PLAYWRIGHT_BROWSERS_PATH = browsers === '0' ? '0' : resolve(browsers);
  return { env, windowsHide: true, shell: false, cwd: __dirname };
}

function failure(code: unknown) {
  if (code === 'runtime-missing' || code === 'browser-missing') return new LocalError('runtime-missing');
  if (code === 'empty-checkpoint' || code === 'lookup-only') return new LocalError('no-markers');
  if (typeof code === 'string' && code.startsWith('sqlite-')) return new LocalError('database-unavailable');
  if (code === 'bad-checkpoint' || code === 'checkpoint-target' || code === 'checkpoint-form')
    return new LocalError('readback-unavailable');
  return new LocalError('engine-error');
}

async function readOutput(input: Readable) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of input) {
    size += chunk.length;
    if (size > summaryLimit) throw new LocalError('engine-error');
    chunks.push(chunk);
  }
  return parseJson(Buffer.concat(chunks).toString('utf8'), summaryLimit);
}

/** The preview channel accepts exactly one digest, never a selector, command
 * argument or target. The same public CLI JSON is parsed in both modes. */
async function readOnly(args: string[], signal?: AbortSignal) {
  const preview = args[0] === 'plan';
  const options = childOptions();
  if (preview) options.env.HUMANTEST_MCP_COMMAND = 'preview';
  const child = spawn(process.execPath, [executable, ...args], {
    ...options,
    signal,
    timeout: 75_000,
    stdio: ['ignore', 'pipe', 'ignore', preview ? 'ipc' : 'ignore'],
  });
  let command: string | undefined;
  child.on('message', (value) => {
    command = command === undefined && typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : '';
  });
  try {
    const [[code], data] = await Promise.all([once(child, 'close'), readOutput(child.stdout!)]);
    const output = data as { ok?: boolean; error?: string };
    // Status 1 and 2 are completed observations, not transport failures.
    if (!output || output.ok === false || ![0, 1, 2].includes(code)) throw failure(output?.error);
    return { output: data, command };
  } catch (e) {
    if (child.exitCode === null && !child.killed) child.kill();
    throw e instanceof LocalError ? e : new LocalError('engine-error');
  }
}

async function runner() {
  try {
    if (!(await lstat(executable)).isFile()) throw new Error();
    const cli = createRequire(__filename)(executable) as {
      VERSION: string;
      resolveInput: typeof resolveInput;
    };
    if (cli.VERSION !== VERSION) throw new Error();
    return cli;
  } catch {
    throw new LocalError('runtime-missing');
  }
}

export function localEngine(config: Config): Engine {
  const options = config.project ? ['--project', config.project] : [];
  return {
    async resolve() {
      const cli = await runner();
      try {
        const value = await cli.resolveInput(
          config.url ?? config.project!,
          config.url ? { project: config.project } : {},
        );
        return { ...value, target: validTarget(value.target).href };
      } catch {
        throw new LocalError('target-unavailable');
      }
    },
    async preview(target, signal) {
      const { output, command } = await readOnly(['plan', target, ...options, '--json', '--quiet'], signal);
      const plan = output as PlanSummary;
      if (
        typeof plan.available !== 'boolean' ||
        !Array.isArray(plan.fields) ||
        !Array.isArray(plan.reads) ||
        !Array.isArray(plan.gestures) ||
        plan.gestures.some((g) => !GESTURES.includes(g)) ||
        (plan.available && (plan.gestures[0] !== 'click' || !command))
      )
        throw new LocalError('engine-error');
      return { ...plan, command };
    },
    async launch(target, gestures, { claim, check }, command) {
      if (!config.allowWrites) throw new LocalError('writes-disabled');
      if (!/^[a-f0-9]{64}$/.test(command)) throw new LocalError('engine-error');
      const args = [
        executable,
        'check',
        target,
        ...options,
        '--gestures',
        gestures.join(','),
        '--repeats',
        '2',
        '--test-data',
        '--summary',
        '--checkpoint',
        '--quiet',
        '--out',
        check,
      ];
      // The child owns the final write, so a disconnected stdio client cannot
      // prevent a later session from retrieving the completed evidence.
      const out = await open(join(claim, 'summary.json'), 'wx', 0o600);
      try {
        const launch = childOptions();
        launch.env.HUMANTEST_MCP_COMMAND = command;
        const child = spawn(process.execPath, args, {
          ...launch,
          // On Windows libuv otherwise associates the worker with the stdio
          // server's job object and ends the check when the client closes.
          detached: true,
          stdio: ['ignore', out.fd, 'ignore'],
        });
        await once(child, 'spawn');
        child.unref();
        return child.pid!;
      } finally {
        await out.close();
      }
    },
    async recheck(target, { check }, sqlite, signal) {
      if (sqlite && (!config.allowSqlite || !config.project)) throw new LocalError('sqlite-disabled');
      const { output } = await readOnly(
        [
          'recheck',
          target,
          ...options,
          '--from',
          check,
          '--summary',
          '--quiet',
          '--no-save',
          ...(sqlite ? ['--sqlite'] : []),
        ],
        signal,
      );
      const result = output as Summary;
      if (
        result.schema !== 'humantest/recheck-summary-v1' ||
        result.version !== VERSION ||
        Boolean(result.lookup) !== sqlite ||
        !Array.isArray(result.groups) ||
        result.groups.some((row) => (row.source === 'sqlite') !== sqlite)
      )
        throw new LocalError('engine-error');
      return result;
    },
  };
}
