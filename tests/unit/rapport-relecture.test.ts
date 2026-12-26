import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import type { RecheckOutcome, RecheckResult, RecheckReport } from '../../src/core/checkpoint';
import { GESTURES, VERSION } from '../../src/core/types';
import { renderRecheckHtml, renderRecheckText } from '../../src/report/recheck';

const renderers = [renderRecheckHtml, renderRecheckText];
function row(index: number, outcome: RecheckOutcome, initial?: RecheckResult['initial']): RecheckResult {
  const absent = outcome === 'missing' || outcome === 'unknown';
  return {
    gesture: GESTURES[Math.floor(index / 2) % GESTURES.length],
    repeat: (index % 2) + 1,
    level: 'rest',
    outcome,
    ...(initial ? { initial, initialCount: initial === 'unseen' ? 0 : initial === 'duplicate' ? 3 : 1 } : {}),
    ...((outcome === 'found' || outcome === 'changed') && initial !== 'duplicate' && initial !== 'unseen'
      ? { sameIdentity: true }
      : {}),
    count: outcome === 'unknown' ? null : outcome === 'missing' ? 0 : outcome === 'multiple' ? 3 : 1,
    stableReads: outcome === 'unknown' ? 0 : 2,
    fields: [
      { kind: 'name', key: 'f1', state: absent ? 'hidden' : 'equal' },
      { kind: 'city', key: 'f2', state: absent ? 'hidden' : outcome === 'changed' ? 'different' : 'equal' },
    ],
  };
}
function report(
  results: RecheckResult[],
  status: RecheckReport['status'] = 'issues',
  attempts = results.length,
): RecheckReport {
  return {
    schema: 'humantest/recheck-v1',
    version: VERSION,
    language: 'fr',
    status,
    initialAt: '2026-12-24T18:00:00.000Z',
    generatedAt: '2026-12-25T10:00:00.000Z',
    elapsedMs: 830,
    attempts,
    reads: 2,
    results,
  };
}
function persistent() {
  return report(
    Array.from({ length: 8 }, (_, i) => (i < 6 ? row(i, 'found') : row(i, 'changed', 'wrong-value'))),
  );
}
function sql() {
  const rows: RecheckResult[] = [
    { ...row(0, 'found'), prior: 'inconclusive' },
    { ...row(1, 'changed'), prior: 'observed' },
    { ...row(2, 'multiple'), prior: 'duplicate' },
    { ...row(3, 'unknown'), prior: 'unseen', reason: 'not-located' },
    { ...row(4, 'unknown'), prior: 'rejected', reason: 'scope-ambiguous' },
    { ...row(5, 'found'), prior: 'wrong-value' },
  ];
  for (const r of rows) {
    r.level = 'sqlite';
    delete r.sameIdentity;
  }
  return { ...report(rows, 'issues', 8), lookup: true as const, reads: 12 };
}

function partialRow(index: number, maskedInitially = false): RecheckResult {
  const entry = row(index, 'found', maskedInitially ? 'observed' : undefined);
  entry.fields[1].state = 'hidden';
  entry.outcome = 'unknown';
  entry.reason = 'hidden-fields';
  return entry;
}
function maskedRows() {
  return report(
    Array.from({ length: 8 }, (_, i) => (i < 2 ? row(i, 'found', 'observed') : partialRow(i, true))),
    'partial',
  );
}
function maskedLookup() {
  const item = partialRow(0);
  item.level = 'sqlite';
  item.prior = 'observed';
  delete item.sameIdentity;
  return { ...report([item], 'partial'), lookup: true as const };
}

test('a visible record with hidden fields counts as partial, never as fully matching or missing', () => {
  const data = maskedRows();
  Object.assign(data.results[3].fields[1], {
    key: 'private-key',
    label: 'private-name',
    value: 'private-value',
  });
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /8\/8 fiches visibles · 2\/8 conformes · 6 vérifications partielles/);
    assert.match(value, /8 essais avec des champs masqués/);
    assert.match(value, /Une fiche est visible\. Champ masqué · Ville/);
    assert.match(value, /Tous les champs contrôlés sont maintenant lisibles/);
    assert.match(value, /si les valeurs masquées ont été enregistrées/);
    assert.doesNotMatch(value, /private-|Introuvable|Aucune lecture concluante|8\/8 conformes|écart de valeur/);
  }
  data.language = 'en';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /8\/8 visible records · 2\/8 matched · 6 partial checks/);
    assert.match(value, /Hidden field · City/);
    assert.match(value, /All checked fields are now visible/);
    assert.doesNotMatch(value, /Ville|private-|8\/8 matched/);
  }
});

test('only an attributed partial row counts as visible among inconclusive reads', () => {
  const unreadable = row(1, 'unknown');
  unreadable.reason = 'unstable';
  unreadable.count = 1;
  const data = report([partialRow(0), unreadable], 'partial');
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /1\/2 fiches visibles · 0\/2 conformes · 1 vérification partielle/);
    assert.match(value, /Au départ, chaque essai ci-dessus avait une seule fiche conforme/);
    assert.doesNotMatch(value, /Aucune lecture concluante|Valeur différente|2\/2 fiches visibles/);
  }
  data.results[0].count = null;
  for (const render of renderers) assert.match(render(data), /Aucune lecture concluante/);
});

test('all fields may be checked after a masked initial read without assuming a past mismatch', () => {
  const data = report([row(0, 'found', 'observed')], 'pass');
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /Les champs masqués au départ sont maintenant lisibles/);
    assert.match(value, /Des champs étaient masqués au départ/);
    assert.match(value, /Tous les champs contrôlés sont maintenant lisibles et correspondent à la saisie/);
    assert.doesNotMatch(value, /valeur différente|écart avec la saisie|avait une seule fiche conforme/i);
  }
  data.language = 'en';
  for (const render of renderers) assert.match(render(data), /Previously hidden fields are now visible/);
});

test('the first SQLite read can itself confirm a row but be unable to check a field', () => {
  const data = maskedLookup();
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /1\/1 fiche visible · 0\/1 conforme · 1 vérification partielle/);
    assert.match(value, /Avant · Observé/);
    assert.match(value, /Une ligne SQLite est visible\. Champ masqué · Ville/);
    assert.doesNotMatch(value, /Aucune lecture concluante|Non localisée|Des champs étaient masqués au départ/);
  }
  data.language = 'en';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /One SQLite row is visible\. Hidden field · City/);
    assert.match(value, /1\/1 visible record · 0\/1 matched · 1 partial check/);
  }
});

test('terminal groups identical notes, retaining each gesture, source and exact trial numbers', () => {
  const data = maskedRows();
  data.results[3].level = 'graphql';
  const value = renderRecheckText(data);
  assert.equal(value.match(/Champ masqué · Ville/g)?.length, 1);
  assert.equal(value.match(/Lecture partielle/g)?.length, 6);
  assert.match(value, /Frappe puis clic · API REST · Essai 1/);
  assert.match(value, /Frappe puis clic · API GraphQL · Essai 2/);
  assert.match(value, /Entrée sur le bouton · API REST · Essais 1, 2/);
  assert.match(value, /Entrée dans le champ · API REST · Essais 1, 2/);
  data.language = 'en';
  const english = renderRecheckText(data);
  assert.equal(english.match(/Hidden field · City/g)?.length, 1);
  assert.match(english, /Type then click · GraphQL API · Trial 2/);
  assert.match(english, /Enter on button · REST API · Trials 1, 2/);
});

test('two missing records and six partially visible records convey distinct findings', () => {
  const data = maskedRows();
  data.results[0] = row(0, 'missing');
  data.results[1] = row(1, 'missing');
  data.status = 'issues';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /2 fiches manquent à la relecture/);
    assert.match(value, /6\/8 fiches visibles · 0\/8 conformes · 6 vérifications partielles/);
    assert.match(value, /Une fiche absente à la relecture n’est pas nécessairement perdue/);
  }
  data.language = 'en';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /2 records could not be found/);
    assert.match(value, /6\/8 visible records · 0\/8 matched · 6 partial checks/);
    assert.match(value, /A record missing now may still exist/);
  }
});

test('both readings use the same intended input, and visible records need not be conformant', () => {
  const data = persistent();
  const original = structuredClone(data);
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /8\/8 fiches visibles · 6\/8 conformes/);
    assert.match(value, /8\/8 essais d’origine couverts/);
    assert.match(value, /2 essais avec écart de valeur/);
    assert.match(value, /2 fiches diffèrent de la saisie/);
    assert.match(value, /Ville/);
    assert.doesNotMatch(
      value,
      /depuis le contrôle initial|ont changé|chaque essai ci-dessus avait une seule fiche conforme/,
    );
  }
  assert.deepEqual(data, original);
  data.language = 'en';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /8\/8 visible records · 6\/8 matched/);
    assert.match(value, /2 records differ from the intended input/);
    assert.match(value, /2 trials with value mismatches/);
    assert.doesNotMatch(value, /since the original check|values have changed|Ville|valeur/);
  }
});

test('newly matching records keep the initial mismatch, duplicates or lack of visibility', () => {
  const data = report(
    [row(0, 'found', 'wrong-value'), row(1, 'found', 'duplicate'), row(2, 'found', 'unseen')],
    'pass',
  );
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /Les fiches correspondent maintenant à la saisie/);
    assert.match(value, /1 essai avec écart de valeur, 1 essai avec doublon, 1 essai sans fiche visible/);
    assert.match(value, /3 fiches au départ/);
    assert.match(value, /Aucune fiche visible au départ/);
    assert.match(value, /portant le même identifiant correspond maintenant à la saisie/);
    assert.doesNotMatch(value, /toujours conforme|L’identité de la fiche reste à confirmer/);
  }
  const text = renderRecheckText(data);
  assert.match(text, /3 Doublon +1 +— +2\/2 +Conforme/);
  assert.match(text, /0 Invisible +1 +— +2\/2 +Conforme/);
  const duplicate = report([row(0, 'multiple', 'duplicate')]);
  for (const render of renderers) {
    const value = render(duplicate);
    assert.match(value, /Plusieurs fiches correspondent toujours au même essai/);
    assert.doesNotMatch(value, /n’en avait qu’une|une seule fiche conforme/);
  }
});

test('a record invisible in both windows is unresolved, never treated as a disappearance', () => {
  const data = report([row(0, 'missing', 'unseen')], 'partial', 3);
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /1\/3 essais d’origine couverts/);
    assert.match(value, /Toujours invisible/);
    assert.match(value, /L’enregistrement reste incertain/);
    assert.doesNotMatch(value, /perdu|supprim|disparu|avait une seule fiche/i);
  }
  assert.match(renderRecheckHtml(data), /class="state unknown"/);
  data.language = 'en';
  for (const render of renderers) assert.match(render(data), /Still not visible/);
});

test('the first SQLite read uses web findings and has no pre-write counts or comparable IDs', () => {
  const data = sql();
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /Première lecture SQLite/);
    assert.match(value, /aucune nouvelle soumission ni écriture/);
    assert.match(value, /aucune mesure en base avant l’envoi/);
    assert.match(value, /identifiant SQLite antérieur comparable/);
    assert.match(value, /6\/8 essais d’origine couverts/);
    assert.match(value, /4\/6 essais avec fiche visible · 2\/6 conformes/);
    for (const verdict of ['Indéterminé', 'Observé', 'Doublon', 'Introuvable', 'Rejeté', 'Valeur différente'])
      assert.ok(value.includes('Avant · ' + verdict), verdict);
    assert.match(value, /Aucune ligne de la base consultée ne peut être attribuée à cet essai/);
    assert.match(value, /La base est inaccessible ou plusieurs sources sont possibles/);
    assert.doesNotMatch(value, /perdu|supprim|avait une seule fiche|même identifiant|Relecture ultérieure/);
  }
  data.language = 'en';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /First SQLite read/);
    assert.match(value, /no prior SQLite ID to compare/);
    assert.match(value, /Before · Inconclusive/);
    assert.match(value, /No row in the inspected database could be linked/);
    assert.match(value, /The database is unavailable or more than one source/);
    assert.doesNotMatch(value, /was lost|no longer matches|Record ID|Introuvable|Aucune/);
  }
});

test('both kinds of recheck discard arbitrary web findings and malformed history metadata', () => {
  const privateValue = 'secret-token </summary><script>unsafe()</script> https://invalid.example \u001b[31m';
  for (const data of [sql(), report([row(0, 'multiple', 'duplicate')])]) {
    for (const entry of data.results) {
      Object.assign(entry, {
        prior: privateValue,
        initialCount: privateValue,
        reason: privateValue,
        table: privateValue,
      });
    }
    for (const render of renderers)
      assert.doesNotMatch(render(data), /secret-token|unsafe\(\)|invalid\.example|\u001b|NaN|undefined/);
  }
});

test('an inaccessible SQLite source gives no negative record count or historic ID comparison', () => {
  const data = sql();
  data.results = data.results.filter((r) => r.reason === 'scope-ambiguous');
  data.status = 'partial';
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /Aucune lecture concluante/);
    assert.match(value, /1\/8 essais d’origine couverts/);
    assert.doesNotMatch(value, /0\/1 fiche visible|même identifiant|perte|disparu/);
  }
});

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 840 });
  const spill = await page.evaluate(() => ({
    body: document.documentElement.scrollWidth > innerWidth,
    parts: [
      ...document.querySelectorAll(
        '.check-labels,.check-name,.check-value,.state,.dates,.readback-total,.check-row summary,.check-legend',
      ),
    ]
      .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2)
      .map((n) => n.textContent?.trim().slice(0, 50)),
  }));
  assert.deepEqual(spill, { body: false, parts: [] }, width + 'px ' + JSON.stringify(spill));
}

test(
  'web and first SQLite checks remain legible offline, with keyboard, print and scriptless controls',
  { timeout: 45000 },
  async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const p = await browser.newPage();
      p.setDefaultTimeout(4000);
      await p.context().setOffline(true);
      const errors: string[] = [];
      p.on('request', (request) => errors.push(request.url()));
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text());
      });
      const states = [
        persistent(),
        maskedRows(),
        maskedLookup(),
        report([row(0, 'multiple', 'duplicate'), row(1, 'missing', 'unseen'), row(2, 'found', 'wrong-value')]),
        sql(),
      ];
      for (const data of states)
        for (const language of ['fr', 'en'] as const) {
          data.language = language;
          await p.setContent(renderRecheckHtml(data));
          assert.equal(await p.locator('.check-row[open]').count(), 1);
          if (data.lookup) {
            assert.equal(await p.locator('.prior').count(), data.results.length);
            assert.doesNotMatch(await p.locator('.check-labels').innerText(), /Identifiant|Record ID/);
          }
          for (const width of [1440, 1010, 830, 701, 700, 540, 395, 360, 320]) await fits(p, width);
          await p.locator('.check-row[open] summary').focus();
          await p.keyboard.press('Space');
          assert.equal(await p.locator('.check-row[open]').count(), 0);
          await p.keyboard.press('Enter');
          assert.equal(await p.locator('.check-row[open]').count(), 1);
        }
      await p.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      await p.emulateMedia({ media: 'print' });
      assert.equal(await p.locator('.check-row .details:visible').count(), 6);
      await p.emulateMedia({ media: 'screen' });
      await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      assert.equal(await p.locator('.check-row[open]').count(), 1);
      const plain = await browser.newPage({ javaScriptEnabled: false, offline: true });
      await plain.setContent(renderRecheckHtml(sql()));
      await plain.locator('summary').first().click();
      assert.equal(await plain.locator('.check-row[open]').count(), 2);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
