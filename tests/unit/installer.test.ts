import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  rmSync,
  symlinkSync,
  cpSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { spawnSync } from 'node:child_process';

function temporary(t: TestContext) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'ht-installer-'));
  const source = join(root, 'archive', 'humantest');
  const home = join(root, 'Codex personnel');
  const base = join(home, 'skills');
  const target = join(base, 'humantest');
  const isolated = join(root, 'cache');
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const origin = resolve('skills/humantest');
  cpSync(origin, source, { recursive: true, errorOnExist: true, force: false });
  const install = (...args: string[]) =>
    spawnSync(process.execPath, [join(source, 'scripts/install.cjs'), ...args], {
      env: { ...process.env, CODEX_HOME: home, HUMANTEST_HOME: isolated },
      cwd: root,
      timeout: 12000,
      encoding: 'utf8',
      windowsHide: true,
    });
  return { root, source, target, install, home, base, isolated };
}

test('copy only the reviewed skill into the default local skills directory, safely and idempotently', (t) => {
  const { source, target, install, base, isolated } = temporary(t);
  writeFileSync(join(source, '.env'), 'do not copy');
  const one = install('--files-only', '--lang', 'fr');
  assert.equal(one.status, 0, one.stderr);
  assert.match(one.stdout, /Skill installé/);
  assert.deepEqual(readdirSync(base), ['humantest']);
  assert.equal(existsSync(isolated), false);
  assert.equal(existsSync(join(target, '.env')), false);
  const notices = readFileSync(join(target, 'scripts/THIRD-PARTY.txt'), 'utf8');
  assert.ok(notices.includes(readFileSync(resolve('LICENSE'), 'utf8').trim()));
  assert.match(notices, /@babel\/parser /);
  assert.match(notices, /graphql /);
  assert.equal(
    readdirSync(target, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length,
    11,
  );
  assert.ok(
    readFileSync(join(target, 'scripts/example.cjs')).equals(readFileSync(join(source, 'scripts/example.cjs'))),
  );
  assert.ok(
    readFileSync(join(target, 'scripts/humantest.cjs')).equals(
      readFileSync(join(source, 'scripts/humantest.cjs')),
    ),
  );
  const again = install('--files-only', '--lang', 'en');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Already installed/);
  const custom = join(target, 'SKILL.md');
  writeFileSync(custom, 'my modified skill');
  const third = install('--files-only');
  assert.equal(third.status, 3);
  assert.equal(readFileSync(custom, 'utf8'), 'my modified skill');
});

test('installer refuses non-local or invalid inputs without creating a target', (t) => {
  const { home, install, source } = temporary(t);
  for (const args of [
    ['--offline', '--files-only'],
    ['--demo', '--files-only'],
    ['--skills-dir', '//unavailable/share'],
    ['--force'],
    ['--lang', 'other'],
  ])
    assert.equal(install(...args).status, 3);
  const help = install('--help', '--lang', 'fr');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--demo .*Rapport HTML/);
  assert.match(install('--help', '--lang', 'en').stdout, /--demo .*HTML report/);
  assert.equal(existsSync(home), false);
  rmSync(join(source, 'scripts/THIRD-PARTY.txt'));
  assert.equal(install('--files-only').status, 3);
  assert.equal(existsSync(home), false);
});

test('demo runs from the installed copy after setup and keeps reports in the caller directory', (t) => {
  const { root, source, target, install } = temporary(t);
  // Use a disposable archive so the unit test requires neither a browser nor a network connection.
  writeFileSync(join(source, 'scripts/humantest.cjs'), "console.log(process.argv.slice(2).join(' '))");
  writeFileSync(
    join(source, 'scripts/example.cjs'),
    "console.log('example ' + process.argv.slice(2).join(' '), __filename, process.cwd())",
  );
  const run = install('--demo', '--offline', '--lang', 'fr');
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /setup --lang fr --offline[\s\S]+Démo locale[\s\S]+example --lang fr /);
  assert.ok(run.stdout.includes('example --lang fr ' + join(target, 'scripts/example.cjs') + ' ' + root));
  const again = install('--lang', 'en');
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Already installed[\s\S]+setup --lang en/);
  assert.doesNotMatch(again.stdout, /example --lang/);
  writeFileSync(join(target, 'SKILL.md'), 'previous beta');
  const conflict = install('--demo', '--lang', 'en');
  assert.equal(conflict.status, 3);
  assert.match(conflict.stderr, /No files were replaced.*--skills-dir/);
  assert.doesNotMatch(conflict.stdout, /setup --lang|example --lang/);
  assert.equal(readFileSync(join(target, 'SKILL.md'), 'utf8'), 'previous beta');
});

test('demo stops on setup failure and reports a failed check without removing the skill', (t) => {
  const { root, source, target, install, home, isolated } = temporary(t);
  writeFileSync(join(source, 'scripts/humantest.cjs'), 'process.exitCode = 3');
  writeFileSync(join(source, 'scripts/example.cjs'), "console.log('demo invoked'); process.exitCode = 1");
  const failed = install('--demo', '--lang', 'en');
  assert.equal(failed.status, 3);
  assert.match(failed.stderr, /Run setup again/);
  assert.doesNotMatch(failed.stdout, /demo invoked/);
  assert.ok(existsSync(join(target, 'SKILL.md')));
  writeFileSync(join(source, 'scripts/humantest.cjs'), 'process.exitCode = 0');
  const other = join(root, 'other skills');
  const args = ['--demo', '--lang', 'en', '--skills-dir', other];
  const retry = install(...args);
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /still installed/);
  assert.match(retry.stdout, /demo invoked/);
  assert.doesNotMatch(retry.stdout, /Ready/);
  const installed = join(other, 'humantest');
  assert.ok(existsSync(join(installed, 'SKILL.md')));
  const nested = spawnSync(process.execPath, [join(installed, 'scripts/install.cjs'), ...args], {
    env: { ...process.env, CODEX_HOME: home, HUMANTEST_HOME: isolated },
    cwd: join(installed, 'scripts'),
    encoding: 'utf8',
    windowsHide: true,
    timeout: 12000,
  });
  assert.equal(nested.status, 3);
  assert.match(nested.stderr, /outside the installed skill/);
  assert.doesNotMatch(nested.stdout, /demo invoked/);
  symlinkSync(installed, join(root, '.humantest'), process.platform === 'win32' ? 'junction' : 'dir');
  const redirected = install(...args);
  assert.equal(redirected.status, 3);
  assert.match(redirected.stderr, /\.humantest/);
  assert.doesNotMatch(redirected.stdout, /demo invoked/);
});

test('the isolated example works from an installed skill and protects prior reports', (t) => {
  const { root, target, install, isolated } = temporary(t);
  assert.equal(install('--files-only').status, 0);
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [join(target, 'scripts/example.cjs'), ...args], {
      env: { ...process.env, HUMANTEST_HOME: isolated },
      cwd: root,
      timeout: 10000,
      encoding: 'utf8',
      windowsHide: true,
    });
  assert.match(run('--help', '--lang', 'fr').stdout, /quatre gestes/);
  assert.match(run('--help', '--lang', 'en').stdout, /four gestures/);
  assert.equal(run('--lang', 'zz').status, 3);
  const file = join(root, 'my report');
  writeFileSync(file, 'leave this alone');
  const kept = run('--out', file, '--lang', 'fr');
  assert.equal(kept.status, 3);
  assert.match(kept.stderr, /nouveau dossier/);
  assert.equal(readFileSync(file, 'utf8'), 'leave this alone');
  assert.equal(run('--out', target).status, 3);
  assert.equal(run('--out', '//unavailable/share').status, 3);
  assert.equal(existsSync(isolated), false);
});

test('an explicit skill home never replaces a different directory, a symbolic link or extra files', (t) => {
  const { root, home, install } = temporary(t);
  const dir = join(root, 'other', 'test skills');
  const args = ['--skills-dir', dir, '--files-only'];
  const target = join(dir, 'humantest');
  assert.equal(install(...args).status, 0);
  assert.equal(existsSync(home), false);
  writeFileSync(join(target, 'preserve.txt'), 'my file');
  assert.equal(install(...args).status, 3);
  assert.equal(readFileSync(join(target, 'preserve.txt'), 'utf8'), 'my file');
  const link = join(root, 'linked');
  symlinkSync(dir, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(install('--skills-dir', link, '--files-only').status, 3);
});
