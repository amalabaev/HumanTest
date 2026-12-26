import { constants as fsflag } from 'node:fs';
import { access, copyFile, lstat, mkdir, open, writeFile } from 'node:fs/promises';
import { decodeCheckpoint, type Checkpoint } from '../core/checkpoint';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HumanTestError } from '../core/rules';
import type { AuditReport, Evidence, RunOptions } from '../core/types';
import { renderHtml } from '../report';

function destinationError(e: unknown): never {
  throw new HumanTestError((e as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'output-exists' : 'output-failed');
}
function fresh(p: string, text: string) {
  return writeFile(p, text, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}
const PRIVATE_FILE = 'checkpoint.private.json';
export async function readCheckpoint(path: string): Promise<Checkpoint> {
  try {
    const from = resolve(path);
    const file = (await lstat(from)).isDirectory() ? join(from, PRIVATE_FILE) : from;
    const meta = await lstat(file);
    if (!meta.isFile() || meta.size > 100_000) throw new HumanTestError('bad-checkpoint');
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(100_001);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return decodeCheckpoint(buffer.toString('utf8', 0, bytesRead));
    } finally {
      await handle.close();
    }
  } catch {
    throw new HumanTestError('bad-checkpoint');
  }
}
export async function saveCheckpoint(folder: string, checkpoint: Checkpoint) {
  await newFile(join(folder, '.gitignore'), 'checkpoint.private.json\n');
  return newFile(join(folder, PRIVATE_FILE), JSON.stringify(checkpoint, null, 2) + '\n');
}
export async function newFile(p: string, text: string) {
  try {
    const path = resolve(p);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    await fresh(path, text);
    return path;
  } catch (e) {
    return destinationError(e);
  }
}
export async function newFolder(out?: string, proof = false) {
  if (proof) {
    const notices = join(__dirname, 'THIRD-PARTY.txt');
    if (
      !__filename.endsWith('humantest.cjs') ||
      !(await access(notices).then(
        () => true,
        () => false,
      ))
    )
      throw new HumanTestError('proof-engine');
  }
  const folder = resolve(
    out ||
      join('.humantest', new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomBytes(3).toString('hex')),
  );
  try {
    await mkdir(dirname(folder), { recursive: true, mode: 0o700 });
    await mkdir(folder, { mode: 0o700 });
    return folder;
  } catch (e) {
    return destinationError(e);
  }
}

/** Never allow a disappearing server mutation to pass via browser storage. */
function requiresServer(report: AuditReport) {
  return report.runs[0].results.some((g) =>
    g.trials.some(
      (t) => t.signals.writes > 0 || ['rest', 'graphql', 'html', 'sqlite'].includes(t.evidence.level),
    ),
  );
}
function projectVariable(report: AuditReport, options: RunOptions) {
  // SQLite can be the primary observation even when a project-discovered
  // web collection disagrees with it. Recheck both sources on replay.
  const fromProject = (e?: Evidence) => e?.origin === 'project' || e?.origin === 'list-and-detail';
  const needed =
    options.projectReads?.length &&
    report.runs[0].results.some((g) =>
      g.trials.some((t) => fromProject(t.evidence) || fromProject(t.database?.surface)),
    );
  return needed ? (options.database ? 'HUMANTEST_SQLITE_PROJECT' : 'HUMANTEST_PROJECT') : undefined;
}
/** A regression checks the created record again with new values. It serializes
 * only public settings and field kinds, never a private app location or selector. */
export function proofFile(report: AuditReport, options: RunOptions) {
  const project = projectVariable(report, options);
  const includesApi = options.apiOrigin ? 'true' : 'false';
  const includesForm = options.form ? 'true' : 'false';
  const includesButton = options.submit ? 'true' : 'false';
  const fixed = { ...report.settings, actionMs: options.actionMs, index: options.index };
  const kinds = report.runs[0].results[0].trials[0].evidence.fields.map((f) => f.kind);
  const timeout =
    60_000 + fixed.gestures.length * fixed.repetitions * (fixed.actionMs * 4 + fixed.observationMs + 10_000);
  return [
    "'use strict';",
    '// HumanTest · Synthetic local regression. Set HUMANTEST_URL and HUMANTEST_TEST_DATA=1 explicitly.',
    '// Requires @playwright/test and the adjacent HumanTest engine. Run in Chromium with a disposable test server.',
    "const {test, expect} = require('@playwright/test');",
    "const {audit, optionsFor, discoverTestDatabase, resolveInput} = require('./humantest.cjs');",
    '',
    'const settings = ' + JSON.stringify(fixed, null, 2) + ';',
    'const expectedFields = ' + JSON.stringify(kinds) + ';',
    'const serverRequired = ' + JSON.stringify(requiresServer(report)) + ';',
    'function required(key) {',
    '  if (!process.env[key]) throw Error("Supply " + key + " for the disposable local test app");',
    '  return process.env[key];',
    '}',
    "test('HumanTest · one complete record per gesture', async ({browser, browserName}) => {",
    '  test.setTimeout(' + timeout + ');',
    "  expect(browserName, 'This regression requires Chromium').toBe('chromium');",
    "  expect(process.env.HUMANTEST_TEST_DATA, 'Authorize synthetic local writes').toBe('1');",
    '  if (' + includesApi + ") settings.apiOrigin = required('HUMANTEST_API_ORIGIN');",
    '  if (' + includesForm + ") settings.form = required('HUMANTEST_FORM');",
    '  if (' + includesButton + ") settings.submit = required('HUMANTEST_SUBMIT');",
    ...(options.database
      ? ["  settings.database = discoverTestDatabase(required('HUMANTEST_SQLITE_PROJECT'));"]
      : []),
    ...(project
      ? [
          "  settings.projectReads = (await resolveInput(required('HUMANTEST_URL'), {project:required('" +
            project +
            "')})).projectReads;",
        ]
      : []),
    "  const run = await audit(browser, optionsFor(required('HUMANTEST_URL'), settings));",
    "  expect.soft(run.status, 'The full check including fresh-session readback must pass').toBe('pass');",
    ...(report.runs[0].followUp
      ? ["  expect.soft(run.followUp?.status, 'Fresh-session readback').toBe('pass');"]
      : []),
    '  for (const g of run.results) {',
    "    expect.soft(g.outcome, g.gesture + ' · ' + g.trials[0].reasons.join(', ')).toBe('confirmed');",
    '    expect.soft(g.repeats, g.gesture).toBe(settings.repetitions);',
    '    for (const trial of g.trials) {',
    '      expect.soft(trial.evidence.count, g.gesture).toBe(1);',
    "      if (serverRequired) expect.soft(['rest','graphql','html','sqlite'],g.gesture).toContain(trial.evidence.level);",
    '      if (expectedFields.length) expect.soft(trial.evidence.fields.map(f=>f.kind),g.gesture).toEqual(expectedFields);',
    '    }',
    '  }',
    '  expect(run.results.map(g=>g.gesture)).toEqual(settings.gestures);',
    '});',
    '',
  ].join('\n');
}
/** Standalone alternative requiring only the skill runtime. The application,
 * any optional selectors and the write authorization stay at the call site. */
export function replayFile(report: AuditReport, options: RunOptions) {
  const project = projectVariable(report, options);
  const fixed = { ...report.settings, actionMs: options.actionMs, index: options.index };
  const kinds = report.runs[0].results[0].trials[0].evidence.fields.map((f) => f.kind);
  const scope = [
    ['form', 'HUMANTEST_FORM'],
    ['submit', 'HUMANTEST_SUBMIT'],
    ['apiOrigin', 'HUMANTEST_API_ORIGIN'],
  ].filter(([key]) => options[key as keyof RunOptions]);
  return [
    "'use strict';",
    '// Run node humantest.cjs setup once, then node regression.cjs http://127.0.0.1:3000/form --test-data',
    "const ht = require('./humantest.cjs');",
    'const settings = ' + JSON.stringify(fixed, null, 2) + ';',
    'const expected = ' + JSON.stringify(kinds) + ';',
    'const serverRequired = ' + JSON.stringify(requiresServer(report)) + ';',
    'const needsFollowUp = ' + JSON.stringify(!!report.runs[0].followUp) + ';',
    'const required = ' + JSON.stringify(scope) + ';',
    '',
    'async function run() {',
    '  const args = process.argv.slice(2);',
    "  if (args.length!==2 || args[1]!=='--test-data') {",
    "    console.error('Expected local form URL followed by --test-data for a disposable test app.');",
    '    return 3;',
    '  }',
    '  for (const [key, env] of required) {',
    "    if (!process.env[env]) { console.error('Supply ' + env); return 3; }",
    '    settings[key] = process.env[env];',
    '  }',
    ...(options.database
      ? [
          "  if (!process.env.HUMANTEST_SQLITE_PROJECT) { console.error('Supply HUMANTEST_SQLITE_PROJECT');return 3; }",
          '  settings.database=ht.discoverTestDatabase(process.env.HUMANTEST_SQLITE_PROJECT);',
        ]
      : []),
    ...(project
      ? [
          '  if (!process.env.' + project + ") { console.error('Supply " + project + "');return 3; }",
          '  settings.projectReads=(await ht.resolveInput(args[0],{project:process.env.' +
            project +
            '})).projectReads;',
        ]
      : []),
    '  const opts = ht.optionsFor(args[0], settings);',
    '  const start = Date.now();',
    '  const browser = await ht.openBrowser();',
    '  try {',
    '    const result = await ht.audit(browser,opts);',
    '    const report = ht.buildReport(browser,[result],opts,' + JSON.stringify(report.language) + ',start);',
    '    console.log(ht.renderText(report));',
    "    const same = result.status === 'pass' && (!needsFollowUp || result.followUp?.status==='pass') &&",
    '      result.results.length === settings.gestures.length && result.results.every((g,i)=>',
    "      g.gesture === settings.gestures[i] && g.outcome === 'confirmed' && g.repeats === settings.repetitions &&",
    "      g.trials.every(t => t.evidence.count===1 && (!serverRequired || ['rest','graphql','html','sqlite'].includes(t.evidence.level)) && (!expected.length ||",
    '        JSON.stringify(t.evidence.fields.map(f=>f.kind)) === JSON.stringify(expected))));',
    "    if (!same) console.error('Strict regression check failed or lacked evidence.');",
    '    return same ? 0 : 1;',
    '  } finally { await browser.close(); }',
    '}',
    'run().then(code=>{process.exitCode=code}).catch(()=>{',
    "  console.error('Unable to run. Check the local URL, then run node humantest.cjs doctor.');",
    '  process.exitCode=3;',
    '});',
    '',
  ].join('\n');
}
/** This is an operator guide, not a copy of the app or a credential file. */
export function replayInstructions(report: AuditReport, options: RunOptions) {
  const t = (fr: string, en: string) => (report.language === 'fr' ? fr : en);
  const required = [
    options.form && ['HUMANTEST_FORM', t('Sélecteur CSS du formulaire.', 'CSS selector for the form.')],
    options.submit && [
      'HUMANTEST_SUBMIT',
      t('Sélecteur CSS du bouton.', 'CSS selector for the submit button.'),
    ],
    options.apiOrigin && [
      'HUMANTEST_API_ORIGIN',
      t('Origine locale de l’API de test, avec port.', 'Local test API origin including its port.'),
    ],
    options.database && [
      'HUMANTEST_SQLITE_PROJECT',
      t(
        'Dossier autorisé contenant l’unique base SQLite de test.',
        'Authorized directory with the single test SQLite database.',
      ),
    ],
    projectVariable(report, options) === 'HUMANTEST_PROJECT' && [
      'HUMANTEST_PROJECT',
      t(
        'Dossier source du projet pour redécouvrir la route de lecture.',
        'Project source directory to rediscover its read route.',
      ),
    ],
  ].filter((item): item is string[] => Array.isArray(item));
  return [
    t('# HumanTest · Rejouer la vérification', '# HumanTest · Replay the check'),
    '',
    t(
      'Ces tests créent de nouvelles fiches synthétiques. Utilise uniquement une application de test locale et jetable. Les données restent dans le serveur de test après le passage.',
      'These tests create new synthetic records. Use only a trusted, disposable local test app. Data remains in the test server after the run.',
    ),
    '',
    t(
      'Conserve ensemble les cinq fichiers `humantest.cjs`, `THIRD-PARTY.txt`, `regression.cjs`, `regression.spec.cjs` et `REPLAY.md`. Garde tout `checkpoint.private.json` hors du dossier partagé.',
      'Keep these five files together — `humantest.cjs`, `THIRD-PARTY.txt`, `regression.cjs`, `regression.spec.cjs` and `REPLAY.md`. Keep any `checkpoint.private.json` outside the shared copy.',
    ),
    '',
    ...(required.length
      ? [
          t('## Variables à fournir dans les deux modes', '## Variables needed in both modes'),
          '',
          ...required.map(([key, meaning]) => '- `' + key + '` — ' + meaning),
          '',
        ]
      : []),
    t('## Avec Node.js 22.13 ou ultérieur', '## With Node.js 22.13 or later'),
    '',
    t(
      'Démarre le serveur de test. Depuis ce dossier, remplace l’adresse d’exemple par celle du formulaire. La préparation se fait une seule fois avec npm et Chromium.',
      'Start the test server. From this directory, replace the example URL with the form URL. Run setup once with npm and Chromium.',
    ),
    '',
    '~~~sh',
    'node humantest.cjs setup',
    'node regression.cjs http://127.0.0.1:3000/contacts/new --test-data',
    '~~~',
    '',
    t(
      'Pour une machine déjà préparée, vérifie le moteur avec `node humantest.cjs doctor`. Si les paquets sont en cache, `node humantest.cjs setup --offline` évite les téléchargements.',
      'On an existing installation run `node humantest.cjs doctor`. If packages are cached, use `node humantest.cjs setup --offline` to avoid downloads.',
    ),
    '',
    t('## Avec Playwright Test', '## With Playwright Test'),
    '',
    t(
      'Utilise le projet Chromium de ta suite avec `@playwright/test`, la variable `HUMANTEST_URL` pour l’adresse du formulaire et `HUMANTEST_TEST_DATA=1`. Lance le test dans un environnement propre sans trace, vidéo ou capture si ces fichiers peuvent contenir des données sensibles.',
      'Use a Chromium project with `@playwright/test`. Set `HUMANTEST_URL` to the form URL and `HUMANTEST_TEST_DATA=1`. Use a clean test environment and disable traces, video and screenshots when these could contain sensitive data.',
    ),
    '',
    '~~~sh',
    'npx playwright test regression.spec.cjs --workers=1 --retries=0',
    '~~~',
    '',
    t('## Interpréter le résultat', '## Read the result'),
    '',
    t(
      'Le contrôle strict exige une fiche conforme par geste, sans envoi répété. Un changement des types de champs, une preuve manquante ou une divergence en nouvelle session peuvent aussi le faire échouer. Consulte le diagnostic avant de modifier le code.',
      'The strict check requires one matching record per gesture with no repeated send. Changed field kinds, missing evidence or a discrepancy in a fresh session can also fail it. Review the diagnosis before changing the code.',
    ),
    '',
  ].join('\n');
}
export async function saveReport(folder: string, report: AuditReport, proof?: RunOptions) {
  try {
    await fresh(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    const html = join(folder, 'report.html');
    await fresh(html, renderHtml(report));
    if (proof) {
      await copyFile(__filename, join(folder, 'humantest.cjs'), fsflag.COPYFILE_EXCL);
      await copyFile(join(__dirname, 'THIRD-PARTY.txt'), join(folder, 'THIRD-PARTY.txt'), fsflag.COPYFILE_EXCL);
      await fresh(join(folder, 'regression.spec.cjs'), proofFile(report, proof));
      await fresh(join(folder, 'REPLAY.md'), replayInstructions(report, proof));
      await fresh(join(folder, 'regression.cjs'), replayFile(report, proof));
    }
    return html;
  } catch (e) {
    return destinationError(e);
  }
}
