'use strict';
const { readdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { spawnSync } = require('node:child_process');
const root = resolve(__dirname, '..');
const parts = process.argv.slice(2);
const parallel = process.env.HUMANTEST_TEST_CONCURRENCY || '3';
if (!/^[1-6]$/.test(parallel)) throw new Error('HUMANTEST_TEST_CONCURRENCY should be between 1 and 6');
const files = readdirSync(join(root, 'tests'), { recursive: true })
  .filter(
    (name) =>
      name.endsWith('.test.ts') && (!parts.length || parts.some((p) => name.replaceAll('\\', '/').includes(p))),
  )
  .sort();
if (!files.length) throw new Error('No matching tests');
const proc = spawnSync(
  process.execPath,
  [
    '--import',
    'tsx',
    '--test',
    '--test-concurrency=' + parallel,
    '--test-reporter=spec',
    ...files.map((name) => join('tests', name)),
  ],
  { cwd: root, stdio: 'inherit' },
);
if (proc.error) throw proc.error;
process.exitCode = proc.status ?? 1;
