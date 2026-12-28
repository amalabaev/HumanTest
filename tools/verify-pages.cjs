'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { chromium } = require('playwright');
const { version } = require('../package.json');

const [input, ...extra] = process.argv.slice(2);
if (!input || extra.length) throw Error('node tools/verify-pages.cjs <site-directory|public-url>');
const site = 'https://amalabaev.github.io/HumanTest/';
const live = input === site;
const widths = [320, 360, 375, 420, 421, 640, 641, 768, 769, 920, 921, 1024, 1280, 1440];

async function verifyComparison(page, base, lang) {
  const reports = 'https://humantest-reports.amalabaev.chatgpt.site/';
  const downloads = 'https://github.com/amalabaev/HumanTest/releases/download/v0.3.0-beta.1/';
  const hrefs = (selector) => page.locator(selector).evaluateAll((items) => items.map((a) => a.href).sort());
  const localized = '?lang=' + lang;
  assert.deepEqual(
    await hrefs('a[data-lang-link]'),
    [
      reports + localized,
      reports + localized + '&example=reduced',
      reports + localized + '&example=fix',
      reports + localized + '&example=error',
      reports + 'demo' + localized,
      reports + 'guide' + localized,
      base + 'videos/' + localized,
    ].sort(),
  );
  assert.deepEqual(
    await hrefs('a[href*="/releases/download/"]'),
    [
      'HumanTest-0.3.0-skill.zip',
      'HumanTest-0.3.0-source.zip',
      'HumanTest-0.3.0-mcp-local.zip',
      'HumanTest-exemples-MCP-0.3.0.zip',
      'SHA256SUMS.txt',
    ]
      .map((name) => downloads + name)
      .sort(),
  );
  assert.equal(await page.locator('#archive-size').textContent(), lang === 'fr' ? '292 Kio' : '292 KiB');
  assert.match(await page.locator('#trial-caption').textContent(), /v0\.2\.0$/);
  assert.deepEqual(await page.locator('#comparer .compare-grid b').allTextContents(), ['6/8', '6/6', '8/8']);
  assert.equal(await page.locator('#comparer .checks .missing').count(), 2);
  assert.equal(await page.locator('#comparer .checks .fail').count(), 2);
}

async function verify() {
  const browser = await chromium.launch();
  let server;
  try {
    let base = site;
    if (!live) {
      const files = new Map();
      const add = (name, type) =>
        files.set('/HumanTest/' + name, [fs.readFileSync(path.join(input, name)), type]);
      add('index.html', 'text/html; charset=utf-8');
      add('icon.svg', 'image/svg+xml');
      server = createServer((req, res) => {
        const key = req.url.split('?')[0];
        const entry = files.get(key === '/HumanTest/' ? key + 'index.html' : key);
        if (!entry) return res.writeHead(404).end();
        res.writeHead(200, { 'Content-Type': entry[1] }).end(entry[0]);
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      base = 'http://127.0.0.1:' + server.address().port + '/HumanTest/';
    }
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (!r.url().startsWith(base) || r.method() !== 'GET') errors.push(r.url());
    });
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push(r.url());
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copied = value;
          },
        },
      }),
    );
    const text = (id) => page.locator('#' + id).textContent();
    const attr = (selector, key) => page.locator(selector).getAttribute(key);
    const click = (selector) => page.locator(selector).click();
    assert.equal((await page.goto(base)).status(), 200);
    assert.equal(await attr('html', 'lang'), 'en');
    assert.equal(await text('trial-total'), '96');
    assert.equal(await page.locator('#scenario option').count(), 12);
    assert.equal(await text('records'), '2');
    assert.equal(await attr('.repo', 'href'), 'https://github.com/amalabaev/HumanTest');
    const primary = new URL(await attr('.primary', 'href'));
    assert.equal(primary.origin, 'https://github.com');
    assert.equal(primary.pathname.split('/').at(-1), 'HumanTest-' + version + '-skill.zip');
    assert.ok(primary.pathname.startsWith('/amalabaev/HumanTest/releases/download/v' + version));
    const recorded = await page.evaluate(() => DATA.version);
    if (recorded !== version) assert.equal(recorded, '0.2.0');
    assert.equal(await attr('meta[property="og:image"]', 'content'), site + 'social.png');
    await click('[data-gesture="click"]');
    assert.equal(await text('records'), '1');
    await page.selectOption('#scenario', 'erreur');
    await click('[data-lookup="sqlite"]');
    await click('#language');
    await click('[data-method="zip"]');
    await page.reload();
    assert.equal(await attr('html', 'lang'), 'fr');
    assert.equal(await page.locator('#scenario').inputValue(), 'erreur');
    assert.equal(await attr('[data-gesture="click"]', 'aria-pressed'), 'true');
    assert.equal(await attr('#lookup-report', 'href'), 'examples/fr/lookup-sqlite.html');
    assert.equal(await attr('[data-method="zip"]', 'aria-pressed'), 'true');
    for (const lang of ['fr', 'en']) {
      if (lang === 'en') await click('#language');
      if (recorded !== version) await verifyComparison(page, base, lang);
      for (const method of ['skills', 'zip']) {
        await click('[data-method="' + method + '"]');
        assert.equal(
          await text('install-command'),
          method === 'zip'
            ? 'node humantest/scripts/install.cjs --demo --lang ' + lang
            : 'npx skills add amalabaev/HumanTest --skill humantest -a codex',
        );
        assert.ok((await text('demo-command')).endsWith('example.cjs --lang ' + lang));
        for (const id of ['install-command', 'demo-command', 'prompt']) {
          await click('[data-copy="' + id + '"]');
          assert.equal(await page.evaluate(() => window.copied), await text(id));
        }
        for (const width of widths) {
          await page.setViewportSize({ width, height: 900 });
          const issues = await page.evaluate(() => {
            const bad = document.documentElement.scrollWidth > innerWidth ? ['page'] : [];
            for (const e of document.querySelectorAll('a,button,select,.copybox,.lab,h1,h2,h3')) {
              const rect = e.getBoundingClientRect();
              if (
                rect.width &&
                (rect.left < -0.5 ||
                  rect.right > innerWidth + 0.5 ||
                  (e.tagName !== 'SELECT' && e.clientWidth && e.scrollWidth > e.clientWidth + 2))
              )
                bad.push(e.tagName + ' ' + e.innerText.slice(0, 40));
            }
            return bad;
          });
          assert.deepEqual(issues, [], JSON.stringify({ lang, method, width, issues }));
        }
      }
    }
    await click('.secondary');
    assert.equal(await attr('[data-method="skills"]', 'aria-pressed'), 'true');
    await page.goto(base + '?case=missing&gesture=missing&lang=fr#demo');
    assert.equal(await attr('html', 'lang'), 'fr');
    assert.equal(await text('records'), '2');
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ base, version, recorded, languages: 2, installers: 2, widths, errors }));
  } finally {
    server?.close();
    await browser.close();
  }
}
verify().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
