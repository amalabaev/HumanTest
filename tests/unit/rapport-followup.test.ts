import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium, type Page } from 'playwright';
import { GESTURES, VERSION, type AuditReport, type Run, type Trial } from '../../src/core/types';
import type { RecheckOutcome, RecheckResult } from '../../src/core/checkpoint';
import { renderHtml, renderText } from '../../src/report';
import { firstGesture, firstTrial } from '../../src/report/presentation';

function initial(gesture: Trial['gesture'], repeat: number): Trial {
  return {
    gesture,
    repeat,
    outcome: 'confirmed',
    reasons: [],
    elapsedMs: 1361,
    observedMs: 911,
    firstSeenMs: 120,
    signals: { submissions: 1, writes: 1, accepted: 1, rejected: 0, failed: 0, readAttempts: 4, blocked: 0 },
    evidence: {
      level: 'rest',
      origin: 'observed-list',
      basis: 'token',
      finding: 'match',
      count: 1,
      collection: true,
      stableReads: 3,
      fields: [
        { key: 'f1', kind: 'name', state: 'equal' },
        { key: 'f2', kind: 'email', state: 'equal' },
        { key: 'f3', kind: 'city', state: 'equal' },
      ],
    },
  };
}

function later(trial: Trial, outcome: RecheckOutcome): RecheckResult {
  const fields = structuredClone(trial.evidence.fields);
  if (outcome === 'changed') fields[2].state = 'different';
  if (outcome === 'missing' || outcome === 'unknown') for (const field of fields) field.state = 'hidden';
  return {
    gesture: trial.gesture,
    repeat: trial.repeat,
    level: 'rest',
    outcome,
    fields,
    count: outcome === 'missing' ? 0 : outcome === 'multiple' ? 3 : outcome === 'unknown' ? null : 1,
    sameIdentity:
      outcome === 'other-identity' ? false : outcome === 'found' || outcome === 'changed' ? true : undefined,
    stableReads: outcome === 'unknown' ? 0 : 2,
    ...(outcome === 'unknown' ? { reason: 'form-changed' } : {}),
  };
}

function reportWith(outcomes: RecheckOutcome[], status: Run['status'], attempts = 8): AuditReport {
  const two = attempts === 2;
  const gestures: Trial['gesture'][] = two ? ['click', 'enter-field'] : [...GESTURES];
  const repetitions = two ? 1 : 2;
  const results: Run['results'] = gestures.map((gesture) => ({
    gesture,
    severity: 'pass',
    outcome: 'confirmed',
    consistent: true,
    repeats: repetitions,
    trials: Array.from({ length: repetitions }, (_, i) => initial(gesture, i + 1)),
  }));
  const trials = results.flatMap((g) => g.trials);
  const followUp: Run['followUp'] = {
    attempts,
    reads: outcomes.length ? 2 : 0,
    elapsedMs: outcomes.length ? 533 : 0,
    status,
    results: outcomes.map((outcome, index) => later(trials[index], outcome)),
  };
  return {
    schema: 'humantest/v1',
    version: VERSION,
    chromium: '153.0.8010.12',
    language: 'fr',
    generatedAt: '2026-12-25T09:00:11.014Z',
    elapsedMs: 11143,
    settings: { repetitions, gestures, observationMs: 960, settleMs: 210, fullWindow: true },
    runs: [{ kind: 'local', label: 'local', status, results, elapsedMs: 10675, followUp }],
  };
}

const renderers = [renderHtml, renderText];
const all = (outcome: RecheckOutcome) => Array<RecheckOutcome>(8).fill(outcome);
const mixed = () =>
  reportWith(['found', 'changed', 'missing', 'missing', 'multiple', 'other-identity', 'unknown'], 'issues');

function sqliteSubset() {
  const report = reportWith(all('found'), 'pass');
  const run = report.runs[0];
  run.label = 'sqlite';
  run.kind = 'demo';
  run.status = 'issues';
  const next = run.followUp!;
  next.results = next.results.slice(0, 6);
  next.attempts = 6;
  next.reads = 12;
  for (const row of next.results) {
    row.level = 'sqlite';
    delete row.sameIdentity;
  }
  for (const group of run.results) {
    const wrong = group.gesture === 'enter-field';
    if (wrong) {
      group.outcome = 'wrong-value';
      group.severity = 'fail';
    }
    for (const trial of group.trials) {
      const surface = structuredClone(trial.evidence);
      trial.database = { state: 'matched', reads: 5, surface };
      trial.evidence.level = 'sqlite';
      trial.evidence.origin = 'test-database';
      trial.transmission = structuredClone(trial.evidence.fields);
      if (wrong) {
        trial.outcome = 'wrong-value';
        trial.evidence.finding = 'different';
        trial.evidence.fields[2].state = 'different';
      }
    }
  }
  return report;
}

test('the new session can contradict positive initial reads without rewriting any gesture verdict', () => {
  const report = reportWith(['missing', 'found'], 'issues', 2);
  const r = report.runs[0];
  r.kind = 'demo';
  r.label = 'ecrasement';
  const copy = structuredClone(report);
  for (const render of renderers) {
    const output = render(report);
    assert.match(output, /Une seule fiche visible/);
    assert.match(output, /Une fiche est introuvable dans la nouvelle session/);
    assert.match(output, /Seule celle liée à « Entrée dans le champ » reste visible/);
    assert.match(output, /1\/2 fiches confirmées · 1 à vérifier/);
    assert.match(output, /Les données visibles peuvent varier selon la session/);
    assert.match(output, /Une absence ne prouve pas une perte définitive/);
    assert.match(output, /Sans ressaisie ni nouvel envoi · 2 lectures · 533 ms/);
    assert.doesNotMatch(output, /Les gestes donnent le résultat attendu|a été écrasée|a été supprimée/);
    assert.ok(output.indexOf('Nouvelle session du navigateur') < output.indexOf('Contrôle initial'));
    assert.equal(output, render(report));
  }
  const text = renderText(report);
  assert.match(text, /Clic · Essai 1 · API REST · Introuvable/);
  assert.match(text, /Entrée dans le champ · Essai 1 · API REST · Retrouvée · Même identifiant/);
  assert.equal(text.match(/Conforme$/gm)?.length, 2);
  assert.deepEqual(report, copy);
  report.language = 'en';
  for (const render of renderers) {
    const output = render(report);
    assert.match(output, /Only the last record is visible/);
    assert.match(output, /One record was not found in the fresh session/);
    assert.match(output, /1\/2 records verified · 1 to verify/);
    assert.match(output, /Different sessions can show different data/);
    assert.match(output, /does not prove that the data will survive a restart/);
    assert.doesNotMatch(output, /Relecture ultérieure|Entrée dans le champ|first read was overwritten/);
  }
});

test('session isolation stays partial, absent targets are distinct from absent records', () => {
  const partial = reportWith(all('missing'), 'partial');
  assert.match(renderHtml(partial), /class="follow-up unknown"/);
  for (const render of renderers) {
    const value = render(partial);
    assert.match(value, /0\/8 fiches confirmées · 8 à vérifier/);
    assert.match(value, /contrôle partiel/i);
    assert.doesNotMatch(value, /anomalie|perdues|écrasées/i);
  }
  const limited = reportWith(['found', 'found', 'unknown'], 'partial');
  for (const render of renderers) {
    const value = render(limited);
    assert.match(value, /2\/8 fiches confirmées · 6 à vérifier/);
    assert.match(value, /5 fiches n’ont pas pu être ciblées ou relues/);
    assert.match(value, /ne permet plus de reconstituer la saisie initiale/);
    assert.doesNotMatch(value, /Introuvable/);
  }
  const empty = reportWith([], 'partial');
  for (const render of renderers) {
    const value = render(empty);
    assert.match(value, /La vérification se limite aux premières lectures/);
    assert.match(value, /Aucune lecture/);
    assert.doesNotMatch(value, /Introuvable|Les gestes donnent le résultat attendu/);
  }
});

test('different kinds of changes identify their original gesture, repeat, field category and source', () => {
  const report = mixed(),
    r = report.runs[0];
  const rows = r.followUp!.results;
  rows[1].level = 'graphql';
  rows[4].level = 'html';
  assert.equal(firstGesture(r), 0);
  assert.equal(firstTrial(r.results[0], r), 1);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /5 écarts après la série d’essais/);
    assert.match(value, /7\/8 essais couverts/);
    assert.match(value, /4\/7 essais avec fiche visible · 1\/7 conformes/);
    for (const word of [
      'Essais 1, 2',
      'Valeur différente',
      'Ville',
      'API GraphQL',
      'Page HTML',
      'Plusieurs fiches',
      '3 contre 1 au départ',
      'Autre identifiant',
      'Indéterminé',
      'Une fiche n’a pas pu être ciblée',
    ]) {
      assert.ok(value.includes(word), word);
    }
  }
  const good = reportWith(all('found'), 'pass');
  const normal = structuredClone(good.runs[0]);
  delete normal.followUp;
  good.runs.unshift(normal);
  good.runs.push(r);
  for (const render of renderers) {
    const value = render(good);
    assert.match(value, /5 écarts après la série d’essais/);
    assert.match(value, /8\/8 fiches retrouvées/);
  }
  assert.match(renderText(good), /Avec anomalie 1/);
  assert.match(renderHtml(good), /id="case-2" data-case data-active="true"/);
});

test('a changed field and a verified record ID are independent observations', () => {
  const report = reportWith(['found', 'changed'], 'issues', 2);
  const run = report.runs[0],
    row = run.followUp!.results[1];
  assert.equal(firstGesture(run), 1);
  for (const language of ['fr', 'en'] as const) {
    report.language = language;
    const heading =
      language === 'fr' ? 'Une fiche présente un écart à la relecture' : 'A record differs on readback';
    const description = language === 'fr' ? 'Ville · Même identifiant' : 'City · Same record ID';
    row.sameIdentity = true;
    for (const render of renderers) {
      const output = render(report);
      assert.ok(output.includes(heading));
      assert.ok(output.includes(description));
    }
    delete row.sameIdentity;
    for (const render of renderers) assert.ok(!render(report).includes(description));
  }
});

test('initial issues keep their own lead and legacy runs keep the original layout', () => {
  const report = reportWith(['found', 'missing'], 'issues', 2);
  const run = report.runs[0],
    g = run.results[0],
    trial = g.trials[0];
  trial.outcome = g.outcome = 'duplicate';
  g.severity = 'fail';
  trial.evidence.count = 2;
  trial.evidence.finding = 'multiple';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Un seul geste, deux résultats/);
    assert.match(value, /1\/2 fiches confirmées · 1 à vérifier/);
  }
  delete run.followUp;
  for (const render of renderers)
    assert.doesNotMatch(render(report), /Nouvelle session du navigateur|Diagnostic initial/);
});

test('SQLite, supplementary sources and page exit remain independent of the session check', () => {
  const report = reportWith(['missing', 'found'], 'issues', 2);
  const run = report.runs[0];
  for (const row of run.followUp!.results) {
    row.level = 'sqlite';
    delete row.sameIdentity;
  }
  for (const group of run.results)
    for (const trial of group.trials) {
      const surface = structuredClone(trial.evidence);
      surface.fields[2].state = 'different';
      surface.finding = 'different';
      trial.database = { state: 'matched', reads: 6, surface };
      trial.evidence.level = 'sqlite';
      trial.evidence.origin = 'test-database';
    }
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Une fiche est introuvable dans SQLite/);
    assert.match(value, /SQLite et l’API REST divergent pour Ville/);
    assert.doesNotMatch(value, /Les données visibles peuvent varier selon la session/);
  }
  assert.match(renderHtml(report), /Lectures SQLite, contrôle initial inclus<\/dt><dd>6/);
  const basic = reportWith(['found', 'found'], 'pass', 2);
  delete basic.runs[0].followUp;
  const trial = basic.runs[0].results[0].trials[0];
  trial.evidence.origin = 'list-and-detail';
  for (const render of renderers) assert.equal(render(basic).match(/Le nombre vient de la liste/g)?.length, 1);
  trial.evidence.origin = 'browser-store';
  trial.evidence.level = 'local-storage';
  for (const state of ['verified', 'changed', 'unavailable'] as const) {
    trial.afterExit = state;
    for (const language of ['en', 'fr'] as const) {
      basic.language = language;
      for (const render of renderers) {
        const value = render(basic);
        assert.match(
          value,
          language === 'fr' ? /après avoir quitté la page du formulaire/ : /after leaving the form page/,
        );
        assert.doesNotMatch(value, /after closing the browser|après fermeture du navigateur/i);
      }
    }
  }
});

test('a successful subset does not hide a prior mismatch or imply all trials were checked again', () => {
  const report = sqliteSubset();
  for (const render of renderers) {
    const output = render(report);
    assert.match(output, /SQLite sans liste publique/);
    assert.match(output, /8\/8 essais effectués/);
    assert.match(output, /6\/8 essais couverts/);
    assert.match(output, /Fiches conformes au départ · 6\/6 retrouvées/);
    assert.match(output, /La valeur du champ « Ville » diffère/);
    assert.ok(output.indexOf('« Ville » diffère') < output.indexOf('6/6 retrouvées'));
    assert.match(output, /SQLite et l’API REST divergent pour Ville/);
    assert.doesNotMatch(output, /Les gestes donnent le résultat attendu|Même identifiant/);
  }
  report.language = 'en';
  assert.match(renderHtml(report), /SQLite without a list view/);
  assert.match(renderText(report), /Initially verified records · 6\/6 found/);
});

function fullSqlite() {
  const report = sqliteSubset();
  const run = report.runs[0],
    next = run.followUp!;
  next.attempts = 8;
  next.reads = 16;
  next.status = 'issues';
  for (const trial of run.results.at(-1)!.trials) {
    const result = later(trial, 'changed');
    result.initial = 'wrong-value';
    result.initialCount = 1;
    result.level = 'sqlite';
    delete result.sameIdentity;
    next.results.push(result);
  }
  return report;
}

function revisitIssue(before: NonNullable<RecheckResult['initial']>, now: RecheckOutcome) {
  const freshStatus = now === 'found' ? 'pass' : now === 'missing' ? 'partial' : 'issues';
  const report = reportWith(['found', now], freshStatus, 2);
  const run = report.runs[0],
    group = run.results[1],
    trial = group.trials[0],
    recheck = run.followUp!.results[1];
  run.status = before === 'unseen' && freshStatus !== 'issues' ? 'partial' : 'issues';
  group.outcome = trial.outcome = before;
  group.severity = before === 'unseen' ? 'unknown' : 'fail';
  trial.evidence.finding = before === 'unseen' ? 'unseen' : before === 'duplicate' ? 'multiple' : 'different';
  trial.evidence.count = before === 'unseen' ? 0 : before === 'duplicate' ? 3 : 1;
  if (before === 'wrong-value') trial.evidence.fields[2].state = 'different';
  if (before === 'unseen') for (const field of trial.evidence.fields) field.state = 'hidden';
  recheck.initial = before;
  recheck.initialCount = trial.evidence.count;
  if (before !== 'wrong-value') delete recheck.sameIdentity;
  return report;
}

test('a fresh session counts visible trials separately from matched values and preserves the initial issue', () => {
  const report = fullSqlite();
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /8\/8 fiches visibles · 6\/8 conformes/);
    assert.match(value, /Écart avec la saisie dès le contrôle initial/);
    assert.match(value, /Valeur différente/);
    assert.doesNotMatch(value, /6\/6 retrouvées|Le résultat a changé|au départ sont ciblées/);
  }
  for (const [before, description] of [
    ['wrong-value', 'Écart initial, fiche conforme à la relecture'],
    ['duplicate', 'Doublon initial, une seule fiche à la relecture'],
    ['unseen', 'Une fiche visible seulement au second contrôle'],
  ] as const) {
    const result = revisitIssue(before, 'found');
    for (const render of renderers) {
      const value = render(result);
      assert.ok(value.includes(description), description);
      assert.match(value, /2\/2 fiches visibles · 2\/2 conformes/);
      assert.match(value, /Contrôle initial/);
      assert.doesNotMatch(value, /Les gestes donnent le résultat attendu|reste introuvable/);
    }
    result.language = 'en';
    for (const render of renderers) assert.match(render(result), /2\/2 visible records · 2\/2 matched/);
  }
});

test('still unseen and persistent duplicates are not newly missing or newly duplicated records', () => {
  const unseen = revisitIssue('unseen', 'missing');
  const duplicate = revisitIssue('duplicate', 'multiple');
  for (const render of renderers) {
    const missing = render(unseen);
    assert.match(missing, /Toujours invisible/);
    assert.match(missing, /deux contrôles sans fiche visible/);
    assert.doesNotMatch(missing, /perte définitive|disparition|deux fiches étaient conformes/);
    const repeated = render(duplicate);
    assert.match(repeated, /3 fiches aux deux contrôles/);
    assert.doesNotMatch(repeated, /contre 1 au départ|une fiche conforme par essai/);
  }
});

test('a corrected repeat does not hide a second repeat still differing from the input', () => {
  const report = fullSqlite(),
    run = report.runs[0];
  const first = run.followUp!.results[6];
  first.outcome = 'found';
  first.fields[2].state = 'equal';
  assert.equal(firstTrial(run.results[3], run), 1);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /8\/8 fiches visibles · 7\/8 conformes/);
    assert.match(value, /La valeur du champ « Ville » diffère/);
    assert.doesNotMatch(value, /Écart initial, fiche conforme à la relecture/);
  }
});

function retryCase() {
  const report = reportWith(['found', 'found'], 'pass', 2);
  const run = report.runs[0],
    group = run.results[1],
    trial = group.trials[0];
  run.status = 'partial';
  group.severity = 'unknown';
  trial.outcome = group.outcome = 'inconclusive';
  trial.retryRisk = true;
  trial.reasons = ['disagreement'];
  trial.signals.accepted = 0;
  trial.signals.failed = 1;
  trial.signals.httpErrors = [500];
  return report;
}

function maskedSession(partial: number, previouslyMasked = true, pair = false) {
  const report = pair
    ? reportWith(['found', 'missing'], 'issues', 2)
    : reportWith(all('found'), partial ? 'partial' : 'pass');
  const run = report.runs[0],
    next = run.followUp!;
  if (previouslyMasked) {
    if (!pair) run.status = 'partial';
    for (const group of run.results) {
      group.outcome = 'observed';
      group.severity = 'unknown';
      for (const trial of group.trials) {
        trial.outcome = 'observed';
        trial.reasons = ['some-fields-hidden'];
        trial.evidence.finding = 'insufficient';
        trial.evidence.fields[2].state = 'hidden';
      }
    }
    for (const r of next.results) {
      r.initial = 'observed';
      r.initialCount = 1;
    }
  }
  for (const r of next.results.slice(0, partial)) {
    r.outcome = 'unknown';
    r.reason = 'hidden-fields';
    r.fields[2].state = 'hidden';
  }
  return report;
}

test('masked records stay visible in the new session, without turning partial reads into passes', () => {
  for (const before of [true, false]) {
    const report = maskedSession(6, before);
    for (const render of renderers) {
      const value = render(report);
      assert.match(value, /8\/8 fiches visibles · 2\/8 conformes · 6 vérifications partielles/);
      assert.match(value, /Des champs masqués limitent la vérification/);
      assert.match(value, /Champ masqué · Ville · Même identifiant/);
      assert.doesNotMatch(
        value,
        /Aucune lecture concluante|8\/8 conformes|Les gestes donnent le résultat attendu/,
      );
      assert.equal(value.includes('Deux contrôles partiels'), before);
      assert.equal(value.includes('Les champs contrôlés étaient lisibles au départ'), !before);
      assert.equal(value.includes('les deux sessions autorisent la lecture des mêmes champs'), !before);
    }
    report.language = 'en';
    for (const render of renderers)
      assert.match(render(report), /8\/8 visible records · 2\/8 matched · 6 partial checks/);
  }
  const noneChecked = maskedSession(8);
  for (const render of renderers) {
    const value = render(noneChecked);
    assert.match(value, /8\/8 fiches visibles · 0\/8 conformes · 8 vérifications partielles/);
    assert.doesNotMatch(value, /Aucune lecture concluante|Introuvable/);
  }
});

test('newly visible fields and a changed value have different explanations', () => {
  const report = maskedSession(0);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Les champs masqués au départ sont maintenant lisibles/);
    assert.match(value, /Le contrôle initial reste partiel/);
    assert.match(value, /8\/8 fiches visibles · 8\/8 conformes/);
    assert.match(value, /Contrôle initial/);
    assert.doesNotMatch(
      value,
      /Une valeur différait|Écart initial|Cherche les champs non vérifiables|La relecture ne permet pas de comparer/,
    );
  }
  const run = report.runs[0],
    next = run.followUp!;
  run.status = next.status = 'issues';
  next.results[1].outcome = 'changed';
  next.results[1].fields[2].state = 'different';
  assert.equal(firstTrial(run.results[0], run), 1);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Une fiche présente un écart à la relecture/);
    assert.match(value, /Compare la saisie, les champs transmis et les valeurs visibles à la relecture/);
    assert.match(value, /8\/8 fiches visibles · 7\/8 conformes/);
    assert.doesNotMatch(value, /Écart initial|Une valeur différait|Cherche les champs non vérifiables/);
  }
});

test('missing records stay separate from the partial checks that still identify other records', () => {
  const report = maskedSession(6);
  const run = report.runs[0],
    next = run.followUp!;
  run.status = next.status = 'issues';
  for (const trial of run.results[3].trials) {
    next.results[5 + trial.repeat] = { ...later(trial, 'missing'), initial: 'observed', initialCount: 1 };
  }
  assert.equal(firstGesture(run), 3);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /2 fiches introuvables dans la nouvelle session/);
    assert.match(value, /Les 6 fiches visibles à cette lecture ont toutes des champs masqués/);
    assert.match(value, /6\/8 fiches visibles · 0\/8 conformes · 6 vérifications partielles/);
    assert.doesNotMatch(value, /6\/8 conformes|6 fiches confirmées|Les deux fiches étaient conformes/);
  }
  report.language = 'en';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /2 records were not found in the fresh session/);
    assert.match(value, /All 6 records visible on this read have hidden fields/);
  }
});

test('a missing marker remains actionable when the other visible marker only permits a partial read', () => {
  const report = maskedSession(1, true, true);
  assert.equal(firstGesture(report.runs[0]), 1);
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Une fiche est introuvable dans la nouvelle session/);
    assert.match(value, /La fiche liée à « Entrée dans le champ » était visible au départ/);
    assert.match(value, /Celle liée à « Clic » est visible avec des champs masqués/);
    assert.match(value, /1\/2 fiches visibles · 0\/2 conformes · 1 vérification partielle/);
    assert.match(value, /Une absence ne prouve pas une perte définitive/);
    assert.match(value, /Vérifie les filtres et les autorisations de lecture de chaque session/);
    assert.doesNotMatch(value, /Les deux fiches étaient conformes|Au départ, chaque essai/);
  }
  report.language = 'en';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /The record for “Enter in field” was visible initially/);
    assert.match(value, /The one for “Click” is visible with some fields hidden/);
  }
});

test('a verified record despite HTTP 500 warns about resubmission before the initial results table', () => {
  const report = retryCase();
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Une fiche retrouvée malgré une erreur HTTP 500/);
    assert.match(value, /Entrée dans le champ · Essai 1/);
    assert.match(value, /Un nouvel envoi pourrait créer un doublon/);
    assert.equal(value.match(/pourrait créer un doublon/g)?.length, 1);
    assert.ok(value.indexOf('HTTP 500') < value.indexOf('Nouvelle session du navigateur'));
    assert.doesNotMatch(
      value,
      /Les sources consultées donnent des résultats différents|Les gestes donnent le résultat attendu/,
    );
  }
  delete report.runs[0].followUp;
  report.language = 'en';
  for (const render of renderers) {
    const value = render(report);
    assert.match(value, /Retrying could create a duplicate/);
    assert.ok(value.indexOf('HTTP 500') < value.indexOf('Click'));
  }
  report.runs.unshift(fullSqlite().runs[0]);
  assert.match(renderText(report), /HTTP 500.*\n.*Retrying could create a duplicate/);
});

test('a competing initial failure cannot hide a retry risk or manufacture one from a status code alone', () => {
  const data = retryCase(),
    run = data.runs[0],
    other = run.results[0],
    trial = run.results[1].trials[0];
  run.status = 'issues';
  other.outcome = other.trials[0].outcome = 'duplicate';
  other.severity = 'fail';
  other.trials[0].evidence.count = 2;
  other.trials[0].evidence.finding = 'multiple';
  delete run.followUp;
  for (const render of renderers) {
    const value = render(data);
    assert.match(value, /Un seul geste, deux résultats/);
    assert.match(value, /HTTP 500/);
    assert.match(value, /Un nouvel envoi pourrait créer un doublon/);
  }
  Object.assign(trial.signals, { httpErrors: [200, 9999, 500, 500, '</b><script>secret()</script>'] });
  for (const render of renderers)
    assert.doesNotMatch(render(data), /secret\(\)|HTTP 200|HTTP 9999|HTTP 500, HTTP 500/);
  delete trial.retryRisk;
  for (const render of renderers)
    assert.doesNotMatch(render(data), /malgré une erreur|Un nouvel envoi pourrait créer un doublon/);
});

test('a server-linked collection is described as a separate read without exposing response data', () => {
  const report = reportWith(['found', 'found'], 'pass', 2);
  const read = report.runs[0].results[0].trials[0].evidence;
  read.origin = 'response-list';
  Object.assign(read, { href: 'https://example.invalid/private-42', body: 'private-42' });
  assert.match(renderHtml(report), /Liste indiquée par le serveur/);
  for (const render of renderers) {
    const value = render(report);
    assert.equal(value.match(/HumanTest l’a consultée séparément/g)?.length, 1);
    assert.doesNotMatch(value, /private-42|example\.invalid/);
  }
  report.language = 'en';
  assert.match(renderHtml(report), /List linked by the server/);
  for (const render of renderers)
    assert.equal(render(report).match(/HumanTest checked that list separately/g)?.length, 1);
});

test('session details are closed vocabulary even for malformed paths, identifiers and reason strings', () => {
  const report = mixed(),
    follow = report.runs[0].followUp!;
  const secret = 'secret-xx-17 </summary><script>void(0)</script> \u001b[31m https://example.invalid/private';
  Object.assign(follow, { attempts: secret, reads: secret, elapsedMs: secret, source: secret });
  for (const row of follow.results) {
    Object.assign(row, {
      gesture: secret,
      repeat: secret,
      path: secret,
      level: secret,
      nonce: secret,
      reason: secret,
      count: secret,
      sameIdentity: secret,
      fields: [{ key: secret, kind: secret, state: 'different', label: secret, value: secret }],
    });
  }
  Object.assign(follow.results[0], { outcome: 'constructor' });
  Object.assign(follow.results[1], { gesture: '__proto__' });
  for (const render of renderers) {
    const value = render(report);
    assert.doesNotMatch(value, /secret-xx-17|void\(0\)|https?:|constructor|__proto__|\u001b|undefined|NaN/);
  }
});

async function fits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 850 });
  const overflow = await page.evaluate(() => ({
    body: document.documentElement.scrollWidth > window.innerWidth,
    elements: [
      ...document.querySelectorAll(
        '.follow-up summary,.session-body li,.session-result,.session-gesture,.session-source,.also-read,.initial-check,.retry-summary,.retry-warning',
      ),
    ]
      .filter((n) => n.clientWidth > 0 && n.scrollWidth > n.clientWidth + 2)
      .map((n) => n.textContent?.trim().slice(0, 38)),
  }));
  assert.deepEqual(overflow, { body: false, elements: [] }, width + ' px ' + JSON.stringify(overflow));
}

test(
  'offline session readbacks open only when useful and keep keyboard, print and mobile support',
  { timeout: 45000 },
  async () => {
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1240, height: 860 } });
      page.setDefaultTimeout(4000);
      await page.context().setOffline(true);
      const errors: string[] = [];
      page.on('request', (r) => errors.push(r.url()));
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      const successful = reportWith(all('found'), 'pass');
      await page.setContent(renderHtml(successful));
      const block = page.locator('.follow-up');
      assert.equal(await block.locator('.session-body:visible').count(), 0);
      await block.locator('summary').focus();
      await page.keyboard.press('Enter');
      assert.equal(await block.locator('li:visible').count(), 4);
      await page.keyboard.press('Space');
      assert.equal(await block.locator('.session-body:visible').count(), 0);
      await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
      await page.emulateMedia({ media: 'print' });
      assert.equal(await block.locator('li:visible').count(), 4);
      await page.emulateMedia({ media: 'screen' });
      await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
      assert.equal(await block.locator('.session-body:visible').count(), 0);
      const report = mixed();
      await page.setContent(renderHtml(report));
      assert.equal(await block.locator('li:visible').count(), 6);
      assert.match(
        await page.locator('.details:visible .pick-trial[aria-pressed=true]').innerText(),
        /Essai 2/,
      );
      assert.equal(await page.locator('tbody .state.pass').count(), 4);
      for (const width of [1400, 1200, 1040, 820, 701, 700, 560, 400, 375, 360, 320]) await fits(page, width);
      report.language = 'en';
      await page.setContent(renderHtml(report));
      for (const width of [320, 360, 701, 1000]) await fits(page, width);
      assert.match(await block.innerText(), /ID|Different/);
      const subset = sqliteSubset();
      await page.setContent(renderHtml(subset));
      assert.equal(await page.locator('.also-read:visible').count(), 1);
      assert.equal(await page.getByRole('region', { name: 'Source complémentaire' }).count(), 1);
      assert.equal(await page.locator('.pick-gesture[aria-pressed=true]').innerText(), 'Entrée dans le champ');
      for (const width of [320, 360, 701, 1040, 1250]) await fits(page, width);
      const retry = retryCase();
      retry.runs.unshift(fullSqlite().runs[0]);
      await page.setContent(renderHtml(retry));
      assert.match(
        await page.locator('[data-case]:visible .session-count').innerText(),
        /8\/8 fiches visibles · 6\/8 conformes/,
      );
      await page.locator('[data-nav="1"]').focus();
      await page.keyboard.press('Enter');
      assert.match((await page.locator('#live').textContent()) ?? '', /HTTP 500.*pourrait créer un doublon/);
      assert.equal(await page.locator('.retry-warning:visible').count(), 1);
      for (const width of [1250, 701, 500, 360, 320]) await fits(page, width);
      for (const masked of [maskedSession(6), maskedSession(1, true, true)]) {
        for (const language of ['fr', 'en'] as const) {
          masked.language = language;
          await page.setContent(renderHtml(masked));
          assert.ok(await page.locator('.follow-up[open] .state.unknown').count());
          for (const width of [320, 360, 700, 701, 790, 1040, 1240]) await fits(page, width);
        }
      }
      const plain = await browser.newPage({ javaScriptEnabled: false });
      await plain.setContent(renderHtml(report));
      assert.equal(await plain.locator('.follow-up li:visible').count(), 6);
      await plain.locator('.follow-up summary').click();
      assert.equal(await plain.locator('.follow-up li:visible').count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
