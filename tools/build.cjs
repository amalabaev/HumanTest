'use strict';
const { buildSync } = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const verify = process.argv[2] === '--verify';
if (process.argv.length !== (verify ? 3 : 2)) throw Error('node tools/build.cjs [--verify]');
function emit(file, bytes, mode = 0o644) {
  if (!verify) return fs.writeFileSync(file, bytes, { mode });
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(bytes))) {
    throw new Error('Rebuild with npm run build. Different artifact: ' + path.relative(root, file));
  }
}
const dest = path.join(root, 'skills', 'humantest', 'scripts');
const manifest = require('../package.json');
const lock = require('../package-lock.json').packages['node_modules/playwright-core'];
const source = fs.readFileSync(path.join(root, 'src', 'cli', 'runtime.ts'), 'utf8');
if (!source.includes(lock.version) || !source.includes(lock.integrity))
  throw new Error('Pin the same Playwright version and SHA in src/cli/runtime.ts');
if (!verify) fs.mkdirSync(dest, { recursive: true });
emit(path.join(dest, 'service.cjs'), fs.readFileSync(path.join(root, 'demo', 'restart', 'service.cjs')));
const bundle = buildSync({
  absWorkingDir: root,
  entryPoints: ['src/cli.ts'],
  outfile: 'skills/humantest/scripts/humantest.cjs',
  platform: 'node',
  bundle: true,
  target: 'node22',
  format: 'cjs',
  minify: true,
  charset: 'utf8',
  legalComments: 'none',
  banner: {
    js:
      '#!/usr/bin/env node\n// HumanTest ' +
      manifest.version +
      ' | Built by npm run build | Third-party notices in THIRD-PARTY.txt',
  },
  write: false,
  metafile: true,
  logLevel: 'warning',
});
const libs = ['@babel/parser', 'graphql'];
for (const file of Object.keys(bundle.metafile.inputs)) {
  if (file.startsWith('node_modules/') && !libs.some((lib) => file.startsWith('node_modules/' + lib + '/')))
    throw new Error('Review bundled dependency ' + file + ' and its license.');
}
const notices = libs.map((lib) => {
  const dir = path.join(root, 'node_modules', lib);
  const pkg = require(path.join(dir, 'package.json'));
  const license = fs.readdirSync(dir).find((name) => /^license(\.md|\.txt)?$/i.test(name));
  if (!license) throw new Error('License not found for ' + lib);
  return (
    lib +
    ' ' +
    pkg.version +
    ' | ' +
    pkg.license +
    '\n\n' +
    fs.readFileSync(path.join(dir, license), 'utf8').trim()
  );
});
// The standalone installer and exported regression tests both carry this file.
const projectLicense = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').trim();
notices.unshift('HumanTest | ' + manifest.license + '\n\n' + projectLicense);
emit(path.join(dest, 'THIRD-PARTY.txt'), notices.join('\n\n' + '-'.repeat(64) + '\n\n') + '\n');
for (const file of bundle.outputFiles) {
  emit(file.path, file.contents, 0o755);
  console.log('%s  %d KiB', path.relative(root, file.path), Math.ceil(file.contents.length / 1024));
}
if (verify) console.log('Verified bundle, restart service and third-party notices.');
