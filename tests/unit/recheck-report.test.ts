import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import type { RecheckOutcome, RecheckReason, RecheckReport, RecheckResult } from '../../src/core/checkpoint';
import { GESTURES, VERSION } from '../../src/core/types';
import { renderRecheckHtml, renderRecheckText } from '../../src/report/recheck';
import { renderHtml } from '../../src/report/html';

function result(outcome: RecheckOutcome, index = 0): RecheckResult {
  const missing = outcome === 'missing',
    unavailable = outcome === 'unknown';
  return {
    gesture: GESTURES[Math.floor(index / 2) % GESTURES.length],
    repeat: (index % 2) + 1,
    level: 'rest',
    outcome,
    stableReads: unavailable ? 0 : 2,
    sameIdentity:
      outcome === 'found' || outcome === 'changed' ? true : outcome === 'other-identity' ? false : undefined,
    count: missing ? 0 : unavailable ? null : outcome === 'multiple' ? 2 : 1,
    ...(unavailable ? { reason: 'limited' } : {}),
    fields: unavailable
      ? []
      : [
          { key: 'f1', kind: 'name', state: missing ? 'hidden' : 'equal' },
          {
            key: 'f2',
            kind: 'city',
            state: missing ? 'hidden' : outcome === 'changed' ? 'different' : 'equal',
          },
        ],
  };
}

export function laterReport(
  outcomes: RecheckOutcome[] = ['found', 'missing', 'changed', 'multiple', 'other-identity', 'unknown'],
): RecheckReport {
  const results = outcomes.map((o, i) => result(o, i));
  return {
    schema: 'humantest/recheck-v1',
    version: VERSION,
    language: 'fr',
    initialAt: '2026-12-24T22:00:11.045Z',
    generatedAt: '2026-12-25T09:07:54.512Z',
    elapsedMs: 1196,
    attempts: 8,
    reads: 2,
    status: results.some((r) => r.outcome !== 'found' && r.outcome !== 'unknown') ? 'issues' : 'partial',
    results,
  };
}

const renderers = [renderRecheckText, renderRecheckHtml];

test('later check compares eligible trials to the original attempts without claiming a restart or permanent loss', () => {
  const report = laterReport();
  const original = structuredClone(report);
  for (const render of renderers) {
    const value = render(report);
    assert.equal(value, render(report));
    assert.match(value, /6\/8 essais d’origine couverts/);
    assert.match(value, /2 lectures tentées/);
    assert.match(value, /aucune nouvelle soumission ni écriture/);
    assert.match(value, /ne peut pas vérifier si l’application a redémarré/);
    assert.match(value, /n’est pas nécessairement perdue/);
    assert.match(value, /22:00:11 UTC/);
    assert.match(value, /09:07:54 UTC/);
    for (const label of [
      'Retrouvée',
      'Introuvable',
      'Valeur différente',
      'Plusieurs fiches',
      'Autre identifiant',
      'Indéterminé',
      'Ville',
    ]) {
      assert.ok(value.includes(label), label);
    }
    assert.doesNotMatch(value, /\bNaN\b|\bundefined\b|\[object Object\]|\u001B/);
  }
  assert.deepEqual(report, original);
  report.language = 'en';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /6\/8 original trials covered/);
    assert.match(value, /no new submissions or writes/);
    assert.match(value, /cannot verify whether the app restarted/);
    assert.match(value, /A record missing now may still exist/);
    assert.match(value, /Different ID/);
    assert.doesNotMatch(value, /Frappe puis clic|Ville|Indéterminé|Relecture ultérieure/);
  }
});

test('same values are distinct from the same identity and partial coverage', () => {
  const report = laterReport(['found', 'found']);
  report.results[0].sameIdentity = undefined;
  report.results[0].level = 'graphql';
  report.results[1].level = 'html';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /La relecture reste partielle/);
    assert.match(value, /2\/8 essais/);
    assert.match(value, /API GraphQL/);
    assert.match(value, /Page HTML/);
    assert.match(value, /identifiant non comparable/);
  }
  assert.match(renderRecheckHtml(report), /L’identité de la fiche reste à confirmer/);
  report.attempts = 2;
  report.status = 'pass';
  for (const render of renderers) assert.match(render(report), /Toutes les valeurs contrôlées concordent/);
  report.results = [];
  report.status = 'partial';
  for (const render of renderers) assert.match(render(report), /Aucune fiche éligible/);
});

test('unavailable readings retain their specific explanations, with no interpolated private data', () => {
  const reasons: RecheckReason[] = [
    'form-changed',
    'query-unavailable',
    'limited',
    'unstable',
    'unreadable',
    'conflict',
    'wrong-scope',
    'stale',
    'no-identity',
  ];
  const report = laterReport(['unknown']);
  report.attempts = 1;
  report.reads = 0;
  for (const language of ['fr', 'en'] as const) {
    report.language = language;
    for (const render of renderers) {
      const outputs = new Set<string>();
      for (const reason of reasons) {
        report.results[0].reason = reason;
        outputs.add(render(report));
      }
      assert.equal(outputs.size, reasons.length);
    }
  }
  const secret = 'sensitive-999 \u001b[31m </span><script>alert(1)</script> https://example.invalid/private';
  Object.assign(report, {
    version: secret,
    generatedAt: secret,
    initialAt: secret,
    elapsedMs: secret,
    attempts: secret,
    reads: secret,
    nonce: secret,
    probes: [secret],
    targetTag: secret,
  });
  Object.assign(report.results[0], {
    gesture: secret,
    repeat: secret,
    level: secret,
    reason: secret,
    count: secret,
    stableReads: secret,
    identity: secret,
    path: secret,
    fields: [{ key: secret, kind: secret, state: secret, value: secret }],
  });
  for (const render of renderers) {
    assert.doesNotMatch(
      render(report),
      /sensitive-999|alert\(1\)|https?:|private|\u001b|nonce=|\/script><script/i,
    );
  }
  const html = renderRecheckHtml(report);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /style-src 'sha256-/);
  assert.match(html, /script-src 'sha256-/);
  assert.doesNotMatch(html, /<form\b|\bsrc=|url\(|fetch\(|<input\b/i);
});

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 840 });
  const spill = await page.evaluate(() => ({
    viewport: document.documentElement.scrollWidth > window.innerWidth,
    cells: [
      ...document.querySelectorAll('.check-value,.check-name,.state,.dates,.check-row summary,.check-legend'),
    ]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.textContent?.trim().slice(0, 40)),
  }));
  assert.deepEqual(spill, { viewport: false, cells: [] }, width + 'px ' + JSON.stringify(spill));
}

test(
  'standalone later report works offline, with keyboard controls, print, mobile and scriptless fallback',
  { timeout: 45000 },
  async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3500);
      await page.context().setOffline(true);
      const errors: string[] = [];
      page.on('request', (request) => errors.push(request.url()));
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      const report = laterReport();
      await page.setContent(renderRecheckHtml(report));
      const rows = page.locator('details.check-row');
      const active = page.locator('.check-row[open]');
      assert.equal(await rows.count(), 6);
      assert.equal(await active.count(), 1);
      assert.match(await active.locator('summary').innerText(), /Introuvable/);
      await active.locator('summary').focus();
      await page.keyboard.press('Enter');
      assert.equal(await active.count(), 0);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      assert.match(await active.locator('.details').innerText(), /Ville/);
      assert.equal(await active.locator('.fields .fail').count(), 1);
      for (const w of [1440, 1030, 860, 801, 701, 700, 520, 410, 375, 360, 320]) await fits(page, w);
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.locator('.check-row .details:visible').count(), 6);
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      assert.equal(await active.count(), 1);
      report.language = 'en';
      await page.setContent(renderRecheckHtml(report));
      for (const w of [320, 360, 701, 900, 1200]) await fits(page, w);
      // A preview that replaces the contents of the same page retains earlier CSP directives.
      await page.setContent(
        renderHtml({
          schema: 'humantest/v1',
          version: VERSION,
          chromium: '153.0',
          language: 'fr',
          runs: [],
          generatedAt: report.initialAt,
          elapsedMs: 0,
          settings: { gestures: ['click'], repetitions: 1, observationMs: 3200, settleMs: 640 },
        }),
      );
      assert.equal(await page.evaluate(() => document.styleSheets.length), 1);
      await page.setContent(renderRecheckHtml(report));
      assert.equal(await page.evaluate(() => document.styleSheets.length), 1);
      assert.deepEqual(errors, []);
      const plain = await browser.newPage({ javaScriptEnabled: false });
      await plain.setContent(renderRecheckHtml(report));
      await plain.locator('summary').first().click();
      assert.equal(await plain.locator('.check-row[open]').count(), 2);
      assert.equal(await plain.locator('#print:visible').count(), 0);
    } finally {
      await browser.close();
    }
  },
);
