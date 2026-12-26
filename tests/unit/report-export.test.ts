import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parse } from '../../src/cli/args';
import { review } from '../../src/cli/review';
import type { AuditReport } from '../../src/core/types';
import { renderHtml, renderRecheckHtml } from '../../src/report';
import { MAX_EVIDENCE_BYTES, parseEvidence, parseJson, projectReport } from '../../src/review/codec';
import library from '../fixtures/review/library-before.json';
import directory from '../fixtures/review/directory-500.json';

function campaign(source: typeof library | typeof directory = library): AuditReport {
  const report = structuredClone(source) as AuditReport;
  report.runs[0].label = 'private-campaign-402';
  return report;
}

test('only the validated projection is embedded, separate from both fixed scripts', () => {
  const report = campaign();
  const copy = structuredClone(report);
  const html = renderHtml(report);
  assert.deepEqual(report, copy);
  assert.equal(renderHtml(report), html);
  const embedded = html.match(/<template id="initial-evidence">([^<]+)<\/template>/)?.[1];
  assert.equal(embedded, JSON.stringify(projectReport(report)) + '\n');
  assert.doesNotMatch(
    embedded,
    /"label"|"version"|generatedAt|chromium|elapsedMs|observedMs|firstSeenMs|"detail"/,
  );
  assert.doesNotMatch(
    html,
    /private-campaign-402|checkpoint|unsafe-inline|\bsrc=|\burl\(|href=["'](?:https?:|data:)|fetch\(/i,
  );
  assert.match(html, /default-src 'none'; base-uri 'none'; form-action 'none'/);
  const scripts = (page: string) => page.match(/<script>[\s\S]*?<\/script>/g);
  assert.equal(scripts(html)?.length, 2);
  assert.deepEqual(scripts(html), scripts(renderHtml(campaign(directory))));
  const csp = (page: string) => page.match(/Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.equal(csp(html), csp(renderHtml({ ...report, runs: [] })));
});

test('multiple, empty, incompatible and private inputs keep their report but omit the export', () => {
  const report = campaign();
  const secret = '</template><script>leaked409()</script>';
  const mock = campaign();
  Object.assign(mock.runs[0].results[0].trials[0], { target: secret, payload: secret });
  const accessor = campaign();
  let accessed = false;
  Object.defineProperty(accessor, 'toJSON', {
    get() {
      accessed = true;
      return () => secret;
    },
  });
  const oversized = campaign();
  oversized.runs[0].label = 'x'.repeat(MAX_EVIDENCE_BYTES + 1);
  const privateReport = Object.assign(campaign(), { schema: 'humantest/private-v1', value: secret });
  const malformed = campaign();
  malformed.runs[0].results[0].trials[0].evidence.fields[0].key = secret;
  for (const bad of [
    { ...report, runs: [] },
    { ...report, runs: report.runs.concat(report.runs) },
    privateReport,
    mock,
    accessor,
    oversized,
    malformed,
  ]) {
    const html = renderHtml(bad);
    assert.match(html, /id="print"/);
    assert.doesNotMatch(html, /id="export-initial"|<template|createObjectURL|leaked409|xxxxxxx/);
  }
  assert.equal(accessed, false);
});

test('a later SQLite lookup never offers an initial report download', () => {
  const report = campaign();
  const html = renderRecheckHtml({
    schema: 'humantest/recheck-v1',
    lookup: true,
    language: 'fr',
    version: report.version,
    initialAt: report.generatedAt,
    generatedAt: '2026-12-26T12:00:00.000Z',
    elapsedMs: 1000,
    attempts: 1,
    reads: 2,
    status: 'pass',
    results: [
      { gesture: 'click', repeat: 1, level: 'sqlite', outcome: 'found', count: 1, stableReads: 2, fields: [] },
    ],
  });
  assert.match(html, /database-lookup/);
  assert.doesNotMatch(html, /id="export-initial"|<template|createObjectURL|humantest\/evidence-v1/);
});

test(
  'offline downloads match CLI bytes with keyboard or mouse on narrow and wide screens',
  { timeout: 45000 },
  async (t) => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'ht-report-export-'));
    t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
    writeFileSync(join(root, 'checkpoint.private.json'), 'never-copy-306');
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ acceptDownloads: true });
      await page.context().setOffline(true);
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      const requests: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      page.on('request', (r) => requests.push(r.url()));
      for (const [lang, label, file] of [
        ['fr', 'Exporter le bilan initial (JSON)', 'report.html'],
        ['en', 'Export initial report (JSON)', 'web.html'],
      ] as const) {
        const report = lang === 'fr' ? campaign() : campaign(directory);
        report.language = lang;
        if (file === 'web.html') delete report.runs[0].followUp;
        const input = join(root, 'report.json');
        const expected = join(root, lang + '.json');
        writeFileSync(input, JSON.stringify(report));
        await review(parse(['export', input, '--out', expected]));
        const html = join(root, file);
        writeFileSync(html, renderHtml(report));
        const url = pathToFileURL(html).href;
        await page.goto(url);
        const action = page.getByRole('button', { name: label, exact: true });
        await action.waitFor();
        for (const width of [320, 375, 600, 601, 701, 820, 821, 1280]) {
          await page.setViewportSize({ width, height: 840 });
          const fits = await action.evaluate((button) => {
            const box = button.getBoundingClientRect();
            const print = document.getElementById('print')!.getBoundingClientRect();
            return (
              document.documentElement.scrollWidth <= innerWidth &&
              box.width >= 44 &&
              box.height >= 34 &&
              box.right <= innerWidth &&
              box.left >= 0 &&
              (box.left >= print.right || box.top >= print.bottom) &&
              button.scrollWidth <= button.clientWidth
            );
          });
          assert.ok(fits, lang + ' at ' + width);
        }
        await page.setViewportSize({ width: lang === 'fr' ? 320 : 1280, height: 840 });
        await page.locator('#print').focus();
        await page.keyboard.press('Tab');
        assert.ok(await action.evaluate((button) => button === document.activeElement));
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          lang === 'fr' ? page.keyboard.press('Enter') : action.click(),
        ]);
        assert.equal(download.suggestedFilename(), 'humantest-initial.evidence.json');
        const bytes = readFileSync(await download.path());
        assert.deepEqual(bytes, readFileSync(expected));
        assert.deepEqual(parseEvidence(parseJson(bytes.toString(), MAX_EVIDENCE_BYTES)), projectReport(report));
        assert.doesNotMatch(bytes.toString(), /private-campaign-402|checkpoint|never-copy-306/);
        assert.match(
          await page.locator('#live').innerText(),
          lang === 'fr' ? /Téléchargement/ : /download requested/,
        );
        assert.equal(page.url(), url);
        assert.deepEqual(requests.splice(0), [url]);
        await page.emulateMedia({ media: 'print' });
        assert.equal(await page.locator('#export-initial').isVisible(), false);
        await page.emulateMedia({ media: 'screen' });
      }
      const staticPage = await browser.newPage({ javaScriptEnabled: false });
      await staticPage.context().setOffline(true);
      await staticPage.setContent(renderHtml(campaign()));
      assert.equal(await staticPage.locator('#export-initial').isVisible(), false);
      assert.ok(await staticPage.locator('article').isVisible());
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
