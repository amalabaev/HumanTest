import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { buildSummary } from '../../cli/summary';
import type { Resolved } from '../../cli/target';
import { decodeCheckpoint } from '../../core/checkpoint';
import { VERSION, type AuditReport } from '../../core/types';
import { auditEvidence } from '../../review/analyze';
import { MAX_REPORT_BYTES, parseJson, projectReport } from '../../review/codec';
import type { Engine, Inspection } from './engine';
import {
  assertScope,
  assertUnexpired,
  type Config,
  createPlan,
  LocalError,
  type Plan,
  readPlan,
  readPrivate,
  reserve,
  reserved,
  storagePath,
  tag,
  writeNew,
} from './state';

const pendingLimit = 10 * 60_000;
type Storage = ReturnType<typeof storagePath>;

function fingerprint(resolved: Resolved, preview: Inspection) {
  return tag(
    preview.command,
    [...resolved.projectReads].sort(),
    preview.entry,
    preview.fields,
    preview.gestures,
    preview.reads.map((item) => tag(item.channel, item.origin, item.linked)).sort(),
  );
}

/** A claim alone never means the campaign succeeded. Allow just the small
 * window between mkdir and recording the child PID when two clients race. */
async function live(claim: string) {
  let owner: { pid: number; started: number };
  try {
    owner = parseJson(await readPrivate(join(claim, 'owner.json'), 256)) as typeof owner;
  } catch {
    // A competing server can see an empty file immediately after open('wx').
    const elapsed = Date.now() - (await lstat(claim)).ctimeMs;
    return elapsed >= -1000 && elapsed < 3000;
  }
  const elapsed = Date.now() - owner?.started;
  if (
    !Number.isSafeInteger(owner?.started) ||
    elapsed < 0 ||
    elapsed >= pendingLimit ||
    !Number.isSafeInteger(owner.pid) ||
    owner.pid <= 0
  )
    return false;
  try {
    process.kill(owner.pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function completed(files: Storage, plan: Plan) {
  const stdout = await readPrivate(join(files.claim, 'summary.json'), 512 * 1024);
  if (!stdout.trim()) return;
  const received = parseJson(stdout);
  const raw = parseJson(await readPrivate(join(files.check, 'report.json'), MAX_REPORT_BYTES));
  const validated = projectReport(raw);
  const report = raw as AuditReport;
  const saved = decodeCheckpoint(await readPrivate(join(files.check, 'checkpoint.private.json'), 100_000));
  if (
    report.version !== VERSION ||
    saved.version !== VERSION ||
    saved.targetTag !== plan.route ||
    saved.probes.some((p) => p.level === 'sqlite') ||
    report.generatedAt !== saved.createdAt ||
    saved.attempts !== validated.trials.length ||
    report.runs[0].kind !== 'local'
  )
    return;
  const summary = buildSummary(report, saved.probes.length, saved.markers?.length ?? 0);
  if (!isDeepStrictEqual(summary, received)) return;
  const { decision, after, concerns } = auditEvidence(validated);
  return { summary, review: { decision, after, concerns } };
}

async function status(runId: string, files: Storage, plan: Plan) {
  if (!(await reserved(files.claim))) throw new LocalError('unknown-run');
  // Check liveness first. Reading the files before checking for exit can miss
  // a summary written between those two operations and give a false alarm.
  const running = await live(files.claim);
  const result = await completed(files, plan).catch(() => undefined);
  if (result) return { runId, status: 'completed' as const, ...result };
  return running ? { runId, status: 'running' as const } : { runId, status: 'uncertain' as const };
}

function token(value: string, kind: 'plan' | 'run') {
  if (!value.startsWith(kind + '_')) throw new LocalError('invalid-input');
  return value.slice(kind.length + 1);
}

export function workflow(config: Config, engine: Engine) {
  async function resolve(plan?: Plan) {
    await assertScope(config);
    const app = await engine.resolve();
    if (plan && plan.target !== tag(app.target)) throw new LocalError('scope-changed');
    return app;
  }

  async function plan(signal?: AbortSignal) {
    const app = await resolve();
    const preview = await engine.preview(app.target, signal);
    signal?.throwIfAborted();
    const details = {
      available: preview.available,
      fields: preview.fields.map((field) => field.kind),
      gestures: preview.gestures,
      attempts: preview.gestures.length * 2,
      readCandidates: preview.reads.length,
      blocked: preview.blocked,
      canWrite: config.allowWrites,
      canReadSqlite: config.allowSqlite,
    };
    if (!preview.available) return { ...details, reason: preview.reason };
    if (!preview.command) throw new LocalError('engine-error');
    const issued = await createPlan(config, app.target, fingerprint(app, preview));
    return { ...details, ...issued };
  }

  async function start(planId: string, signal?: AbortSignal) {
    if (!config.allowWrites) throw new LocalError('writes-disabled');
    const id = token(planId, 'plan'),
      runId = 'run_' + id;
    const plan = await readPlan(config, id, 'plan');
    const files = storagePath(config, id);
    if (await reserved(files.claim)) return status(runId, files, plan);
    assertUnexpired(plan);
    const app = await resolve(plan);
    const preview = await engine.preview(app.target, signal);
    if (await reserved(files.claim)) return status(runId, files, plan);
    if (!preview.available || !preview.command || plan.form !== fingerprint(app, preview))
      throw new LocalError('plan-changed');
    await assertScope(config);
    assertUnexpired(plan);
    signal?.throwIfAborted();
    if (!(await reserve(files.claim))) return status(runId, files, plan);
    try {
      signal?.throwIfAborted();
      const started = Date.now();
      const pid = await engine.launch(app.target, preview.gestures, files, preview.command);
      await writeNew(join(files.claim, 'owner.json'), { pid, started });
      return { runId, status: 'running' as const };
    } catch {
      // Never undo a reservation, even if we lost the worker or its response.
      await writeNew(join(files.claim, 'owner.json'), { pid: 0, started: Date.now() }).catch(() => {});
      return { runId, status: 'uncertain' as const };
    }
  }

  async function get(runId: string) {
    const id = token(runId, 'run');
    const plan = await readPlan(config, id, 'run');
    return status(runId, storagePath(config, id), plan);
  }

  async function recheck(runId: string, sqlite = false, signal?: AbortSignal) {
    if (sqlite && (!config.project || !config.allowSqlite)) throw new LocalError('sqlite-disabled');
    const id = token(runId, 'run');
    const plan = await readPlan(config, id, 'run');
    const files = storagePath(config, id);
    const result = await status(runId, files, plan);
    if (result.status !== 'completed') throw new LocalError('not-ready');
    if (!(sqlite ? result.summary.lookupMarkers : result.summary.checkpoints))
      throw new LocalError('no-markers');
    const app = await resolve(plan);
    signal?.throwIfAborted();
    const summary = await engine.recheck(app.target, files, sqlite, signal);
    return { runId, status: 'completed' as const, sqlite, summary };
  }

  return { plan, start, get, recheck };
}
