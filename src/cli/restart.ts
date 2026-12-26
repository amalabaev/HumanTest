import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { startShelf, type Storage } from '../../demo/restart';
import { audit, buildReport } from '../runner/run';
import { recheck } from '../runner/recheck';
import { makeCheckpoint, type CheckpointProbe, type RecheckReport } from '../core/checkpoint';
import { optionsFor, HumanTestError } from '../core/rules';
import { VERSION, type AuditReport, type Language, type RunOptions } from '../core/types';
import { renderHtml, renderRecheckHtml } from '../report';
import { newFile } from './output';

type Stats = { visible: number; disk: number; writes: number; postAttempts: number };
interface RestartCase {
  storage: Storage;
  initial: AuditReport;
  after: RecheckReport;
  beforeStop: Stats;
  reopened: Stats;
  differentProcess: boolean;
  expected: boolean;
}
export interface RestartLab {
  schema: 'humantest/restart-demo-v1';
  version: string;
  language: Language;
  ok: boolean;
  cases: RestartCase[];
  elapsedMs: number;
}
async function exercise(
  browser: Browser,
  storage: Storage,
  settings: RunOptions,
  language: Language,
): Promise<RestartCase> {
  const dir = await mkdtemp(join(tmpdir(), 'ht-durability-'));
  try {
    const probes: CheckpointProbe[] = [];
    const original = await startShelf(dir, storage, 'create');
    const started = Date.now();
    let initial: AuditReport;
    try {
      const options = optionsFor(original.url, { ...settings, capture: (p) => probes.push(p) });
      const run = await audit(browser, options);
      initial = buildReport(browser, [run], options, language, started);
    } finally {
      await original.close();
    }
    const beforeStop = await original.close();
    const count = initial.runs[0].results.reduce((n, g) => n + g.trials.length, 0);
    const saved = makeCheckpoint(original.url, initial.generatedAt, count, probes);
    if (!probes.length) throw new HumanTestError('empty-checkpoint');
    const cold = await startShelf(dir, storage, 'read');
    let after: RecheckReport;
    try {
      after = await recheck(browser, optionsFor(cold.url, settings), saved, language);
    } finally {
      await cold.close();
    }
    const reopened = await cold.close();
    const differentProcess = original.pid !== cold.pid;
    const wanted = settings.repetitions * settings.gestures.length;
    const expected =
      differentProcess &&
      initial.runs[0].status === 'pass' &&
      count === wanted &&
      beforeStop.postAttempts === wanted &&
      beforeStop.writes === wanted &&
      beforeStop.visible === wanted + 1 &&
      reopened.visible === (storage === 'disk' ? wanted + 1 : 1) &&
      reopened.visible === reopened.disk &&
      reopened.postAttempts === 0 &&
      after.results.length === wanted &&
      after.results.every((r) =>
        storage === 'disk' ? r.outcome === 'found' && r.sameIdentity : r.outcome === 'missing',
      );
    return { storage, initial, after, differentProcess, beforeStop, reopened, expected };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}
export async function runRestartLab(browser: Browser, settings: RunOptions, language: Language) {
  const cases: RestartCase[] = [];
  const started = Date.now();
  for (const storage of ['disk', 'temporary'] as const)
    cases.push(await exercise(browser, storage, settings, language));
  const report: RestartLab = {
    schema: 'humantest/restart-demo-v1',
    version: VERSION,
    language,
    ok: cases.every((c) => c.expected),
    cases,
    elapsedMs: Date.now() - started,
  };
  return report;
}
export function restartText(report: RestartLab) {
  const fr = report.language === 'fr';
  return [
    'HumanTest  ' +
      VERSION +
      '   ·   SQLite   ·   ' +
      (fr ? 'Démonstration de redémarrage' : 'Restart demonstration'),
    '',
    ...report.cases.map((c) => {
      const name = c.storage === 'disk' ? (fr ? 'Sur disque' : 'On disk') : fr ? 'Temporaire' : 'Temporary';
      const rows = c.after.results;
      const found = rows.filter((r) => r.outcome === 'found').length;
      return (
        name.padEnd(16) +
        (fr ? 'Après relance  ' : 'After restart  ') +
        found +
        '/' +
        rows.length +
        (fr ? ' retrouvées   ·   ' : ' found   ·   ') +
        c.reopened.postAttempts +
        (fr ? ' envoi' : ' submissions')
      );
    }),
    '',
    report.ok
      ? fr
        ? 'Comportement attendu des deux bases vérifié.'
        : 'Both stores behaved as expected.'
      : fr
        ? 'Résultat inattendu. Vérifier les rapports.'
        : 'Unexpected behavior. Inspect both reports.',
  ].join('\n');
}
export async function saveRestartLab(folder: string, report: RestartLab, html: string) {
  await newFile(join(folder, 'restart.json'), JSON.stringify(report, null, 2) + '\n');
  for (const c of report.cases) {
    await newFile(join(folder, c.storage + '-before.html'), renderHtml(c.initial));
    await newFile(join(folder, c.storage + '-after.html'), renderRecheckHtml(c.after));
  }
  return newFile(join(folder, 'index.html'), html);
}
