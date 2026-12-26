import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { auditEvidence, compareEvidence } from '../../src/review/analyze';
import { projectReport } from '../../src/review/codec';
import { renderReviewHtml, renderReviewText } from '../../src/review/render';
import { makeReviewView } from '../../src/review/view';
import type { ReviewResult } from '../../src/review/types';
import first from '../fixtures/review/library-before.json';
import second from '../fixtures/review/library-after.json';

const before = projectReport(first);
const after = projectReport(second);
const options = { sameScenario: true };
const fixed = () => compareEvidence(before, after, options);
const renderers = [renderReviewHtml, renderReviewText];

function missingGesture() {
  const cut = structuredClone(after);
  cut.settings.gestures = cut.settings.gestures.filter((g) => g !== 'enter-field');
  cut.trials = cut.trials.filter((r) => r.gesture !== 'enter-field');
  cut.followUp!.results = cut.followUp!.results.filter((r) => r.gesture !== 'enter-field');
  cut.followUp!.attempts = cut.followUp!.results.length;
  return compareEvidence(before, cut, options);
}

function failedResponse() {
  const failed = structuredClone(after);
  const row = failed.trials[5];
  row.outcome = 'inconclusive';
  row.retryRisk = true;
  row.signals = { ...row.signals, accepted: 0, rejected: 1, httpErrors: [500] };
  failed.status = 'issues';
  return auditEvidence(failed);
}

test('offline reviews give both sides of the library change and preserve evidence limits', () => {
  const result = fixed(),
    original = structuredClone(result);
  for (const render of renderers) {
    const fr = render(result, 'fr');
    assert.equal(render(result, 'fr'), fr);
    assert.match(fr, /Correction observée/);
    assert.match(fr, /Entrée dans le champ/);
    assert.match(fr, /Écart à la relecture · Éditeur/);
    assert.match(fr, /Envoi non vérifiable · Éditeur/);
    assert.match(fr, /Page HTML/);
    assert.match(fr, /Session neuve/);
    assert.match(fr, /Scénario commun déclaré/);
    assert.match(fr, /après redémarrage/);
    assert.doesNotMatch(fr, /undefined|\[object Object\]|\bNaN\b|\u001b/);
    const en = render(result, 'en');
    assert.match(en, /Enter in field/);
    assert.match(en, /Readback mismatch · Publisher/);
    assert.match(en, /Fresh session/);
    assert.doesNotMatch(en, /Entrée|après redémarrage|Éditeur|Essai/);
    assert.match(render(compareEvidence(after, before, options), 'en'), /A new issue appeared/);
    const one = render(auditEvidence(after), 'en');
    assert.match(one, /Verified within the tested scope/);
    assert.doesNotMatch(one, /Not in plan|same scenario declared/i);
  }
  const text = renderReviewText(result, 'fr');
  assert.match(text, /Avant · 6\/8/);
  assert.match(text, /Après · 8\/8/);
  const html = renderReviewHtml(result, 'fr');
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'sha256-/);
  assert.match(html, /style-src 'sha256-/);
  assert.doesNotMatch(html, /\bsrc=|\burl\(|href=["']https?:|fetch\(|unsafe-inline|humantest\/evidence-v1/i);
  assert.deepEqual(result, original);
});

test('a shorter plan and an unconfirmed scenario do not earn a successful comparison', () => {
  const cut = missingGesture();
  const unconfirmed = compareEvidence(before, after);
  assert.equal(cut.decision, 'incomplete');
  const view = makeReviewView(cut, 'fr');
  assert.equal(view.groups[view.active].after.ratio, '—');
  assert.equal(view.groups[view.active].gesture, 'enter-field');
  assert.equal(view.tone, 'unknown');
  for (const render of renderers) {
    const output = render(cut, 'fr');
    assert.match(output, /n’a pas été rejoué/);
    assert.match(output, /Hors du plan/);
    assert.doesNotMatch(output, /Correction observée/);
    assert.match(render(unconfirmed, 'en'), /--same-scenario/);
  }
  const web = makeReviewView(unconfirmed, 'en', 'web');
  assert.ok(web.notes.some((note) => note.includes('checkbox')));
  assert.ok(web.notes.every((note) => !note.includes('--same-scenario')));
  assert.ok(web.groups.every((row) => row.tone === 'unknown'));
  assert.match(renderReviewText(cut, 'fr'), /Après · 6\/6/);
});

test('a write error with a record takes priority, preserves order and never recommends resubmission', () => {
  const risk = failedResponse();
  const view = makeReviewView(risk, 'en');
  assert.equal(view.groups[view.active].gesture, 'enter-button');
  assert.equal(view.groups[view.active].details.length, 2);
  assert.match(view.warning, /HTTP 500.*Duplicate risk/);
  assert.equal(view.groups[view.active].after.ratio, '1/2');
  assert.equal(view.groups[view.active].details[0].after.tone, 'pass');
  assert.equal(view.groups[view.active].details[1].after.tone, 'fail');
  for (const render of renderers) {
    const output = render(risk, 'fr');
    assert.match(output, /HTTP 500/);
    assert.match(output, /Risque de doublon/);
    assert.match(output, /avant tout nouvel envoi/);
    assert.match(output, /Session neuve · Retrouvée/);
    assert.match(output, /Résultats variés/);
    assert.doesNotMatch(output, /Correction observée/);
  }
  const corrected = fixed();
  corrected.trials[6].before = risk.trials[5].after;
  assert.equal(makeReviewView(corrected, 'fr').warning, '');
});

test('missing, skipped, obscured and fresh-session measurements remain distinct', () => {
  const result = auditEvidence(after);
  Object.assign(result.trials[0].after!, {
    outcome: 'not-tested',
    status: 'incomplete',
    concerns: ['not-tested'],
  });
  Object.assign(result.trials[1].after!, { outcome: 'skipped', status: 'incomplete', concerns: ['skipped'] });
  Object.assign(result.trials[2].after!, {
    source: 'sqlite',
    hidden: ['city'],
    sentDifferent: ['company'],
    status: 'incomplete',
    concerns: ['unverified-fields'],
  });
  Object.assign(result.trials[3].after!, {
    recheck: 'missing',
    status: 'issue',
    concerns: ['recheck-missing'],
  });
  const view = makeReviewView(result, 'en');
  assert.equal(view.groups[0].details[0].after.title, 'Trial not run');
  assert.equal(view.groups[0].details[1].after.title, 'Skipped');
  assert.equal(view.groups[1].details[1].after.tone, 'fail');
  for (const render of renderers) {
    const en = render(result, 'en');
    assert.match(en, /Field hidden in at least one read · City/);
    assert.match(en, /Mismatch in request · Company/);
    assert.match(en, /Test SQLite database/);
    assert.match(en, /Fresh session · Missing now/);
  }
});

test('a confirmed duplicate and browser-local data retain their own scope in both views', () => {
  const result = failedResponse();
  const row = result.trials[5].after!;
  Object.assign(row, {
    source: 'indexed-db',
    outcome: 'duplicate',
    records: 2,
    writes: 0,
    httpErrors: [],
    concerns: ['extra-signals', 'duplicate'],
    recheck: undefined,
  });
  result.after.retryRisks = 0;
  result.concerns = row.concerns;
  for (const render of renderers) {
    const fr = render(result, 'fr');
    assert.match(fr, /Plusieurs fiches liées au même essai/);
    assert.match(fr, /Le stockage du navigateur ne confirme pas une sauvegarde côté serveur/);
    assert.doesNotMatch(fr, /doublon non établi|Risque de doublon|HTTP 500/);
    const en = render(result, 'en');
    assert.match(en, /Browser storage alone cannot verify/);
    assert.doesNotMatch(en, /duplicate unconfirmed/);
  }
});

test('no arbitrary data, event handlers, control characters or unknown labels reach either format', () => {
  const result = fixed();
  const tainted = 'private-4053\u001b[41m <img onerror=secret> https://private.invalid/';
  Object.assign(result, {
    decision: tainted,
    gaps: [tainted, '__proto__'],
    concerns: [tainted],
    note: tainted,
  });
  Object.assign(result.after, {
    requested: tainted,
    tested: tainted,
    verified: tainted,
    issues: tainted,
    incomplete: tainted,
  });
  Object.assign(result.trials[0], { gesture: tainted, repeat: tainted, change: tainted, gaps: [tainted] });
  Object.assign(result.trials[0].after!, {
    source: tainted,
    status: tainted,
    outcome: tainted,
    records: tainted,
    writes: tainted,
    sentDifferent: [tainted],
    hidden: [tainted],
    different: [tainted],
    sentHidden: [tainted],
    httpErrors: [tainted],
    concerns: [tainted, 'constructor'],
    recheck: tainted,
  });
  for (const render of renderers) {
    const out = render(result, 'fr');
    assert.doesNotMatch(
      out,
      /private-4053|onerror=|private\.invalid|\u001b|__proto__|constructor|undefined|\bNaN\b/,
    );
  }
});

async function checkFit(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const overflows = await page.evaluate(() => {
    const selectors =
      'body,main,h1,h2,h3,.grid,.metric,.score,.gesture,.marks,.state,.pair,.observation,p,li,button,footer';
    return Array.from(document.querySelectorAll(selectors))
      .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
      .map((node) => node.nodeName + '.' + node.className);
  });
  assert.deepEqual(overflows, [], 'At width ' + width + ' overflowing nodes ' + overflows.join(', '));
}

function repeated(): ReviewResult {
  const result = fixed();
  for (const initial of [...result.trials]) {
    for (const offset of [2, 4]) {
      const next = structuredClone(initial);
      next.repeat += offset;
      result.trials.push(next);
    }
  }
  return result;
}

test(
  'offline, keyboard, narrow screens, all repetitions, printing and scripting disabled',
  { timeout: 45000 },
  async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(3500);
      await page.context().setOffline(true);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('request', (r) => errors.push(r.url()));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await page.setContent(renderReviewHtml(fixed(), 'fr'));
      assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Imprimer' }).count(), 1);
      assert.equal(await page.locator('details[open]').count(), 1);
      assert.match(await page.locator('details[open]').innerText(), /Entrée dans le champ/);
      await page.locator('summary').first().focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('details[open]').count(), 2);
      await page.keyboard.press('Space');
      assert.equal(await page.locator('details[open]').count(), 1);
      await page.emulateMedia({ media: 'print' });
      assert.equal(await page.locator('.trial:visible').count(), 4);
      assert.equal(await page.locator('#print:visible').count(), 0);
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      assert.equal(await page.locator('details[open]').count(), 4);
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      assert.equal(await page.locator('details[open]').count(), 1);
      for (const result of [repeated(), failedResponse(), missingGesture(), compareEvidence(before, after)]) {
        for (const lang of ['fr', 'en'] as const) {
          await page.setContent(renderReviewHtml(result, lang));
          for (const width of [320, 375, 570, 571, 775, 776, 910, 1024, 1440]) await checkFit(page, width);
        }
      }
      assert.deepEqual(errors, []);
      const plain = await browser.newPage({ javaScriptEnabled: false });
      await plain.context().setOffline(true);
      await plain.setContent(renderReviewHtml(fixed(), 'en'));
      assert.equal(await plain.locator('#print:visible').count(), 0);
      assert.equal(await plain.locator('summary:visible').count(), 4);
      await plain.locator('summary').first().click();
      assert.equal(await plain.locator('details[open]').count(), 2);
    } finally {
      await browser.close();
    }
  },
);
