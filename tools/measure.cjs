'use strict';
// Capture real CLI output for an offline release. A changed engine, an
// interrupted run, or missing dependency makes the directory ineligible.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const engine = path.join(root, 'skills/humantest/scripts/humantest.cjs');
const sha = () => createHash('sha256').update(fs.readFileSync(engine)).digest('hex');
const [name, ...extra] = process.argv.slice(2);
if (!name || extra.length) throw Error('node tools/measure.cjs <new-measurement-folder>');
const folder = path.resolve(name);
if (folder === root || folder.startsWith(root + path.sep))
  throw Error('Choose a new directory outside the source tree');
fs.mkdirSync(folder, { mode: 0o700 });
const original = sha();
function run(command) {
  console.log(
    'HumanTest  ',
    command[0] === engine
      ? command.slice(1, 3).join(' ')
      : command[1] === '--measure'
        ? 'Web · SQLite'
        : command[1] === '--out'
          ? 'Bibliothèque · Régression'
          : 'Fluent UI · Inputmask',
  );
  const p = spawnSync(process.execPath, command, {
    cwd: root,
    windowsHide: true,
    shell: false,
    stdio: 'inherit',
  });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error('Incomplete laboratory run');
  if (original !== sha()) throw Error('HumanTest changed during the run');
}
run([engine, 'demo', '--all', '--lang', 'fr', '--out', path.join(folder, 'demos')]);
run([engine, 'demo', 'restart', '--lang', 'fr', '--out', path.join(folder, 'restart')]);
run([path.join(__dirname, 'smoke.cjs'), '--measure', path.join(folder, 'lookup')]);
run([path.join(__dirname, '../benchmarks/components/run.cjs'), path.join(folder, 'components')]);
run([path.join(__dirname, '../benchmarks/library/run.cjs'), '--out', path.join(folder, 'library')]);
fs.writeFileSync(path.join(folder, 'engine-hash'), original + '\n', { flag: 'wx' });
console.log('Measurements available  ' + folder);
