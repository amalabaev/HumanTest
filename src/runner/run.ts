import { setTimeout as rest } from 'node:timers/promises';
import type { Browser } from 'playwright';
import { optionsFor } from '../core/rules';
import { blankEvidence, Observations, summarize, type Evaluation } from '../core/decision';
import type {
  AuditReport,
  Entry,
  Evidence,
  GestureResult,
  Language,
  Reason,
  Run,
  RunOptions,
  Trial,
  Verdict,
} from '../core/types';
import { VERSION } from '../core/types';
import { commandTag, fillForm, submitForm } from '../form';
import type { ExpectedField, FormPlan, Gesture } from '../form/types';
import { Guard } from './guard';
import { Journal } from './journal';
import { Reader, readTimeout } from './read';
import { checkAbort, prepare, newContext } from './session';
import { recheck } from './recheck';
import { readBrowserStore } from '../evidence/browser-store';
import { matchSample } from '../evidence/match';
import {
  captureProbe,
  canRevisit,
  isVisibleResult,
  makeCheckpoint,
  retainIntent,
  type CheckpointProbe,
} from '../core/checkpoint';
import { DatabaseProbe } from './database';

function completeRead(e?: Evaluation) {
  const top = e?.best;
  return (
    !!top &&
    !e?.conflict &&
    !e?.transient &&
    !top.sample.stale &&
    top.match.enumerable &&
    !top.match.unobserved.length &&
    ['match', 'different', 'multiple'].includes(top.match.finding)
  );
}

function gesturePermitted(plan: FormPlan, gesture: Gesture): boolean {
  switch (gesture) {
    case 'enter-field':
      return plan.enterIndex !== null;
    case 'enter-button':
      return plan.buttonEnter;
    case 'type':
      return plan.typeIndex !== null;
    default:
      return true;
  }
}

export interface PlanSummary {
  available: boolean;
  database?: true;
  entry?: Entry;
  reason?: Reason;
  detail?: Trial['detail'];
  fields: { kind: string; distinctive: boolean }[];
  gestures: Gesture[];
  reads: { channel: string; origin: string; linked: boolean }[];
  blocked: number;
}

/** Preview may reveal one explicit create dialog. No typing, form submission or test POST. */
export async function preview(browser: Browser, supplied: RunOptions): Promise<PlanSummary> {
  const options = optionsFor(supplied.target, supplied);
  const gate = new Guard(options.target, options.apiOrigin);
  const context = await newContext(browser);
  const journal = new Journal(gate, options.projectReads);
  try {
    const { discovery, entry, token } = await prepare(options, context, gate, journal);
    await journal.drain();
    const output: PlanSummary = {
      available: false,
      entry,
      fields: [],
      gestures: [],
      blocked: gate.blocked,
      reads: journal.targets().map(({ channel, origin, linked }) => ({ channel, origin, linked })),
    };
    if (!discovery.ok) return { ...output, reason: discovery.reason, detail: discovery.detail };
    const { plan } = discovery;
    if (plan.editing || !(await gate.validButton(plan.button)))
      return { ...output, reason: 'sensitive-action', detail: plan.editing ? 'editing' : 'external-target' };
    if (!plan.fields.some((f) => f.distinctive && !f.confirmation))
      return { ...output, reason: 'no-identifier' };
    if (options.database) {
      output.database = true;
      const probe = new DatabaseProbe(
        options.database,
        plan.fields.filter((f) => !f.confirmation),
        token,
      );
      const reason = probe.begin();
      if (reason) return { ...output, reason };
    }
    // Private child-to-parent channel only. Command identities are neither
    // CLI output nor part of a plan, report or checkpoint shared with clients.
    if (process.env.HUMANTEST_MCP_COMMAND === 'preview' && process.send) process.send(await commandTag(plan));
    return {
      ...output,
      available: true,
      fields: plan.fields.map((f) => ({ kind: f.kind, distinctive: f.distinctive })),
      gestures: options.gestures.filter((g) => gesturePermitted(plan, g)),
    };
  } catch (e) {
    checkAbort(options.signal);
    return {
      available: false,
      reason: 'navigation',
      fields: [],
      gestures: [],
      reads: [],
      blocked: gate.blocked,
    };
  } finally {
    gate.stop();
    await context.close().catch(() => {});
  }
}

export async function runTrial(
  browser: Browser,
  options: RunOptions,
  gesture: Gesture,
  repeat: number,
): Promise<Trial> {
  const start = Date.now();
  const gate = new Guard(options.target, options.apiOrigin);
  const journal = new Journal(gate, options.projectReads);
  const context = await newContext(browser);
  const stop = () => {
    gate.stop();
    void context.close().catch(() => {});
  };
  options.signal?.addEventListener('abort', stop, { once: true });
  let reader: Reader | undefined,
    didAct = false;
  let database: DatabaseProbe | undefined;
  let evalResult: Evaluation | undefined;
  let fields: ExpectedField[] = [];
  let entry: Entry | undefined;
  let unchecked: number | undefined;
  let observedSince = 0;
  const complete = (
    outcome: Verdict,
    reasons: Reason[],
    evidence: Evidence = blankEvidence(fields, journal.signals.submissions),
    firstSeenMs: number | null = null,
  ): Trial => ({
    gesture,
    repeat,
    entry,
    unchecked,
    transmission: journal.transmission,
    outcome,
    reasons,
    evidence,
    signals: journal.signals,
    ...(database ? { database: database.summary(evalResult) } : {}),
    elapsedMs: Date.now() - start,
    firstSeenMs,
    observedMs: observedSince ? Date.now() - observedSince : 0,
  });
  try {
    checkAbort(options.signal);
    const prepared = await prepare(options, context, gate, journal);
    const { page, discovery, token } = prepared;
    entry = prepared.entry;
    if (!discovery.ok) return { ...complete('skipped', [discovery.reason]), detail: discovery.detail };
    const { plan } = discovery;
    // The app can change after the final preview or between two attempts.
    // Check the original command before arming writes, including autosave.
    const expected = process.env.HUMANTEST_MCP_COMMAND;
    if (expected !== undefined && expected !== (await commandTag(plan)))
      return complete('skipped', ['changed-form']);
    fields = plan.fields
      .filter((f) => !f.confirmation)
      .map(({ key, kind, aliases, controlLabel, value, displayValues, distinctive }) => ({
        key,
        kind,
        aliases,
        controlLabel,
        value,
        displayValues,
        distinctive,
      }));
    if (plan.editing || !(await gate.validButton(plan.button)))
      return {
        ...complete('skipped', ['sensitive-action']),
        detail: plan.editing ? ('editing' as const) : ('external-target' as const),
      };
    if (!gesturePermitted(plan, gesture)) return complete('skipped', ['ambiguous-gesture']);

    // The token remains private. A single-field form can instead have a
    // format-specific unique value such as a phone number.
    if (!fields.some((f) => f.distinctive)) return complete('skipped', ['no-identifier']);
    if (options.database) {
      database = new DatabaseProbe(options.database, fields, token);
      const unavailable = database.begin();
      if (unavailable) return complete('skipped', [unavailable]);
    }
    reader = new Reader(page, journal, gate.scope);
    await journal.drain(180);
    await reader.before();
    const observations = new Observations(fields, token, journal.baseline);
    checkAbort(options.signal);
    journal.arm(token, fields);
    gate.arm(token, fields);
    didAct = true;
    const fill = await fillForm(plan, gesture);
    if (!fill.ok) return complete(journal.writeCount ? 'inconclusive' : 'skipped', [fill.reason]);
    // Separate form validation from an automatic draft written during typing.
    // A click on an inert button must not get credit for that earlier save.
    const priorStorage = await readBrowserStore(page).catch(() => []);
    const savedWhileTyping = priorStorage.some(
      (sample) =>
        sample.source !== 'session-storage' &&
        matchSample(sample, { fields, token, before: journal.baseline.get(sample.key) }).count > 0,
    );
    const storedBeforeSubmit = !!database?.snapshot();
    const earlyWrites = journal.writeCount;
    if (!(await gate.validButton(plan.button))) return complete('inconclusive', ['changed-form']);
    const activated = await submitForm(plan, gesture);
    unchecked = plan.unchecked || undefined;
    if (!activated.ok) return complete(journal.writeCount ? 'inconclusive' : 'skipped', [activated.reason]);
    observedSince = Date.now();
    const until = observedSince + options.observationMs;
    const requestLimit = readTimeout(options.observationMs);
    let round = 0;
    let settled = false;
    let recentRead = 0;
    let lastChance: number | undefined;
    do {
      checkAbort(options.signal);
      const ms = until - Date.now();
      if (ms < 95 && round > 0 && lastChance === undefined) break;
      const extended = options.fullWindow || journal.deferred;
      const reliable =
        !journal.pending &&
        !database?.reason &&
        completeRead(evalResult) &&
        (!journal.hasRelatedWrite ||
          !['local-storage', 'indexed-db', 'session-storage'].includes(evalResult!.best!.sample.source));
      // A visible record can still disappear, be changed or be duplicated
      // asynchronously. Space positive probes across the window instead of
      // polling every page repeatedly. Keep time for a final independent GET.
      const longRead = options.observationMs > 3200 && recentRead > 400;
      const reserve = Math.max(
        Math.min(95, Math.max(70, Math.floor(options.observationMs / 8))),
        longRead
          ? Math.min(requestLimit + 80, recentRead + 80)
          : Math.min(1150, Math.floor(options.observationMs / 3), recentRead + 50),
      );
      const elapsed = Date.now() - observedSince;
      // Centre a slow read around the midpoint. If three such reads cannot
      // fit, favour two complete observations over a truncated last one.
      const midpoint =
        longRead && 3 * recentRead + 230 > options.observationMs
          ? 0
          : Math.floor((options.observationMs - (longRead ? recentRead : 0)) * 0.5);
      const gap = extended
        ? elapsed < midpoint - 100
          ? midpoint - elapsed
          : Math.max(90, ms - reserve)
        : Math.max(
            90,
            options.settleMs +
              12 -
              (Date.now() - Math.max(observations.changedAt, journal.lastMutationAt, journal.lastNavigationAt)),
          );
      const nextDelay = reliable
        ? gap
        : [35, 110, 210, 350, 500, 700, 900, 1150, 1400, 1800, 2400, 3000][Math.min(round, 11)];
      await rest(lastChance ?? Math.max(1, Math.min(ms - reserve, nextDelay)));
      const finalRead = lastChance !== undefined;
      lastChance = undefined;
      await journal.drain(75);
      const readStarted = Date.now();
      // A pair of fast reads leaves only ~95 ms for the last scheduled probe.
      // Give that probe a bounded response budget under load. Never replace a
      // missing or changed result with the earlier match, or schedule a retry.
      const minimumRead =
        extended && reliable && round >= 2 ? Math.min(240, Math.floor(options.observationMs / 4)) : 60;
      const samples = await reader.snapshot(Math.max(minimumRead, until - readStarted), round, requestLimit);
      const persisted = database?.snapshot();
      if (persisted) samples.push(persisted);
      recentRead = Date.now() - readStarted;
      evalResult = observations.push(samples, journal.replyIds, Date.now());
      round++;
      const quiet =
        Date.now() -
        Math.max(observedSince, journal.lastMutationAt, journal.lastNavigationAt, observations.changedAt);
      const evidence = evalResult.best;
      if (quiet >= options.settleMs && !journal.pending && !evalResult.transient && round >= 2) {
        settled = true;
        // Absence, unstable data and incomplete projections get the entire window.
        if (
          !extended &&
          evidence &&
          !database?.reason &&
          completeRead(evalResult) &&
          evidence.stableReads >= 2 &&
          (!journal.hasRelatedWrite ||
            !['local-storage', 'indexed-db', 'session-storage'].includes(evidence.sample.source)) &&
          !evalResult.conflict
        )
          break;
        if (!extended && journal.signals.rejected > 0 && journal.signals.accepted === 0) break;
      } else settled = false;
      // A previous slow GET may have reserved much more time than the next
      // one needs. Give a newly changed result room to settle before stopping.
      const timeLeft = until - Date.now();
      if (finalRead) break;
      if (timeLeft <= Math.min(125, reserve + 12)) {
        // A slow midpoint read may have exposed a change less than one quiet
        // period ago. If there is still time, place a final independent read
        // just beyond that period, without lowering the stability threshold.
        const needed = Math.max(1, options.settleMs - quiet + 8);
        if (
          !settled &&
          evidence &&
          evidence.stableReads >= 2 &&
          !journal.pending &&
          !evalResult.conflict &&
          timeLeft >= needed + 62
        )
          lastChance = needed;
        else break;
      }
    } while (Date.now() < until);
    checkAbort(options.signal);
    if (!evalResult) return complete('inconclusive', ['deadline']);
    const decision = observations.decide(evalResult, journal.signals, {
      overflow: gate.overflow,
      blockedWrite: gate.forbidden,
      incomplete: journal.pending,
      failedRead: reader.unavailable,
      active: !settled && !!evalResult.best,
    });
    const firstSeenMs =
      observations.firstSeenAt == null ? null : Math.max(0, observations.firstSeenAt - observedSince);
    const local = ['local-storage', 'indexed-db'].includes(decision.evidence.level);
    if (database?.reason) {
      if (['confirmed', 'extra-signals'].includes(decision.outcome)) {
        return complete('observed', [database.reason, ...decision.reasons], decision.evidence, firstSeenMs);
      }
      decision.reasons.push(database.reason);
    }
    if (
      (storedBeforeSubmit ||
        (local && savedWhileTyping) ||
        (earlyWrites && journal.writeCount === earlyWrites)) &&
      ['confirmed', 'extra-signals', 'wrong-value', 'duplicate'].includes(decision.outcome)
    )
      return complete('observed', ['before-submit'], decision.evidence, firstSeenMs);
    if (unchecked && ['confirmed', 'extra-signals'].includes(decision.outcome))
      return complete('observed', ['unchecked-fields', ...decision.reasons], decision.evidence, firstSeenMs);
    const result = complete(decision.outcome, decision.reasons, decision.evidence, firstSeenMs);
    // Distinguish an exact, newly visible record from proof of an insert.
    // A count delta avoids reading any unrelated primary keys or contents.
    const growth = result.database?.growth;
    if (growth && growth !== 'one' && ['confirmed', 'extra-signals'].includes(result.outcome)) {
      result.outcome = 'observed';
      result.reasons = [growth === 'none' ? 'sqlite-no-growth' : 'sqlite-extra-rows', ...result.reasons];
    }
    // A submission failure and a stable independent record can coexist.
    // Never turn it into a pass or encourage another write to find out.
    if (
      result.outcome === 'inconclusive' &&
      result.reasons.includes('disagreement') &&
      (result.signals.failed || result.signals.rejected) &&
      result.signals.writes === 1 &&
      !database?.reason &&
      !local &&
      !unchecked &&
      !earlyWrites &&
      !storedBeforeSubmit &&
      settled &&
      !journal.pending &&
      completeRead(evalResult) &&
      result.evidence.finding === 'match' &&
      result.evidence.count === 1 &&
      result.evidence.stableReads >= 2 &&
      ['token', 'distinctive-value'].includes(result.evidence.basis) &&
      !evalResult.best?.sample.auxiliary &&
      result.evidence.fields.length > 0 &&
      result.evidence.fields.every((f) => f.state === 'equal')
    ) {
      result.retryRisk = true;
    }
    if (local && evalResult.best && ['confirmed', 'extra-signals'].includes(result.outcome)) {
      // pagehide handlers can clear or change storage. Never credit a value
      // that existed only while the form was alive. Keep server claims separate.
      gate.stop();
      const previous = evalResult.best;
      let later: Evaluation | undefined;
      if (await reader.leaveForm()) {
        for (let i = 0; i < 2; i++) {
          checkAbort(options.signal);
          await rest(i ? 120 : 40);
          const snapshots = await reader.storedAfterExit(previous.sample.key);
          later = observations.push(snapshots, [], Date.now());
        }
      }
      if (later?.best && later.best.stableReads === previous.stableReads + 2 && !later.conflict) {
        result.afterExit = 'verified';
      } else if (
        later?.best &&
        later.best.stableReads >= 2 &&
        ['different', 'multiple'].includes(later.best.match.finding) &&
        !later.conflict
      ) {
        const after = observations.decide(later, result.signals, {
          overflow: false,
          blockedWrite: false,
          incomplete: false,
          failedRead: false,
          active: false,
        });
        result.afterExit = 'changed';
        result.outcome = after.outcome;
        result.evidence = after.evidence;
        result.reasons = ['late-change', ...after.reasons];
      } else {
        result.afterExit = later?.best ? 'changed' : 'unavailable';
        result.outcome = 'observed';
        result.reasons = [later?.best ? 'late-change' : 'unreadable', ...result.reasons];
      }
      result.elapsedMs = Date.now() - start;
    }
    if (options.capture) captureProbe(result, evalResult.best, token, fields, options);
    if (options.retain) retainIntent(result, token, fields, options);
    return result;
  } catch (error) {
    checkAbort(options.signal);
    if (process.env.HUMANTEST_DEBUG === '1')
      console.error('Trial error', error instanceof Error ? error.name : 'Error');
    return complete('inconclusive', [didAct ? 'transient-error' : 'navigation']);
  } finally {
    options.signal?.removeEventListener('abort', stop);
    gate.stop();
    await reader?.close();
    await context.close().catch(() => {});
  }
}

export interface Progress {
  (event: { step: number; total: number; trial: Trial }): void;
}
export function runStatus(results: GestureResult[]): Run['status'] {
  if (results.some((r) => r.severity === 'fail')) return 'issues';
  if (!results.length || results.some((r) => ['skip', 'unknown'].includes(r.severity))) return 'partial';
  return 'pass';
}

/** Check earlier records after later creates. Keep this stage separate from
 * the initial gesture verdicts. A clean browser may lose session-bound views,
 * even when the server itself kept the data. No private checkpoint is written
 * unless the CLI explicitly asked for one. */
async function verifySeries(
  browser: Browser,
  options: RunOptions,
  results: GestureResult[],
  probes: CheckpointProbe[],
): Promise<Run['followUp']> {
  if (!options.fullWindow) return;
  const trials = results.flatMap((g) => g.trials);
  const attempts = trials.filter(canRevisit).length;
  if (attempts < 2) return;
  const started = Date.now();
  const empty: NonNullable<Run['followUp']> = {
    attempts,
    reads: 0,
    elapsedMs: 0,
    status: 'partial',
    results: [],
  };
  if (
    !probes.length ||
    trials.some((t) =>
      t.reasons.some((r) =>
        ['blocked-origin', 'too-many-requests', 'sensitive-action', 'navigation'].includes(r),
      ),
    )
  )
    return empty;
  try {
    const checkpoint = makeCheckpoint(options.target, new Date().toISOString(), attempts, probes);
    const later = await recheck(browser, options, checkpoint, 'en');
    const { reads, elapsedMs, results: rows } = later;
    const issue = rows.some((r) => ['changed', 'multiple', 'other-identity'].includes(r.outcome));
    const missing = rows.some((r) => r.outcome === 'missing' && r.initial !== 'unseen');
    // If every prior HTTP result disappears, isolation by session alone
    // could explain it. A single confirmed loss of visibility among other
    // visible markers in that same collection deserves its own warning.
    const mixed = rows.some(
      (r, i) =>
        r.outcome === 'missing' &&
        r.initial !== 'unseen' &&
        rows.some(
          (s, j) =>
            isVisibleResult(s) &&
            probes[i].origin === probes[j].origin &&
            probes[i].path === probes[j].path &&
            probes[i].branch === probes[j].branch &&
            probes[i].queryTag === probes[j].queryTag,
        ),
    );
    const status =
      issue || (missing && (options.database || mixed))
        ? 'issues'
        : missing || later.status !== 'pass'
          ? 'partial'
          : 'pass';
    return { attempts, reads, elapsedMs, results: rows, status };
  } catch {
    checkAbort(options.signal);
    return { ...empty, elapsedMs: Date.now() - started };
  }
}

export async function audit(browser: Browser, supplied: RunOptions, progress?: Progress): Promise<Run> {
  const options = optionsFor(supplied.target, supplied);
  const probes: CheckpointProbe[] = [];
  if (options.fullWindow) {
    const save = options.capture;
    options.capture = (p) => {
      probes.push({ ...p, identities: [...p.identities] });
      save?.(p);
    };
  }
  const started = Date.now(),
    results: GestureResult[] = [];
  let step = 0;
  const total = options.repetitions * options.gestures.length;
  const changed = (trial: Trial) =>
    process.env.HUMANTEST_MCP_COMMAND !== undefined &&
    (trial.outcome === 'skipped' ||
      trial.reasons.includes('changed-form') ||
      trial.reasons.includes('sensitive-action'));
  for (const gesture of options.gestures) {
    const trials: Trial[] = [];
    for (let i = 1; i <= options.repetitions; i++) {
      checkAbort(options.signal);
      const trial = await runTrial(browser, options, gesture, i);
      if (
        gesture !== 'click' &&
        results[0]?.outcome === 'confirmed' &&
        trial.outcome === 'inconclusive' &&
        trial.reasons.includes('no-write') &&
        !trial.signals.submissions &&
        !trial.signals.blocked
      )
        trial.reasons = ['no-gesture-effect'];
      trials.push(trial);
      progress?.({ step: ++step, total, trial });
      if (
        trial.outcome === 'skipped' ||
        changed(trial) ||
        trial.reasons.some((r) => ['blocked-origin', 'too-many-requests', 'navigation'].includes(r))
      )
        break;
    }
    const record = summarize(gesture, trials);
    results.push(record);
    const last = trials.at(-1)!;
    if (
      changed(last) ||
      last.reasons.some((r) =>
        ['blocked-origin', 'too-many-requests', 'navigation', 'sensitive-action'].includes(r),
      ) ||
      (gesture === 'click' && (record.outcome === 'skipped' || record.outcome === 'rejected'))
    )
      break;
  }
  const followUp = await verifySeries(browser, options, results, probes);
  const initial = runStatus(results);
  const status =
    initial === 'issues' || followUp?.status === 'issues'
      ? 'issues'
      : initial === 'partial' || followUp?.status === 'partial'
        ? 'partial'
        : 'pass';
  return {
    label: 'local',
    kind: 'local',
    results,
    status,
    elapsedMs: Date.now() - started,
    ...(followUp ? { followUp } : {}),
  };
}

export function buildReport(
  browser: Browser,
  runs: Run[],
  settings: RunOptions,
  language: Language,
  started: number,
): AuditReport {
  return {
    schema: 'humantest/v1',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    language,
    chromium: browser.version(),
    elapsedMs: Date.now() - started,
    settings: {
      gestures: settings.gestures,
      repetitions: settings.repetitions,
      observationMs: settings.observationMs,
      settleMs: settings.settleMs,
      fullWindow: !!settings.fullWindow,
    },
    runs,
  };
}
