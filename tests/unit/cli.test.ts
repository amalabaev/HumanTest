import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from '../../src/cli/args';
import { supportedNode } from '../../src/cli/runtime';
import { newFile, newFolder } from '../../src/cli/output';
import { resolveInput, selectProject, readSpec } from '../../src/cli/target';
import { HumanTestError } from '../../src/core/rules';
import type { Hint, ProjectHints } from '../../src/discovery';

const app = 'http://127.0.0.1:4300';
const args = (...flags: string[]) => parse(['check', app, '--test-data', ...flags]);
const hint = (value: string, score = 100): Hint => ({ value, score, file: 'app.ts', line: 1, kind: 'test' });
const hints = (items: Partial<ProjectHints> = {}): ProjectHints => ({
  pages: [hint('/inventory/new')],
  bases: [hint(app)],
  reads: [hint('/api/inventory'), hint('/mock', 55)],
  scanned: 42,
  specs: [],
  truncated: false,
  ...items,
});
test('explicit write scope, no flags injected by accident', () => {
  for (const command of [
    ['check', app],
    ['plan', app, '--test-data'],
    ['demo', '--test-data'],
    ['demo', 'contacts', '--all'],
    ['demo', 'bad'],
    ['variant', 'spec.ts', '--out', 'tmp.ts'],
    ['setup', 'extra'],
    ['check', app, '--test-data', '--no-save', '--proof'],
    ['doctor', '--out', 'tmp'],
    ['__proto__'],
    ['demo', '--lang', 'es'],
    ['demo', '--repeats', 'two'],
    ['demo', '--repeats', '7'],
    ['plan', '--form', '--json'],
    ['check', app, '--test-data', '--test-data'],
  ]) {
    assert.throws(() => parse(command), HumanTestError, JSON.stringify(command));
  }
  assert.throws(() => args('--form-index', '1', '--form', '#a'), /args/);
  assert.throws(() => args('--gestures', 'type,type'), /gestures/);
  assert.throws(() => args('--gestures', 'click,type,click'), /gestures/);
  assert.throws(() => args('--out', 'out', '--no-save'), /args/);
  const parsed = args('--quiet', '--lang', 'fr', '--repeats', '3', '--gestures', 'enter-field');
  assert.deepEqual(parsed.settings.gestures, ['click', 'enter-field']);
  assert.equal(parsed.settings.repetitions, 3);
  assert.equal(parsed.lang, 'fr');
  assert.equal(parsed.v.quiet, true);
  assert.equal(parse(['demo']).ids[0], 'doublon');
  const demos = parse(['demo', '--all']).ids;
  assert.deepEqual(demos, [
    'contacts',
    'doublon',
    'dedoublonne',
    'altere',
    'retard',
    'brouillons',
    'fantome',
    'classique',
    'incomplet',
    'ecrasement',
    'erreur',
    'sqlite',
  ]);
  assert.equal(parse(['plan', app, '--test-index', '0']).selection.testIndex, 0);
});
test('runtime version gate is explicit', () => {
  for (const v of ['20.18.0', '22.12.4', '18.22.5']) assert.equal(supportedNode(v), false);
  for (const v of ['22.13.0', '22.17.0', '23.1.0', '24.5.0']) assert.equal(supportedNode(v), true);
});
test('project selection never merges different apps, follows no guessed ports', () => {
  assert.deepEqual(selectProject(hints()), {
    target: app + '/inventory/new',
    projectReads: ['/api/inventory'],
  });
  assert.deepEqual(selectProject(hints({ pages: [], bases: [hint(app), hint('http://127.0.0.1:5454', 50)] })), {
    target: app + '/',
    projectReads: ['/api/inventory'],
  });
  assert.throws(() => selectProject(hints({ bases: [] })), /no-origin/);
  assert.throws(() => selectProject(hints({ truncated: true })), /incomplete-scan/);
  assert.throws(
    () => selectProject(hints({ bases: [hint(app), hint('http://localhost:3210')] })),
    /ambiguous-origin/,
  );
  assert.throws(() => selectProject(hints({ pages: [hint('/new'), hint('/other/new')] })), /ambiguous-page/);
  assert.throws(
    () => selectProject(hints({ pages: [hint('//localhost:9090/something')] })),
    /ambiguous-origin/,
  );
  assert.throws(() => selectProject(hints(), app + '/api'), /base/);
});
test('static route selection never executes configuration or hooks', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'ht-review-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  await writeFile(
    join(path, 'playwright.config.ts'),
    "throw new Error('MUST NOT RUN');\nexport default {use:{baseURL:'" + app + "'}}",
  );
  const file = join(path, 'create.spec.ts');
  const test =
    "import {test,expect} from '@playwright/test';\n" +
    "test('save',async ({page})=>{await page.goto('/inventory/new');await page.getByLabel('Name').fill('Demo');" +
    "await page.getByRole('button',{name:'Save'}).click();await expect(page.getByText('Saved')).toBeVisible()});";
  await writeFile(file, test);
  for (const p of [
    await resolveInput(path, {}),
    await resolveInput(file, { project: path }),
    await resolveInput(file, { base: app }),
    await resolveInput(app + '/inventory/new', { project: path }),
  ])
    assert.equal(p.target, app + '/inventory/new');
  assert.equal(await readSpec(file), test);
  await assert.rejects(resolveInput(file, { project: path, testIndex: 15 }), /no-scenario/);
  await assert.rejects(resolveInput(app, { base: app }), /args/);
  await assert.rejects(readSpec(join(path, '.env')), /spec/);
  await writeFile(file, 'a'.repeat(512 * 1024 + 1));
  await assert.rejects(readSpec(file), /source-too-large/);
});
test('output refuses overwrites even on repeated runs', async (t) => {
  const path = await mkdtemp(join(tmpdir(), 'ht-dest-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const folder = await newFolder(join(path, 'new', 'reports'));
  await assert.rejects(newFolder(folder), /output-exists/);
  const file = await newFile(join(folder, 'nested', 'copy.test.ts'), 'source');
  await assert.rejects(newFile(file, 'replace'), /output-exists/);
  assert.equal(await readFile(file, 'utf8'), 'source');
});
