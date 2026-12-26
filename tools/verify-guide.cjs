'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');

const [folder, ...rest] = process.argv.slice(2);
if (!folder || rest.length) throw new Error('node tools/verify-guide.cjs <newly-produced-kit-folder>');
const root = path.resolve(folder);
const file = (name) => path.join(root, name);
const entry = pathToFileURL(file('index.html')).href;
const data = JSON.parse(fs.readFileSync(file('examples/data/demos.json'), 'utf8'));
let controls = 0,
  links = 0,
  docs = 0;
const sizes = [320, 375, 640, 768, 921, 1024, 1280, 1440];
const errors = [];

async function verifyLayout(page, width) {
  await page.setViewportSize({ width, height: 880 });
  const failures = await page.evaluate(() => {
    const issues = [];
    if (document.documentElement.scrollWidth > innerWidth) issues.push('viewport');
    for (const el of document.querySelectorAll('button,a,select,h1,h2,h3,.copybox,.lab,.numbers>div')) {
      const rect = el.getBoundingClientRect();
      if (!rect.width) continue;
      if (rect.left < -0.5 || rect.right > innerWidth + 0.5) issues.push(el.tagName + ' outside screen');
      if (el.tagName !== 'SELECT' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0)
        issues.push(el.tagName + ' clipped ' + el.innerText.slice(0, 60));
    }
    return issues;
  });
  assert.deepEqual(failures, [], width + ' px · ' + page.url() + ' · ' + JSON.stringify(failures));
}

async function check() {
  for (const row of fs.readFileSync(file('SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/)) {
    const [sha, name] = row.split('  ');
    assert.match(name, /^HumanTest-[\d.]+-(?:skill|source)\.zip$/);
    assert.equal(
      createHash('sha256')
        .update(fs.readFileSync(file(name)))
        .digest('hex'),
      sha,
    );
  }
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      offline: true,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    context.on('request', (r) => {
      if (!/^(?:file|data|about):/.test(r.url())) errors.push('external-request');
    });
    // Exercise copy controls without replacing the operator's clipboard.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.testCopied = value;
          },
        },
      });
    });
    await page.goto(entry);
    const files = fs.readdirSync(root, { recursive: true }).filter((name) => name.endsWith('.html'));
    assert.ok(files.length >= 47);
    for (const language of ['fr', 'en']) {
      if (language === 'en') await page.locator('#language').click();
      assert.equal(await page.locator('html').getAttribute('lang'), language);
      const summary = JSON.parse(fs.readFileSync(file('examples/data/context.json'), 'utf8'));
      const explanation = (await page.locator('#context-size').textContent()).replace(/[\s,]/gu, '');
      assert.ok(
        explanation.includes(String(summary.reportBytes)) && explanation.includes(String(summary.summaryBytes)),
      );
      assert.equal(summary.apps.length, 12);
      if (fs.existsSync(file('examples/data/validation.json'))) {
        const measured = JSON.parse(fs.readFileSync(file('examples/data/validation.json'), 'utf8'));
        assert.equal(
          measured.engineSHA256,
          fs.readFileSync(file('examples/data/engine.sha256'), 'utf8').split(' ')[0],
        );
        const toggle = page.locator('#measures summary');
        await toggle.click();
        assert.ok(await page.locator('#measures a').isVisible());
        const copy = await page.locator('#measures').innerText();
        assert.ok(copy.includes(language === 'fr' ? 'redémarrage' : 'restart'));
        for (const result of [measured.sqliteWeb, measured.sqliteDirect]) {
          assert.ok(copy.includes(String(result.confirmedDurable)));
        }
        await toggle.click();
        controls++;
        if (measured.projection) {
          const faq = page.locator('#projection summary');
          await faq.click();
          const evidence = page.locator('#projection p');
          assert.ok(await evidence.isVisible());
          assert.ok(
            (await evidence.innerText()).includes(language === 'fr' ? 'deux villes' : 'two incorrect cities'),
          );
          await faq.click();
          controls++;
        }
      }
      for (const phase of ['before', 'after']) {
        const link = page.locator('[data-report="library-' + phase + '.html"]');
        assert.equal(await link.getAttribute('href'), 'examples/' + language + '/library-' + phase + '.html');
        assert.ok(fs.existsSync(file(await link.getAttribute('href'))));
        controls++;
      }
      for (const w of sizes) await verifyLayout(page, w);
      for (const w of [375, 1280]) {
        await page.setViewportSize({ width: w, height: 900 });
        for (const view of ['sqlite', 'web']) {
          const button = page.locator('[data-lookup="' + view + '"]');
          await button.click();
          assert.equal(await button.getAttribute('aria-pressed'), 'true');
          assert.equal(await page.locator('#lookup-rows tr').count(), 4);
          assert.equal(await page.locator('#lookup-rows td[data-good]').count(), view === 'web' ? 0 : 3);
          assert.equal(await page.locator('#lookup-rows td[data-unknown]').count(), view === 'web' ? 4 : 0);
          assert.equal(await page.locator('#lookup-rows td[data-bad]').count(), view === 'web' ? 1 : 2);
          const link = await page.locator('#lookup-report').getAttribute('href');
          assert.equal(link, 'examples/' + language + '/lookup-' + view + '.html');
          assert.ok(fs.existsSync(file(link)));
          controls++;
        }
        for (const run of data.runs) {
          await page.locator('#scenario').selectOption({ value: run.label });
          for (const group of run.results) {
            const select = page.locator('[data-gesture="' + group.gesture + '"]');
            await select.click();
            assert.equal(await select.getAttribute('aria-pressed'), 'true');
            assert.equal(await page.locator('[data-gesture][aria-pressed="true"]').count(), 1);
            const t = group.trials[0];
            assert.equal(await page.locator('#writes').textContent(), String(t.signals.writes));
            assert.equal(await page.locator('#records').textContent(), String(t.evidence.count ?? '?'));
            assert.ok((await page.locator('#explanation').textContent()).length > 35);
            const dest = await page.locator('#report').getAttribute('href');
            assert.equal(dest, 'examples/' + language + '/' + run.label + '.html');
            assert.ok(fs.existsSync(file(dest)));
            controls++;
          }
        }
      }
      for (const id of ['demo-command', 'install-command', 'prompt']) {
        await page.locator('[data-copy="' + id + '"]').click();
        assert.equal(await page.evaluate(() => window.testCopied), await page.locator('#' + id).textContent());
      }
      for (const name of ['.primary', '.more[data-report]', '#report', '#lookup-report']) {
        const refs = await page.locator(name).evaluateAll((list) => list.map((n) => n.href));
        assert.ok(refs.length);
        for (const href of refs) assert.ok(fs.existsSync(fileURLToPath(href)));
      }
    }
    for (const doc of files) {
      await page.goto(pathToFileURL(file(doc)).href);
      const result = await page.evaluate(() => ({
        refs: [...document.querySelectorAll('a[href]')].map((n) => n.href),
        badAnchors: [...document.querySelectorAll('a[href^="#"]')].filter(
          (a) => !document.getElementById(a.hash.slice(1)),
        ).length,
        missingText: /\b(?:NaN|undefined)\b|@@VERSION@@/.test(document.body.innerText),
      }));
      assert.equal(result.missingText, false, doc);
      assert.equal(result.badAnchors, 0, doc);
      for (const href of result.refs) {
        assert.match(href, /^file:/);
        const dest = fileURLToPath(href);
        const rel = path.relative(root, dest);
        assert.ok(
          rel && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel) && fs.statSync(dest).isFile(),
          doc,
        );
        links++;
      }
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(overflow, false, doc + ' ' + width);
      }
      docs++;
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ docs, links, controls, sizes, languages: 2, issues: errors.length }));
  } finally {
    await browser.close();
  }
}

check().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
