'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'artifacts', 'mcp');
const read = (key) => fs.readFileSync(path.join(root, key), 'utf8').replace(/\r\n/g, '\n');
const version = require('../package.json').version;
const mode = process.argv[2] || 'all';
if (!['remote', 'local', 'all'].includes(mode)) throw Error('Use remote, local or all.');
const common = {
  absWorkingDir: root,
  charset: 'utf8',
  bundle: true,
  write: false,
  metafile: true,
  legalComments: 'inline',
  minify: true,
  target: 'es2022',
  logLevel: 'warning',
};
const packages = ['@modelcontextprotocol/core', '@modelcontextprotocol/server', '@opentelemetry/api', 'zod'];
function notices() {
  return [
    'HumanTest ' + version + '\n\n' + read('LICENSE'),
    ...packages.map((name) => {
      const dir = 'node_modules/' + name + '/';
      const manifest = JSON.parse(read(dir + 'package.json'));
      const files = fs
        .readdirSync(path.join(root, dir))
        .filter((f) => /^(license|notice)(\.md|\.txt)?$/i.test(f));
      if (!files.some((f) => /^license/i.test(f))) throw Error('Missing license for ' + name);
      return (
        name +
        ' ' +
        manifest.version +
        ' · ' +
        manifest.license +
        '\n\n' +
        files.map((f) => read(dir + f)).join('\n')
      );
    }),
  ].join('\n' + '-'.repeat(64) + '\n');
}
function build(source, format, define = {}) {
  const web = format !== 'cjs';
  const result = buildSync({
    ...common,
    entryPoints: [source],
    format,
    define,
    platform: web ? 'browser' : 'node',
    conditions: web ? ['workerd', 'worker'] : ['node'],
    ...(format === 'cjs'
      ? { banner: { js: '#!/usr/bin/env node\n// HumanTest ' + version + ' · See MCP-NOTICES.txt' } }
      : {}),
  });
  for (const f of Object.keys(result.metafile.inputs)) {
    if (f.startsWith('node_modules/') && !packages.some((pkg) => f.startsWith('node_modules/' + pkg + '/')))
      throw Error('Check third party notices for ' + f);
    if (
      source !== 'src/mcp/local/index.ts' &&
      /^src\/(runner|form|discovery|evidence|cli|mcp\/local)\//.test(f)
    )
      throw Error('Local runner included in remote code: ' + f);
  }
  return result.outputFiles[0].text;
}
function emit(name, text) {
  const dest = path.join(output, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, { mode: name.endsWith('.cjs') ? 0o755 : 0o644 });
  console.log(name + ' · ' + Buffer.byteLength(text) + ' bytes');
}
const licenses = notices();
if (mode !== 'local') {
  // A direct deployment build must never embed a raw or stale report.
  execFileSync(process.execPath, ['--import', 'tsx', 'tools/evidence-examples.cjs', '--verify'], {
    cwd: root,
    stdio: 'inherit',
  });
  const samples = ['directory-500', 'library-before', 'library-after', 'library-reduced'];
  const demo = fs.readFileSync(path.join(root, 'docs/media/humantest-mcp.mp4'));
  if (demo.length > 2350000 || demo.toString('ascii', 4, 8) !== 'ftyp')
    throw Error('Expected the compact HumanTest demo video.');
  const assets = {
    video: demo.toString('base64'),
    captions: { fr: read('docs/media/humantest-mcp.fr.vtt'), en: read('docs/media/humantest-mcp.en.vtt') },
    html: read('src/explorer/index.html'),
    css: read('src/explorer/style.css'),
    client: build('src/explorer/browser.ts', 'iife'),
    icon: read('skills/humantest/assets/humantest.svg'),
    notices: licenses,
    examples: Object.fromEntries(
      samples.map((id) => [id + '.json', read('distribution/examples/' + id + '.json')]),
    ),
  };
  // The public domain challenge is a single value from the developer dashboard.
  // Never pass an API key, a chat token, or a source repository credential.
  const challenge = process.env.HUMANTEST_OPENAI_CHALLENGE || '';
  if (challenge && !/^[a-zA-Z0-9._=-]{8,512}$/.test(challenge)) throw Error('Invalid public domain challenge');
  const definitions = {
    HUMANTEST_ASSETS: JSON.stringify(assets),
    HUMANTEST_CHALLENGE: JSON.stringify(challenge),
  };
  emit('worker.mjs', build('src/mcp/worker.ts', 'esm', definitions));
  emit('http.cjs', build('src/mcp/standalone.ts', 'cjs', definitions));
}
if (mode !== 'remote') {
  emit('mcp-local.cjs', build('src/mcp/local/index.ts', 'cjs'));
  for (const name of ['humantest.cjs', 'THIRD-PARTY.txt', 'service.cjs'])
    emit(name, read('skills/humantest/scripts/' + name));
}
emit('MCP-NOTICES.txt', licenses);
