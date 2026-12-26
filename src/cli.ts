import { once } from 'node:events';
import { join } from 'node:path';
import { startDemo, type DemoId } from '../demo/apps';
import { optionsFor, HumanTestError } from './core/rules';
import type { Language, Run } from './core/types';
import { VERSION } from './core/types';
import { audit, buildReport, preview, type Progress } from './runner/run';
import { renderText, renderRecheckText, renderRecheckHtml } from './report';
import { recheck } from './runner/recheck';
import { runRestartLab, saveRestartLab, restartText } from './cli/restart';
import { restartHtml } from './report/restart';
import { makeCheckpoint, decodeCheckpoint, type CheckpointProbe, type LookupMarker } from './core/checkpoint';
import { french, english, lookup, gestures, verdicts } from './report/labels';
import { inspectSpec, renderVariant, SpecError, type Gesture as Variant } from './spec';
import { parse, type CLIArgs } from './cli/args';
import { explainPlan, help, errorMessage } from './cli/messages';
import { doctor, openBrowser } from './cli/runtime';
import { buildSummary, buildRecheckSummary } from './cli/summary';
import { project, readSpec, resolveInput, databaseFor } from './cli/target';
import { discoverTestDatabase } from './discovery/database';
import { newFile, newFolder, saveReport, readCheckpoint, saveCheckpoint } from './cli/output';
import { review } from './cli/review';
import { ReviewInputError } from './review/codec';

export {
  optionsFor,
  audit,
  buildReport,
  preview,
  openBrowser,
  inspectSpec,
  renderVariant,
  recheck,
  makeCheckpoint,
  decodeCheckpoint,
  VERSION,
};
export { discoverProject } from './discovery';
export { buildSummary, buildRecheckSummary };
export { discoverTestDatabase };
export { resolveInput };
export { renderHtml, renderText, renderRecheckHtml, renderRecheckText } from './report';
export {
  projectReport,
  parseEvidence,
  parseJson,
  MAX_REPORT_BYTES,
  MAX_EVIDENCE_BYTES,
  ReviewInputError,
} from './review/codec';
export { auditEvidence, compareEvidence } from './review/analyze';
export { renderReviewHtml, renderReviewText } from './review/render';

function line(value: unknown) {
  process.stdout.write((typeof value === 'string' ? value : JSON.stringify(value, null, 2)) + '\n');
}
const status = (s: string) => process.stderr.write(s + '\n');
const pathText = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, '?');
async function variant(args: CLIArgs) {
  const { value, v, selection, lang } = args;
  if (!/\.[cm]?[tj]sx?$/i.test(v.out!)) throw new HumanTestError('variant');
  const source = await readSpec(value!);
  let index = selection.testIndex;
  if (index === undefined) {
    const supported = inspectSpec(source).filter((s) => s.variants.includes(v.gesture as Variant));
    if (supported.length !== 1) throw new HumanTestError(supported.length ? 'ambiguous-spec' : 'no-scenario');
    index = supported[0].index;
  }
  const text = renderVariant(source, index, v.gesture as Variant);
  const file = await newFile(v.out!, text);
  const t = lang === 'fr' ? french : english;
  line(
    v.json
      ? { ok: true, index, gesture: v.gesture }
      : t('Copie complète du test à relire avant utilisation', 'Full test copy for review') +
          '  ' +
          pathText(file),
  );
  return 0;
}
async function serve(id: DemoId, args: CLIArgs, signal: AbortSignal) {
  const app = await startDemo(id);
  const t = args.lang === 'fr' ? french : english;
  try {
    line(
      args.v.json
        ? { demo: id, url: app.url, testProject: app.testProject }
        : 'HumanTest · ' +
            id +
            '   ' +
            app.url +
            '   ' +
            t('Ctrl+C pour arrêter', 'Ctrl+C to stop') +
            (app.testProject ? '\n--sqlite --project "' + pathText(app.testProject) + '"' : ''),
    );
    if (!signal.aborted) await once(signal, 'abort');
  } finally {
    await app.close();
  }
  return 0;
}
async function run(args: CLIArgs, signal: AbortSignal) {
  const { v, value, lang, command, ids, settings, selection } = args;
  const t = lang === 'fr' ? french : english;
  const log = (s: string) => {
    if (!v.quiet && !v.json) status(s);
  };
  const started = Date.now();
  switch (command) {
    case 'version':
      line(v.json ? { version: VERSION } : VERSION);
      return 0;
    case 'help':
      line(v.json ? { help: help(lang) } : help(lang));
      return 0;
    case 'doctor':
    case 'setup': {
      const result = await doctor(command === 'setup', v.offline, v.json || v.quiet);
      line(
        v.json
          ? result
          : 'HumanTest ' +
              result.version +
              '   Node ' +
              result.node +
              '   Playwright ' +
              result.playwright +
              '   Chromium ' +
              result.chromium +
              '   ✓',
      );
      return 0;
    }
    case 'inspect': {
      const hints = await project(value || '.');
      line(hints);
      return 0;
    }
    case 'spec': {
      const tests = inspectSpec(await readSpec(value!));
      line(tests);
      return tests.some((s) => s.variants.length) ? 0 : 2;
    }
    case 'variant':
      return variant(args);
    case 'export':
    case 'audit':
    case 'compare': {
      const result = await review(args);
      if (result.output !== undefined) line(result.output);
      if (result.file) {
        const label =
          command === 'export'
            ? t('Export à vérifier avant partage', 'Check before sharing')
            : t('Bilan', 'Review');
        log(label + '  ' + pathText(result.file));
      }
      return result.exitCode;
    }
    case 'serve':
      return serve(ids[0], args, signal);
  }
  const demo = command === 'demo';
  const { target, projectReads } = demo
    ? { target: 'http://127.0.0.1/', projectReads: [] }
    : await resolveInput(value || '.', selection);
  const saved: CheckpointProbe[] = [];
  const markers: LookupMarker[] = [];
  const database = v.sqlite ? await databaseFor(value || '.', selection) : undefined;
  const opts = optionsFor(target, {
    ...settings,
    projectReads,
    database,
    signal,
    capture: v.checkpoint ? (probe) => saved.push(probe) : undefined,
    retain: v.checkpoint && !database ? (marker) => markers.push(marker) : undefined,
  });
  const from = command === 'recheck' ? await readCheckpoint(v.from!) : undefined;
  const browser = await openBrowser();
  const close = () => void browser.close().catch(() => {});
  signal.addEventListener('abort', close, { once: true });
  const runs: Run[] = [];
  try {
    if (signal.aborted) throw new HumanTestError('cancelled');
    if (command === 'plan') {
      const summary = await preview(browser, opts);
      line(v.json ? summary : explainPlan(summary, lang));
      return summary.available ? 0 : 2;
    }
    if (from) {
      const report = await recheck(browser, opts, from, lang);
      if (!v['no-save']) {
        const folder = await newFolder(v.out);
        await newFile(join(folder, 'recheck.json'), JSON.stringify(report, null, 2) + '\n');
        const html = await newFile(join(folder, 'recheck.html'), renderRecheckHtml(report));
        if (!v.quiet) status(t('Relecture', 'Readback') + '  ' + pathText(html));
      }
      line(
        v.summary ? JSON.stringify(buildRecheckSummary(report)) : v.json ? report : renderRecheckText(report),
      );
      return report.status === 'issues' ? 1 : report.status === 'partial' ? 2 : 0;
    }
    // Reserve a fresh output folder before creating any records.
    const dest = v['no-save'] ? undefined : await newFolder(v.out, v.proof);
    if (demo && value === 'restart') {
      log(
        t(
          'HumanTest · Vérification avant et après redémarrage de deux serveurs SQLite locaux',
          'HumanTest · Before and after restarting two local SQLite servers',
        ),
      );
      const experiment = await runRestartLab(browser, opts, lang);
      const file = dest ? await saveRestartLab(dest, experiment, restartHtml(experiment)) : undefined;
      line(v.json ? experiment : restartText(experiment));
      if (file && !v.quiet) status(t('Comparaison', 'Comparison') + '  ' + pathText(file));
      return experiment.ok ? 0 : 2;
    }
    const progress: Progress = ({ step, total, trial }) =>
      log(
        '  ' +
          step +
          '/' +
          total +
          '  ' +
          lookup(t, gestures, trial.gesture) +
          '  ·  ' +
          lookup(t, verdicts, trial.outcome) +
          '  (' +
          trial.elapsedMs +
          ' ms)',
      );
    if (demo) {
      for (const id of ids) {
        if (signal.aborted) throw new HumanTestError('cancelled');
        const app = await startDemo(id);
        try {
          log('HumanTest · ' + id);
          const database = app.testProject ? discoverTestDatabase(app.testProject) : undefined;
          const result = await audit(browser, { ...opts, target: app.url, database }, progress);
          runs.push({ ...result, kind: 'demo', label: id });
        } finally {
          await app.close();
        }
      }
    } else {
      log(
        t('HumanTest · Données synthétiques sur application locale', 'HumanTest · Synthetic data on local app'),
      );
      runs.push(await audit(browser, opts, progress));
    }
    const report = buildReport(browser, runs, opts, lang, started);
    const file = dest ? await saveReport(dest, report, v.proof ? opts : undefined) : undefined;
    if (dest && v.checkpoint) {
      const count = runs[0].results.reduce((sum, g) => sum + g.trials.length, 0);
      const privateFile = await saveCheckpoint(
        dest,
        makeCheckpoint(opts.target, report.generatedAt, count, saved, markers),
      );
      if (!v.quiet)
        status(
          t('Repères privés en local', 'Local private checkpoint') +
            '  ' +
            saved.length +
            '/' +
            count +
            (markers.length
              ? t('  ·  Marqueurs pour SQLite ', '  ·  SQLite lookup markers ') + markers.length + '/' + count
              : '') +
            '  ' +
            pathText(privateFile),
        );
    }
    line(
      v.summary
        ? JSON.stringify(
            buildSummary(
              report,
              v.checkpoint ? saved.length : undefined,
              v.checkpoint && !database ? markers.length : undefined,
            ),
          )
        : v.json
          ? report
          : renderText(report),
    );
    if (file && !v.quiet) status(t('Rapport', 'Report') + '  ' + pathText(file));
    if (file && v.proof && !v.quiet)
      status(
        t('Régression Node et Playwright', 'Node and Playwright regressions') +
          '  ' +
          pathText(dest!) +
          '  ·  regression.cjs, regression.spec.cjs',
      );
    if (demo) return 0;
    return runs[0].status === 'issues' ? 1 : runs[0].status === 'partial' ? 2 : 0;
  } finally {
    signal.removeEventListener('abort', close);
    await browser.close().catch(() => {});
  }
}

export async function main(argv = process.argv.slice(2)) {
  // A parser error can occur before args.lang is available.
  let lang: Language = argv.some((arg, i) => arg === '--lang=fr' || (arg === '--lang' && argv[i + 1] === 'fr'))
    ? 'fr'
    : 'en';
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const args = parse(argv);
    lang = args.lang;
    return await run(args, stop.signal);
  } catch (e) {
    const code = stop.signal.aborted
      ? 'cancelled'
      : e instanceof HumanTestError || e instanceof SpecError || e instanceof ReviewInputError
        ? e.code
        : 'internal';
    const message = errorMessage(code, lang);
    if (argv.includes('--json') || argv.includes('--summary')) line({ ok: false, error: code, message });
    else status('HumanTest · ' + message + '  [' + code + ']');
    return code === 'cancelled' ? 130 : 3;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
if (require.main === module)
  void main().then((code) => {
    process.exitCode = code;
  });
