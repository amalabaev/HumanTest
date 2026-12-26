import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { renderHtml, renderText } from '../../src/report';
import {
  GESTURES,
  VERSION,
  type AuditReport,
  type Run,
  type Trial,
  type Verdict,
  type Level,
} from '../../src/core/types';
import type { Gesture } from '../../src/form/types';
import {
  counts,
  coverage,
  duration,
  numeric,
  observedCount,
  severityOf,
  version,
} from '../../src/report/presentation';
import { french, english, sensitiveActions } from '../../src/report/labels';
import { comparisonNotes, fieldComparisons } from '../../src/report/comparison';

function sample(gesture: Gesture, outcome: Verdict, level: Level, repeat: number): Trial {
  const repeated = ['duplicate', 'extra-signals'].includes(outcome);
  const missing = level === 'none' || level === 'form-only';
  const count = missing ? null : outcome === 'duplicate' ? 2 : outcome === 'unseen' ? 0 : 1;
  const skipped = outcome === 'skipped';
  const submits = skipped ? 0 : repeated ? 2 : 1;
  const writes = level === 'local-storage' ? 0 : submits;
  const fail = outcome === 'rejected';
  return {
    gesture,
    repeat,
    outcome,
    reasons: skipped
      ? ['ambiguous-gesture']
      : outcome === 'unseen'
        ? ['not-observed-in-window']
        : missing
          ? ['no-independent-read']
          : outcome === 'extra-signals'
            ? ['repeated-send']
            : [],
    signals: {
      submissions: submits,
      writes,
      accepted: fail ? 0 : writes,
      rejected: fail ? 1 : 0,
      failed: 0,
      readAttempts: missing ? 0 : 3,
      blocked: 0,
    },
    elapsedMs: 1763 + repeat * 11,
    observedMs: skipped ? 0 : 1270,
    firstSeenMs: missing || !count ? null : 258 + repeat * 9,
    evidence: {
      level,
      origin:
        level === 'local-storage'
          ? 'browser-store'
          : level === 'html'
            ? 'navigation'
            : missing
              ? null
              : 'observed-list',
      finding: !count
        ? 'unseen'
        : outcome === 'duplicate'
          ? 'multiple'
          : outcome === 'wrong-value'
            ? 'different'
            : 'match',
      basis: count ? 'token' : 'none',
      count,
      collection: !missing,
      stableReads: count ? 2 : 0,
      fields: !count
        ? []
        : [
            { key: 'f1', kind: 'name', state: 'equal' },
            { key: 'f2', kind: 'email', state: 'equal' },
            { key: 'f3', kind: 'city', state: outcome === 'wrong-value' ? 'different' : 'equal' },
          ],
    },
  };
}

function scenario(label: string, outcome: Verdict, level: Level = 'rest', whole = false): Run {
  const results = GESTURES.map((gesture) => {
    const verdict = whole || gesture === 'enter-field' ? outcome : 'confirmed';
    const trials = [sample(gesture, verdict, level, 1), sample(gesture, verdict, level, 2)];
    return {
      gesture,
      outcome: verdict,
      severity: severityOf(verdict),
      consistent: verdict !== 'unstable',
      repeats: 2,
      trials,
    };
  });
  return {
    label,
    kind: 'demo',
    results,
    elapsedMs: 12805,
    status: results.some((r) => r.severity === 'fail')
      ? 'issues'
      : results.some((r) => r.severity === 'skip' || r.severity === 'unknown')
        ? 'partial'
        : 'pass',
  };
}

export function demoReport(): AuditReport {
  return {
    schema: 'humantest/v1',
    version: VERSION,
    language: 'fr',
    generatedAt: '2026-12-25T07:17:26.145Z',
    chromium: '153.0.8010.12',
    elapsedMs: 124510,
    settings: { observationMs: 2500, settleMs: 600, repetitions: 2, gestures: [...GESTURES] },
    runs: [
      scenario('contacts', 'confirmed'),
      scenario('doublon', 'duplicate'),
      scenario('dedoublonne', 'extra-signals'),
      scenario('altere', 'wrong-value'),
      scenario('retard', 'confirmed'),
      scenario('brouillons', 'confirmed', 'local-storage'),
      scenario('fantome', 'unseen', 'rest', true),
      scenario('classique', 'observed', 'html'),
      scenario('incomplet', 'inconclusive', 'none', true),
    ],
  };
}

function wireReport(): AuditReport {
  const report = demoReport();
  report.runs = [scenario('local', 'wrong-value')];
  report.runs[0].kind = 'local';
  report.settings.fullWindow = false;
  for (const group of report.runs[0].results)
    for (const trial of group.trials) {
      trial.entry = 'dialog';
      trial.transmission = structuredClone(trial.evidence.fields).reverse();
      for (const field of trial.transmission) field.state = 'equal';
    }
  return report;
}

test('both formats are deterministic, self-contained and localized', () => {
  const report = demoReport();
  const original = structuredClone(report);
  const fr = renderHtml(report),
    text = renderText(report);
  assert.equal(fr, renderHtml(report));
  assert.equal(text, renderText(report));
  assert.deepEqual(report, original);
  assert.match(fr, /<html lang="fr">/);
  assert.match(fr, /Entrée dans le champ/);
  assert.match(fr, /Un seul geste, deux résultats/);
  assert.match(text, /Double création/);
  assert.match(text, /Donnée altérée/);
  assert.doesNotMatch(text, /\u001B/);
  assert.doesNotMatch(fr, /(?:src=|url\(|href=["']https?:|fetch\()/i);
  assert.match(fr, /default-src 'none'/);
  assert.match(fr, /script-src 'sha256-/);
  assert.match(fr, /style-src 'sha256-/);
  report.language = 'en';
  assert.match(renderHtml(report), /<html lang="en">/);
  assert.match(renderText(report), /Enter in field/);
  assert.doesNotMatch(renderHtml(report), /Entrée dans le champ|Démo locale|Conforme|Donnée altérée/);
});

test('public rendering ignores names, user-controlled metadata, paths and unrecognized reason strings', () => {
  const report = demoReport();
  const secret = 'private-detail-905 \u001b[42m <not-markup> /absolute/secret';
  const r = report.runs[0];
  report.generatedAt = report.version = report.chromium = secret;
  r.label = secret;
  r.results[0].trials[0].evidence.fields[0].key = secret;
  Object.assign(r.results[0].trials[0], {
    value: secret,
    reasons: [secret, '__proto__', 'sensitive-action'],
    detail: secret,
    observedMs: secret,
  });
  Object.assign(r.results[0].trials[0].evidence, {
    basis: secret,
    origin: secret,
    level: secret,
    records: [secret],
  });
  report.runs[1].kind = 'local';
  report.runs[1].label = 'contacts';
  report.runs[2].label = 'constructor';
  for (const output of [renderHtml(report), renderText(report)]) {
    assert.doesNotMatch(
      output,
      /private-detail|\/absolute\/secret|not-markup|__proto__|\u001b|constructor|Carnet de contacts/,
    );
    assert.match(output, /Formulaire local/);
    assert.match(output, /Démo locale/);
  }
});

test('skipped, partial, session and form-only measurements cannot establish a stored record count', () => {
  assert.equal(observedCount(sample('click', 'skipped', 'rest', 0)), null);
  const form = sample('click', 'observed', 'form-only', 1);
  form.evidence.count = 1;
  assert.equal(observedCount(form), null);
  const absent = sample('click', 'unseen', 'rest', 1);
  assert.equal(observedCount(absent), 0);
  const group = scenario('altere', 'wrong-value').results[3];
  group.trials[0].signals.writes = 2;
  group.trials[0].evidence.count = null;
  group.trials[1].evidence.fields[1].state = 'hidden';
  assert.deepEqual(counts(group), {
    submissions: '1',
    writes: '1–2',
    records: '1*',
    fields: '↕',
    sent: '—',
    different: true,
    hidden: true,
    countAvailable: true,
  });
  const report = demoReport();
  report.runs = [scenario('test', 'observed', 'session-storage', true)];
  assert.match(renderHtml(report), /session courante/);
  report.runs = [scenario('test', 'observed', 'form-only', true)];
  assert.match(renderHtml(report), /Une soumission ne prouve pas une sauvegarde/);
  assert.doesNotMatch(renderText(report), /fiche a été relue/);
  for (const trial of group.trials) for (const field of trial.evidence.fields) field.state = 'hidden';
  assert.equal(counts(group).fields, '—');
  for (const trial of group.trials) for (const field of trial.evidence.fields) field.state = 'different';
  assert.equal(counts(group).fields, '0/3');
});

test('interrupted journeys, sensitive actions and a single trial explain their limits in both formats', () => {
  const report = demoReport();
  const local = scenario('local', 'skipped', 'none', true);
  local.kind = 'local';
  local.results = local.results.slice(0, 1);
  const group = local.results[0],
    trial = group.trials[0];
  group.trials = [trial];
  group.repeats = 1;
  trial.reasons = ['sensitive-action'];
  report.runs = [local];
  assert.deepEqual(coverage(french, local, report.settings), {
    count: '0/8 essais effectués',
    single: false,
    omissions:
      '1 essai écarté · Essais non lancés · Clic, Frappe puis clic ×2, Entrée sur le bouton ×2, Entrée dans le champ ×2',
  });
  for (const detail of Object.keys(sensitiveActions) as (keyof typeof sensitiveActions)[]) {
    trial.detail = detail;
    for (const language of ['fr', 'en'] as const) {
      report.language = language;
      for (const output of [renderText(report), renderHtml(report)]) {
        assert.ok(output.includes(sensitiveActions[detail][language === 'fr' ? 0 : 1]));
      }
    }
  }
  report.settings.repetitions = 1;
  report.settings.gestures = ['click'];
  local.status = 'pass';
  Object.assign(group, {
    trials: [sample('click', 'confirmed', 'rest', 1)],
    outcome: 'confirmed',
    severity: 'pass',
  });
  for (const output of [renderText(report), renderHtml(report)]) {
    assert.match(output, /One trial per gesture/);
    assert.match(output, /1\/1 trial run/);
    assert.doesNotMatch(output, /Unstarted trials|Trial 2/);
  }
});

test('unstable gestures and repeated requests with a single result receive separate diagnoses', () => {
  const report = demoReport();
  const group = report.runs[1].results[3];
  group.outcome = 'unstable';
  group.severity = 'unknown';
  group.consistent = false;
  group.trials[0] = sample('enter-field', 'confirmed', 'rest', 1);
  report.runs = [{ ...report.runs[1], status: 'partial' }];
  for (const output of [renderText(report), renderHtml(report)]) {
    assert.match(output, /« Conforme » et « Doublon »/);
    assert.match(output, /1–2/);
  }
  report.runs = [scenario('dedoublonne', 'extra-signals', 'rest')];
  for (const output of [renderText(report), renderHtml(report)]) {
    assert.match(output, /Conforme avec réserve/i);
    assert.match(output, /Plusieurs envois, un seul résultat/);
  }
});

test('pagination is reported separately from repeat reads and cannot leak private read targets', () => {
  const report = demoReport();
  report.runs = [report.runs[0]];
  const evidence = report.runs[0].results[0].trials[0].evidence;
  assert.doesNotMatch(renderHtml(report), /Pages parcourues/);
  evidence.pages = 1;
  assert.doesNotMatch(renderHtml(report), /Pages parcourues/);
  evidence.pages = 3;
  assert.match(
    renderHtml(report),
    /Lectures identiques de suite<\/dt><dd>2<\/dd>[\s\S]+Pages parcourues<\/dt><dd>3<\/dd>/,
  );
  report.language = 'en';
  assert.match(renderHtml(report), /Pages checked<\/dt><dd>3<\/dd>/);
  Object.assign(evidence, { pages: '<private-link>', next: 'secret-address' });
  assert.doesNotMatch(renderHtml(report), /Pages checked|private-link|secret-address/);
});

test('field comparison follows opaque keys, handles hidden fields and avoids attributing a cause', () => {
  const report = wireReport();
  const group = report.runs[0].results[3];
  const trial = group.trials[0];
  trial.unchecked = 2;
  assert.deepEqual(fieldComparisons(french, trial), [
    { name: 'Nom', sent: 'equal', read: 'equal' },
    { name: 'E-mail', sent: 'equal', read: 'equal' },
    { name: 'Ville', sent: 'equal', read: 'different' },
  ]);
  for (const render of [renderHtml, renderText]) {
    const output = render(report);
    assert.match(output, /Valeur conforme à l’envoi, puis différente à la relecture pour « Ville »/);
    assert.match(output, /2 champs visibles/);
    assert.match(output, /Fenêtre de création ouverte/);
    assert.match(output, /Mode rapide/);
    assert.match(output, /données survivront à un redémarrage/);
    assert.doesNotMatch(output, /corruption|serveur a altéré/i);
  }
  assert.match(renderText(report), /Envoi\s+Relus/);
  trial.transmission![0].state = 'different';
  for (const output of [renderHtml(report), renderText(report)])
    assert.match(output, /dès l’envoi et aussi à la relecture pour « Ville »/);
  trial.transmission![0].state = 'hidden';
  assert.deepEqual(comparisonNotes(french, trial), []);
  trial.transmission![0].state = 'different';
  trial.transmission!.push({ ...trial.transmission![0], state: 'equal' });
  assert.deepEqual(comparisonNotes(french, trial), []);
  trial.transmission!.pop();
  const secret = 'private-field-148 </span><script>1</script>';
  trial.transmission![0].key = trial.evidence.fields[2].key = secret;
  Object.assign(trial.transmission![0], { value: secret, label: secret });
  Object.assign(trial, { entry: secret, unchecked: secret });
  report.settings.fullWindow = true;
  report.language = 'en';
  for (const output of [renderHtml(report), renderText(report)]) {
    assert.match(output, /Both the request and the readback differ/);
    assert.match(output, /survive a restart/);
    assert.doesNotMatch(output, /private-field-148|Quick mode|<script>1/);
  }
});

test('visible fields outside the check, no effect and records present before submit stay distinct', () => {
  const report = demoReport();
  report.runs = [scenario('local', 'observed', 'rest')];
  report.runs[0].kind = 'local';
  const group = report.runs[0].results[3];
  const trial = group.trials[0];
  trial.unchecked = 1;
  trial.reasons = ['unchecked-fields'];
  trial.entry = 'new-link';
  for (const output of [renderHtml(report), renderText(report)]) {
    assert.match(output, /Lien de création suivi/);
    assert.match(output, /1 champ visible, prérempli ou non piloté/);
  }
  trial.unchecked = undefined;
  trial.reasons = ['before-submit'];
  for (const output of [renderHtml(report), renderText(report)]) {
    assert.match(output, /fiche était visible avant la validation/);
    assert.match(output, /ne peut pas être attribué au geste/);
  }
  group.outcome = trial.outcome = 'inconclusive';
  trial.reasons = ['no-gesture-effect'];
  for (const output of [renderHtml(report), renderText(report)]) {
    assert.match(output, /Aucun envoi détecté/);
    assert.match(output, /Le clic de référence fonctionne/);
    assert.doesNotMatch(output, /Mode rapide/);
  }
  report.runs = [scenario('local', 'confirmed', 'local-storage', true)];
  assert.match(renderText(report), /Le stockage du navigateur ne confirme pas une sauvegarde côté serveur/);
});

test('time formatting, empty reports and irregular trials remain readable', () => {
  assert.equal(numeric(Number.NaN), null);
  assert.equal(numeric(-1), null);
  assert.equal(version('1.12.20-rc.3'), '1.12.20-rc.3');
  assert.equal(version('../123'), '—');
  assert.equal(duration(english, 900), '900 ms');
  assert.equal(duration(french, 1400), '1,4 s');
  assert.equal(duration(english, 65432), '1 min 5 s');
  const report = demoReport();
  report.runs = [];
  assert.match(renderText(report), /Aucun parcours/);
  assert.match(renderHtml(report), /Aucun parcours/);
  const local = scenario('local', 'skipped', 'none', true);
  local.kind = 'local';
  report.runs = [local];
  assert.match(renderText(report), /Écarté/);
  assert.match(renderHtml(report), /Aucun résultat à comparer/);
  for (const g of local.results) g.trials = [];
  assert.match(renderHtml(report), /Aucune mesure/);
  assert.match(renderText(report), /Aucun essai/);
});

test('every verdict gets its own usable local heading and every evidence level has a readable scope', () => {
  const report = demoReport();
  for (const verdict of [
    'confirmed',
    'observed',
    'extra-signals',
    'wrong-value',
    'duplicate',
    'rejected',
    'unseen',
    'inconclusive',
    'skipped',
    'unstable',
  ] as Verdict[]) {
    const run = scenario('local', verdict, 'rest', true);
    run.kind = 'local';
    report.runs = [run];
    for (const language of ['fr', 'en'] as const) {
      report.language = language;
      for (const value of [renderHtml(report), renderText(report)]) {
        assert.doesNotMatch(value, /\bundefined\b|\bNaN\b|\[object Object\]/);
      }
    }
  }
  for (const source of [
    'rest',
    'graphql',
    'html',
    'local-storage',
    'indexed-db',
    'session-storage',
    'form-only',
    'none',
  ] as const) {
    report.runs = [scenario('local', 'observed', source, true)];
    assert.doesNotMatch(renderHtml(report), /\bundefined\b|\bNaN\b|\[object Object\]/);
  }
});

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 860 });
  const overflow = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth > window.innerWidth,
    controls: [
      ...document.querySelectorAll('th,td,.pick-trial,.pick-gesture,summary,.fields li,.field-matrix [role]'),
    ]
      .filter((el) => el.clientWidth > 0 && el.clientWidth < el.scrollWidth - 2 && !el.closest('thead'))
      .map((el) => el.textContent?.trim().slice(0, 50)),
  }));
  assert.deepEqual(
    overflow,
    { page: false, controls: [] },
    'Viewport ' + width + ': ' + JSON.stringify(overflow),
  );
}

test('offline browser keyboard controls, navigation, screen widths and print', { timeout: 45000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
    await page.context().setOffline(true);
    page.setDefaultTimeout(3500);
    const errors: string[] = [];
    page.on('request', (r) => errors.push(r.url()));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.setContent(renderHtml(demoReport()));
    assert.equal(await page.locator('article:visible').count(), 1);
    assert.equal(await page.locator('article:visible h2').innerText(), 'Un seul geste, deux résultats');
    const table = page.locator('article:visible');
    assert.equal(await table.locator('.details:visible').count(), 1);
    assert.match(await table.locator('.trial:visible .source p').innerText(), /liste consultée/);
    assert.match(await table.locator('.trial:visible .reasons').innerText(), /Piste/);
    await table.locator('.pick-gesture').first().focus();
    await page.keyboard.press('ArrowDown');
    assert.match(await table.locator('.details:visible h3').innerText(), /Frappe puis clic/);
    await page.keyboard.press('End');
    assert.match(await table.locator('.details:visible h3').innerText(), /Entrée dans le champ/);
    await table.locator('.details:visible .pick-trial').first().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await table.locator('.details:visible .pick-trial[aria-pressed=true]').innerText(), 'Essai 2');
    await table.locator('.technical:visible summary').click();
    assert.equal(await table.locator('.technical dd:visible').count(), 12);
    await table.locator('.legend summary').click();
    assert.equal(await table.locator('.legend dd:visible').count(), 4);
    await page.locator('[data-nav="3"]').click();
    assert.match(await table.locator('h2').innerText(), /Ville/);
    assert.equal(await table.locator('.trial:visible .fields .fail').count(), 1);
    await page.keyboard.press('ArrowUp');
    assert.match(await table.locator('h2').innerText(), /Plusieurs envois/);
    for (const width of [
      1440, 1240, 1200, 1050, 1040, 1039, 880, 821, 820, 701, 700, 600, 410, 390, 375, 360, 320,
    ]) {
      await fits(page, width);
    }
    for (let i = 0; i < 9; i++) {
      await page.locator('select#cases').selectOption(String(i));
      assert.equal(await table.getAttribute('id'), 'case-' + i);
      await fits(page, 360);
    }
    await page.locator('select#cases').selectOption('1');
    await page.locator('article:visible tbody tr').nth(1).locator('td').first().click();
    assert.match(await table.locator('.details:visible h3').innerText(), /Frappe/);
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('article:visible').count(), 1);
    assert.equal(await page.locator('.details:visible').count(), 4);
    assert.equal(await page.locator('.trial:visible').count(), 8);
    await page.emulateMedia({ media: 'screen' });
    const local = demoReport();
    local.language = 'en';
    local.runs = [scenario('local', 'unstable', 'graphql')];
    local.runs[0].kind = 'local';
    await page.setContent(renderHtml(local));
    assert.equal(await page.locator('nav').count(), 0);
    assert.match(await page.locator('h2').innerText(), /Results vary/);
    await fits(page, 375);
    const sent = wireReport();
    sent.runs[0].results[3].trials[0].transmission![1].state = 'hidden';
    await page.setContent(renderHtml(sent));
    const matrix = page.getByRole('table', { name: 'Comparaison avec la saisie prévue' });
    assert.equal(await matrix.count(), 1);
    assert.equal(await matrix.getByRole('columnheader').count(), 3);
    assert.match(await matrix.getByRole('row', { name: /Ville/ }).innerText(), /Concordant\s+Différent/);
    assert.match(await matrix.getByRole('row', { name: /E-mail/ }).innerText(), /Non vérifié/);
    for (const w of [320, 360, 390, 701, 1040, 1320]) await fits(page, w);
    await page.locator('.details:visible .pick-trial').last().click();
    assert.doesNotMatch(await matrix.getByRole('row', { name: /E-mail/ }).innerText(), /Non vérifié/);
    assert.deepEqual(errors, []);
    const plain = await browser.newPage({ javaScriptEnabled: false });
    await plain.setContent(renderHtml(local));
    assert.equal(await plain.locator('.details:visible').count(), 4);
    assert.equal(await plain.locator('.trial:visible').count(), 8);
  } finally {
    await browser.close();
  }
});
