import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { buildSync } from 'esbuild';
import { chromium, type Page } from 'playwright';
import { auditEvidence, compareEvidence } from '../../src/review/analyze';
import { MAX_EVIDENCE_BYTES, parseEvidence, parseJson } from '../../src/review/codec';

const csp =
  "default-src 'none'; style-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'";
const sample = (name: string) => readFileSync('distribution/examples/' + name + '.json');
const evidence = (name: string) => parseEvidence(parseJson(sample(name).toString('utf8')));
const file = (name: string, buffer: Buffer) => ({ name, buffer, mimeType: 'application/json' });

async function readDownload(page: Page, selector: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
  const path = await download.path();
  assert.ok(path);
  return { name: download.suggestedFilename(), bytes: readFileSync(path) };
}

async function fits(page: Page, widths: number[]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 850 });
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(scroll <= width, 'Content width ' + scroll + 'px at ' + width + 'px');
  }
}

test('browser explorer compares exports entirely offline after loading its assets', async (t) => {
  const js = buildSync({
    entryPoints: ['src/explorer/browser.ts'],
    bundle: true,
    minify: true,
    platform: 'browser',
    format: 'iife',
    write: false,
  });
  const files = new Map<string, [string, Buffer]>([
    ['/', ['text/html; charset=utf-8', readFileSync('src/explorer/index.html')]],
    ['/style.css', ['text/css', readFileSync('src/explorer/style.css')]],
    ['/browser.js', ['text/javascript', Buffer.from(js.outputFiles[0].contents)]],
    ['/icon.svg', ['image/svg+xml', readFileSync('skills/humantest/assets/humantest.svg')]],
  ]);
  for (const name of ['library-before', 'library-after', 'library-reduced', 'directory-500'])
    files.set('/examples/' + name + '.json', ['application/json', sample(name)]);
  const requests: string[] = [];
  const errors: string[] = [];
  // Native anchor downloads can bypass Playwright's fetch interception.
  // Serve the four exact public inputs and the application from an isolated origin.
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    requests.push(url.pathname);
    const response = files.get(url.pathname);
    if (!response || req.method !== 'GET' || (url.pathname !== '/' && url.search)) {
      errors.push('Unexpected request');
      res.writeHead(404).end();
      return;
    }
    if (url.pathname.startsWith('/examples/'))
      res.setHeader('Content-Disposition', 'attachment; filename="' + url.pathname.split('/').at(-1) + '"');
    res.writeHead(200, { 'Content-Type': response[0], 'Content-Security-Policy': csp });
    res.end(response[1]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await once(server, 'close');
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: 'en', serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (entry) => {
    if (entry.type() === 'error') errors.push(entry.text());
  });
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== origin || req.method() !== 'GET' || req.postData() !== null) {
      errors.push('Unexpected outbound request');
      await route.abort();
      return;
    }
    await route.continue();
  });
  const verdict = page.locator('.diagnosis');
  const result = async () => {
    const review = await readDownload(page, '.secondary');
    assert.equal(review.name, 'humantest-review.json');
    return parseJson(review.bytes.toString('utf8'));
  };
  await page.goto(origin + '/?lang=fr');
  await verdict.waitFor();
  const baseline = evidence('library-before'),
    fixed = evidence('library-after');
  const expected = compareEvidence(baseline, fixed, { sameScenario: true });
  assert.equal(expected.decision, 'fixed');
  assert.match(await verdict.innerText(), /éditeur relu/);
  assert.deepEqual(await result(), expected);
  assert.deepEqual(await page.locator('.ratio').allTextContents(), ['6/8', '8/8']);
  assert.equal(await page.locator('#files').isHidden(), true);
  const last = page.locator('[data-gesture="enter-field"]');
  await last.locator('summary').press('Enter');
  assert.match(await last.innerText(), /Éditeur/);
  assert.equal(await page.locator('.top a[href^="/guide"]').getAttribute('href'), '/guide?lang=fr');
  await page.locator('#language').click();
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
  assert.match(await last.innerText(), /Publisher/);
  assert.equal(await page.locator('footer a[href^="/terms"]').getAttribute('href'), '/terms?lang=en');
  assert.equal(await page.locator('footer a[href^="/privacy"]').getAttribute('href'), '/privacy?lang=en');
  await fits(page, [320, 490, 730, 850, 1280]);

  await page.locator('[data-case="reduced"]').click();
  await verdict.waitFor();
  assert.match(await verdict.innerText(), /Simulated/);
  assert.match(await verdict.innerText(), /omits the two/);
  assert.equal(await page.locator('.bars .skip').count(), 2);
  assert.deepEqual(
    await result(),
    compareEvidence(baseline, evidence('library-reduced'), { sameScenario: true }),
  );
  const example = await readDownload(page, '[download="library-reduced.json"]');
  assert.deepEqual(example.bytes, sample('library-reduced'));
  await page.locator('[data-case="error"]').click();
  await verdict.waitFor();
  assert.match(await verdict.innerText(), /500/);
  assert.match(await verdict.innerText(), /duplicate/i);
  assert.deepEqual(await result(), auditEvidence(evidence('directory-500')));
  await fits(page, [320, 768, 1440]);

  // No network use after switching to local files, including during downloads.
  await page.locator('#open').click();
  const local = requests.length;
  const before = page.locator('#before'),
    after = page.locator('#after'),
    same = page.locator('#same');
  const name = 'Example <publisher> #17.json';
  await before.setInputFiles(file(name, sample('library-before')));
  await verdict.waitFor();
  assert.deepEqual(await result(), auditEvidence(baseline));
  assert.equal(await page.locator('.slot publisher').count(), 0);
  assert.ok(!(await page.locator('#output').innerText()).includes(name));
  await after.setInputFiles(file('after.json', sample('library-after')));
  await same.waitFor();
  assert.equal(await same.isChecked(), false);
  assert.deepEqual(await result(), compareEvidence(baseline, fixed, { sameScenario: false }));
  await same.check();
  assert.deepEqual(await result(), expected);
  await page.locator('#language').click();
  assert.equal(await same.isChecked(), true);
  assert.deepEqual(await result(), expected);
  await fits(page, [320, 580, 768, 1280]);

  for (const [n, bytes] of [
    ['checkpoint.private.json', sample('library-after')],
    ['raw.json', readFileSync('tests/fixtures/review/library-after.json')],
    ['bad.json', Buffer.from('{"schema":"humantest/private-v1","note":"NEVER_DISPLAY"}')],
    ['large.json', Buffer.alloc(MAX_EVIDENCE_BYTES + 1)],
    ['bad-utf8.json', Buffer.from([0xff, 0xfe])],
  ] as const) {
    await after.setInputFiles(file(n, bytes));
    await page.locator('#after-error').waitFor();
    assert.equal(await same.isChecked(), false);
    assert.equal(await verdict.count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /NEVER_DISPLAY/);
    assert.equal(await page.locator('.secondary').count(), 0);
  }
  await after.setInputFiles(file('after.json', sample('library-after')));
  await same.waitFor();
  assert.equal(await same.isChecked(), false);
  await page.locator('.slot').first().locator('.clear').click();
  await verdict.waitFor();
  assert.equal(await same.isHidden(), true);
  assert.deepEqual(await result(), auditEvidence(fixed));

  // Reversing the order of the very same files is a regression, not a fix.
  await before.setInputFiles(file('before.json', sample('library-after')));
  await same.waitFor();
  await same.check();
  await page
    .locator('.drop')
    .last()
    .evaluate((drop, text) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([text], 'very-long-'.repeat(14) + 'later.json', { type: 'application/json' }),
      );
      drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    }, sample('library-before').toString('utf8'));
  await same.waitFor();
  assert.equal(await same.isChecked(), false);
  assert.match(await page.locator('.filename').last().innerText(), /^very-long-.+….+later\.json$/);
  await same.check();
  const reversed = compareEvidence(fixed, baseline, { sameScenario: true });
  assert.equal(reversed.decision, 'regression');
  assert.deepEqual(await result(), reversed);
  await fits(page, [320, 580, 1280]);
  assert.equal(requests.length, local);
  assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
  assert.equal(page.url(), origin + '/?lang=fr');
  await page.locator('#open').click();
  await verdict.waitFor();
  await page.locator('#open').click();
  assert.equal(await verdict.count(), 0);
  assert.equal(await page.locator('.slot.selected').count(), 0);
  assert.deepEqual(errors, []);
});
