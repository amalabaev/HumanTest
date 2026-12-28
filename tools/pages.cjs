'use strict';
// Build the public site from a validated offline kit. Never publish the lab or a working tree.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { version } = require('../package.json');
// To reproduce the 0.3.0 site, extract the published v0.2.0-beta.2 kit, then run
// node tools/pages.cjs HumanTest-0.2.0 site v0.3.0-beta.1 <folder with the four ZIPs and SHA256SUMS.txt>
// The separate videos/ page is added at deployment. Never run code from the downloaded kit.
const [kit, output, tag, downloads, ...extra] = process.argv.slice(2);
if (!kit || !output || !tag || extra.length) {
  throw Error('node tools/pages.cjs <kit-directory> <new-site-directory> <release-tag> [release-directory]');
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
const bytes = (folder, name) => {
  const file = path.join(folder, name);
  assert(fs.lstatSync(file).isFile(), name);
  return fs.readFileSync(file);
};
const read = (name) => bytes(kit, name).toString('utf8');
const verifyZip = (folder, name, expected) => {
  const zip = bytes(folder, name);
  const hash = digest(zip);
  if (expected) assert.equal(hash, expected, name);
  const checksums = bytes(folder, 'SHA256SUMS.txt').toString('ascii').split(/\r?\n/);
  assert.deepEqual(
    checksums.filter((line) => line.endsWith('  ' + name)),
    [hash + '  ' + name],
    name,
  );
  return zip.length;
};
// An earlier engine is valid only for the immutable, published gallery below.
// A fresh recording must still match the local build.
const recordingVersion = downloads ? '0.2.0' : version;
const engineHash = downloads
  ? '7712ff42eaac8de20019aba4455f2b4a5896ff8fb249969de2e27455c295b628'
  : digest(bytes(root, 'skills/humantest/scripts/humantest.cjs'));
assert.equal(read('examples/data/engine.sha256').trim(), engineHash + '  humantest.cjs');
const records = JSON.parse(read('examples/data/demos.json'));
assert.equal(records.version, recordingVersion);
assert.equal(records.runs.length, 12);
assert.equal(records.runs.flatMap((r) => r.results.flatMap((g) => g.trials)).length, 96);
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
const offline = read('index.html');
if (downloads) {
  assert.equal(tag, 'v0.3.0-beta.1');
  // Pin the offline page and every public recording, including all 46 localized reports.
  const snapshot = createHash('sha256');
  const archive = new Map(files).set('index.html', offline);
  for (const key of [...archive.keys()].sort()) {
    snapshot.update(key + '\0' + digest(archive.get(key)) + '\n');
  }
  assert.equal(
    snapshot.digest('hex'),
    '3ecf2b0decc990e17d4e60be62bb9d2c2f5812c57c4c9febaf861d6c448d80a8',
    'Use the unmodified v0.2.0-beta.2 kit.',
  );
}
const title = 'HumanTest · What did your form actually save?';
const description = downloads
  ? 'Explore 12 form tests and compare reports in your browser. Catch missing checks, duplicate records and lost fields when users press Enter. No install needed.'
  : 'Compare click and Enter across 12 web forms. Inspect duplicates, missing fields and records saved despite HTTP 500. Try the interactive demo without installing anything.';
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
let html = offline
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
  const original = 'HumanTest-' + recordingVersion + '-' + type + '.zip';
  verifyZip(kit, original);
  const zip = 'HumanTest-' + version + '-' + type + '.zip';
  html = html.replace('href="' + original + '"', 'href="' + release + zip + '"');
  assert(html.includes(release + zip));
}
if (downloads) html = addComparison(html);
assert(html.includes('id="install-methods"') && html.includes('class="repo"'));
files.set('index.html', html);
files.set('.nojekyll', '');
const urls = downloads ? [site, site + 'videos/'] : [site];
files.set(
  'sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((url) => '<url><loc>' + url + '</loc></url>').join('')}</urlset>\n`,
);
files.set('icon.svg', fs.readFileSync(path.join(root, 'skills/humantest/assets/humantest.svg'), 'utf8'));
for (const [name, data] of files) {
  assert.doesNotMatch(
    data,
    /[a-z]:[\\/]+(?:Users|Skills)[\\/]|file:\/\/\/|127\.0\.0\.1:\d+|localhost:\d+|@@(?:VERSION|RELEASE|RECORDED)@@/i,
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

function addComparison(page) {
  // Pin the files linked from this historic gallery. Ignore any other release assets.
  const assets = {
    'HumanTest-0.3.0-skill.zip': 'd3a972e506e9620314510c7bbeb11ff6fcce2589616d945dba22cf24a83f5fa4',
    'HumanTest-0.3.0-source.zip': '540eac54a2fe7fa24401a2787f66cd483251b9638c8faf04e370d0fb2b9394d2',
    'HumanTest-0.3.0-mcp-local.zip': '65e740cd009cffb7fe7962f8e2829d33e04aa4b8b721a610ced098c7a36226aa',
    'HumanTest-exemples-MCP-0.3.0.zip': 'b612371a3a1215142da841561fb14335fcec96cf4b3eafa955b011f6aec5cf43',
  };
  const sizes = new Map();
  for (const [name, sha] of Object.entries(assets)) sizes.set(name, verifyZip(downloads, name, sha));
  const css = bytes(__dirname, 'showcase/pages.css').toString('utf8');
  const templates = bytes(__dirname, 'showcase/pages.html')
    .toString('utf8')
    .replaceAll('@@VERSION@@', version)
    .replaceAll('@@RECORDED@@', recordingVersion)
    .replaceAll('@@RELEASE@@', release);
  const fragment = (id) => {
    const [_, content] = templates.split('<template id="' + id + '">\n');
    assert(content?.includes('\n</template>'), id);
    return content.split('\n</template>')[0];
  };
  // Change display and delivery only. Keep the original DATA, evidence links and reports intact.
  const result = page
    .replace('</style>', css + '</style>')
    .replace('HumanTest<span>v0.2.0</span>', 'HumanTest<span data-en="0.3.0 beta 1">0.3.0 bêta 1</span>')
    .replace('<nav aria-label="Navigation">', '$&\n    <a href="#comparer" data-en="Compare">Comparer</a>')
    .replace('id="archive-size"', '$& data-bytes="' + sizes.get('HumanTest-0.3.0-skill.zip') + '"')
    .replace(/      <p class="detail" data-en="Explore real test results[^\n]+/, '$&\n' + fragment('links'))
    .replace('<span data-en="recorded trials">essais enregistrés</span>', '<span id="trial-caption"></span>')
    .replace('  <section class="wrap install split"', fragment('comparison') + '\n$&')
    .replace(/      <a class="more" href="[^"]+-source\.zip"[^\n]+/, fragment('downloads'))
    .replace(/      <p data-en="The examples above replay[^\n]+/, fragment('scope'))
    .replace('      <details>\n        <summary data-en="How much data', fragment('retry') + '\n$&')
    .replace(
      '<span>HumanTest · v0.2.0</span>',
      '<span data-en="HumanTest · 0.3.0 beta 1">HumanTest · 0.3.0 bêta 1</span>',
    )
    .replace(
      '<a href="' + release + 'SHA256SUMS.txt">SHA-256</a>\n</footer>',
      '<a href="' + repo + '/releases/tag/' + tag + '" data-en="Release notes">Notes de version</a>\n</footer>',
    )
    .replace(
      "    $('scenario').replaceChildren",
      `    for (const a of all('[data-lang-link]')) {
      const url = new URL(a.href);
      url.searchParams.set('lang', language);
      a.href = url.href;
    }
$&`,
    )
    .replace(
      /    if \(DATA\.sizes\.skill\)\n[^\n]+\n    \$\('trial-total'\).textContent = DATA.attempts;/,
      `    const bytes = Number($('archive-size').dataset.bytes);
    if (bytes) $('archive-size').textContent = Math.round(bytes / 1024) + t(' Kio', ' KiB');
    $('trial-total').textContent = DATA.attempts;
    $('trial-caption').textContent = t('essais sous v', 'trials on v') + DATA.version;`,
    );
  for (const name of [...sizes.keys(), 'SHA256SUMS.txt']) assert(result.includes(release + name), name);
  const recording = page.match(/<script>const DATA=[^\n]+;/);
  assert(recording && result.includes(recording[0]), 'Recorded data changed.');
  return result;
}
