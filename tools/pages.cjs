'use strict';
// Build the public site from a validated offline kit. Never publish the lab or a working tree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { version } = require('../package.json');
const [kit, output, tag, ...extra] = process.argv.slice(2);
if (!kit || !output || !tag || extra.length) {
  throw Error('node tools/pages.cjs <kit-directory> <new-site-directory> <release-tag>');
}
assert.match(tag, /^v\d+\.\d+\.\d+(?:-beta\.\d+)?$/);
assert.equal(tag.split('-')[0], 'v' + version);
const site = 'https://amalabaev.github.io/HumanTest/';
const repo = 'https://github.com/amalabaev/HumanTest';
const release = repo + '/releases/download/' + tag + '/';
const root = path.resolve(__dirname, '..');
const target = path.resolve(output);
assert(!fs.existsSync(target), 'Choose a new output directory.');
assert(!target.startsWith(root + path.sep));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const read = (name) => {
  const file = path.join(kit, name);
  assert(fs.lstatSync(file).isFile(), name);
  return fs.readFileSync(file, 'utf8');
};
const engine = fs.readFileSync(path.join(root, 'skills/humantest/scripts/humantest.cjs'));
assert.equal(read('examples/data/engine.sha256').trim(), digest(engine) + '  humantest.cjs');
const records = JSON.parse(read('examples/data/demos.json'));
assert.equal(records.version, version);
assert.equal(records.runs.length, 12);
const files = new Map();
for (const name of ['components', 'context', 'demos', 'library', 'lookup', 'restart', 'validation']) {
  const file = 'examples/data/' + name + '.json';
  if (name === 'validation' && !fs.existsSync(path.join(kit, file))) continue;
  files.set(file, read(file));
}
files.set('examples/data/engine.sha256', read('examples/data/engine.sha256'));
const reports = [
  'all',
  'components',
  'library-before',
  'library-after',
  'lookup-web',
  'lookup-sqlite',
  'restart/index',
  'restart/disk-before',
  'restart/disk-after',
  'restart/temporary-before',
  'restart/temporary-after',
];
for (const run of records.runs) {
  assert.match(run.label, /^[a-z0-9-]+$/);
  reports.push(run.label);
}
assert.equal(new Set(reports).size, 23);
for (const lang of ['en', 'fr']) {
  for (const report of reports) {
    const name = 'examples/' + lang + '/' + report + '.html';
    files.set(name, read(name));
  }
}
const title = 'HumanTest · What did your form actually save?';
const description =
  'Compare click and Enter across 12 web forms. Inspect duplicates, missing fields and records saved despite HTTP 500. Try the interactive demo without installing anything.';
const meta = `<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${site}">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<meta property="og:type" content="website">
<meta property="og:url" content="${site}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${site}social.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta property="og:image:alt" content="HTTP 500. Saved anyway. One form submission left one row in SQLite.">
<meta name="twitter:card" content="summary_large_image">`;
let html = read('index.html')
  .replace(/<title>[^<]+<\/title>/, meta)
  .replace('img-src data:', "img-src 'self' data:")
  .replace(
    '<!--REPOSITORY-->',
    `<a class="repo" href="${repo}">GitHub<svg class="i" aria-hidden="true"><use href="#open"/></svg></a>`,
  )
  .replace(
    '<!--INSTALL_METHODS-->',
    `<div id="install-methods" role="group" aria-label="Mode d’installation">
    <button type="button" data-method="skills">npx skills</button>
    <button type="button" data-method="zip" data-en="Skill ZIP">ZIP du skill</button>
  </div>`,
  )
  .replace(
    'href="#installer"><span data-en="Install">Installer',
    'href="#installer"><span data-en="Install with npx">Installer avec npx',
  )
  .replace('href="SHA256SUMS.txt"', 'href="' + release + 'SHA256SUMS.txt"');
for (const type of ['skill', 'source']) {
  const zip = 'HumanTest-' + version + '-' + type + '.zip';
  const hash = digest(fs.readFileSync(path.join(kit, zip)));
  assert(
    read('SHA256SUMS.txt')
      .split(/\r?\n/)
      .includes(hash + '  ' + zip),
    zip,
  );
  html = html.replace('href="' + zip + '"', 'href="' + release + zip + '"');
  assert(html.includes(release + zip));
}
assert(html.includes('id="install-methods"') && html.includes('class="repo"'));
files.set('index.html', html);
files.set('.nojekyll', '');
files.set(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${site}</loc></url></urlset>\n`,
);
files.set('icon.svg', fs.readFileSync(path.join(root, 'skills/humantest/assets/humantest.svg'), 'utf8'));
for (const [name, data] of files) {
  assert.doesNotMatch(
    data,
    /[a-z]:[\\/]+(?:Users|Skills)[\\/]|file:\/\/\/|127\.0\.0\.1:\d+|localhost:\d+|@@VERSION@@/i,
    name,
  );
}
files.set('social.png', fs.readFileSync(path.join(root, 'docs/media/social.png')));
fs.mkdirSync(target);
for (const [name, data] of files) {
  const dest = path.join(target, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data, { flag: 'wx' });
}
console.log('GitHub Pages', tag, files.size, 'files', target);
