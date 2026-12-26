'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { diff, oracle, planFor } = require('./audit.cjs');
const { judge, matchTrials, summarize } = require('./compare.cjs');

function states(...values) {
  return values.map((state, index) => ({ key: 'f' + (index + 1), state }));
}

function trial(outcome = 'confirmed') {
  return {
    gesture: 'click',
    repeat: 1,
    outcome,
    signals: { writes: 1, submissions: 1, blocked: 0 },
    evidence: { level: 'rest', collection: true, count: 1, stableReads: 2, fields: states('equal', 'equal') },
    transmission: states('equal', 'equal'),
  };
}

function unit(actual = 'created') {
  const changed = actual === 'wrong-value';
  const count = actual === 'duplicate' ? 2 : 1;
  const values = ['equal', changed ? 'different' : 'equal'];
  const rows = Array.from({ length: count }, () => values);
  return {
    gesture: 'click',
    actual,
    requests: 1,
    statuses: [201],
    deviations: [],
    inputCounts: [1, 1],
    totalFields: 2,
    transmitted: [['equal', 'equal']],
    inserted: actual === 'replacement' ? 0 : count,
    updated: actual === 'replacement' ? 1 : 0,
    retained: actual !== 'temporary',
    survivedAtEnd: actual !== 'temporary',
    fields: rows.map(([a, b]) => ({ a, b })),
    readMaxCount: count,
    readMaxMatching: changed ? 0 : count,
    availableMismatch: changed,
    fullCollection: !changed,
    readCollections: 2,
    publicReads: [5, 6].map((seq) => ({
      seq,
      collection: true,
      format: 'json',
      states: rows,
      matches: changed ? 0 : count,
    })),
  };
}

test('l’oracle définit les quatre gestes des seize applications', () => {
  assert.equal(Object.keys(oracle.cases).length, 16);
  assert.equal(oracle.gestures.length, 4);
  for (const code of Object.keys(oracle.cases)) {
    for (const gesture of oracle.gestures) assert(planFor(code, gesture).status);
  }
});

test('une lecture exacte ne prouve ni l’ajout d’une ligne ni sa conservation', () => {
  const checked = ['created', 'temporary', 'replacement'].map((actual) => judge(trial(), unit(actual)));
  assert(checked.every((result) => result.comparison === 'supported'));
  const totals = summarize(checked);
  assert.equal(totals.positiveClaims, 3);
  assert.equal(totals.supportedDuringWindow, 3);
  assert.equal(totals.confirmedDurable, 1);
  assert.equal(totals.positiveWithoutDurableCreation, 2);
});

test('le calcul de cardinalité distingue le remplacement et les deux ajouts', () => {
  const old = { id: 1, a: 'A' };
  const modified = { id: 1, a: 'B' };
  assert.deepEqual(diff([old], [modified]), { added: [], updated: [modified], removed: [] });
  const fresh = [
    { id: 2, a: 'A' },
    { id: 3, a: 'A' },
  ];
  assert.deepEqual(diff([old], [old, ...fresh]), { added: fresh, updated: [], removed: [] });
});

test('une affirmation SQLite exige de vraies lectures sur la connexion témoin', () => {
  const t = trial();
  t.evidence.level = 'sqlite';
  const item = unit();
  assert.equal(judge(t,item).comparison,'unsupported');
  item.database={publicReads:item.publicReads.map(read=>({...read,format:'sqlite'}))};
  assert.equal(judge(t,item).comparison,'supported');
  item.database.publicReads.pop();
  assert.equal(judge(t,item).comparison,'unsupported');
  const second=unit('wrong-value');
  item.database={...second,publicReads:second.publicReads.map(read=>({...read,format:'sqlite'}))};
  assert.equal(judge(t,item).comparison,'contradicted');
});

test('le témoin privé ne renforce jamais les affirmations HTTP', () => {
  const item=unit();
  item.database={publicReads:item.publicReads.map(read=>({...read,format:'sqlite'}))};
  item.publicReads=[];
  assert.equal(judge(trial(),item).comparison,'unsupported');
});

test('une alerte de réessai exige une erreur et une fiche visible',()=>{
  const t=trial('inconclusive');
  t.retryRisk=true;
  const server=unit();
  assert.ok(judge(t,server).issues.includes('unsubstantiated-retry-warning'));
  server.statuses=[500];
  const verified=judge(t,server);
  assert.ok(!verified.issues.includes('unsubstantiated-retry-warning'));
  assert.equal(summarize([verified]).substantiatedRetryWarnings,1);
  server.publicReads=[];
  assert.ok(judge(t,server).issues.includes('unsubstantiated-retry-warning'));
});

test('la variation de la table est contrôlée par la trace écrite par le serveur',()=>{
  const t=trial('observed');
  t.database={growth:'one'};
  const server={...unit('replacement'),deleted:0};
  assert.ok(judge(t,server).issues.includes('growth-disagreement'));
  t.database.growth='none';
  assert.ok(!judge(t,server).issues.includes('growth-disagreement'));
});

test('une seule requête peut produire deux fiches', () => {
  const duplicate = unit('duplicate');
  assert.equal(judge(trial(), duplicate).comparison, 'contradicted');
  const claim = trial('duplicate');
  claim.evidence.count = 2;
  assert.equal(judge(claim, duplicate).comparison, 'supported');
  assert.equal(judge(claim, unit()).comparison, 'contradicted');
});

test('la transmission et la relecture sont vérifiées séparément', () => {
  const wrong = unit('wrong-value');
  const claim = trial('wrong-value');
  claim.evidence.fields[1].state = 'different';
  const result = judge(claim, wrong);
  assert.equal(result.comparison, 'supported');
  assert.equal(result.proof.sameInRequests, 2);
  assert.equal(result.proof.sameInLiveRows, 2);
  assert.equal(judge(trial(), wrong).comparison, 'contradicted');
  claim.transmission[1].state = 'different';
  assert(judge(claim, wrong).issues.includes('transmission-claim-disagrees-with-request'));
});

test('une projection partielle ne permet pas de conclure sur la colonne cachée', () => {
  for (const actual of ['created', 'wrong-value']) {
    const partial = unit(actual);
    partial.availablePartial = true;
    partial.availableMismatch = false;
    partial.fullCollection = false;
    partial.readMaxMatching = 0;
    for (const read of partial.publicReads) read.states = [['equal', 'hidden']];
    const limited = trial('observed');
    limited.evidence.fields[1].state = 'hidden';
    assert.equal(judge(limited, partial).comparison, 'bounded');
    assert.notEqual(judge(trial(), partial).comparison, 'supported');
  }
});

test('les déclarations de canal, de champ et de nombre de lectures sont contrôlées', () => {
  const wrongChannel = trial();
  wrongChannel.evidence.level = 'html';
  assert.equal(judge(wrongChannel, unit()).comparison, 'unsupported');
  const inflated = trial();
  inflated.evidence.stableReads = 3;
  assert.equal(judge(inflated, unit()).comparison, 'unsupported');
  const missing = trial();
  missing.evidence.fields.pop();
  assert.equal(judge(missing, unit()).comparison, 'unsupported');
  const repeated = trial();
  repeated.evidence.fields[1].key = 'f1';
  assert.equal(judge(repeated, unit()).comparison, 'unsupported');
});

test('une erreur technique après commit ne constitue pas un refus métier', () => {
  const committed = unit();
  committed.statuses = [500];
  assert.equal(judge(trial('rejected'), committed).comparison, 'contradicted');
  const cautious = judge(trial('inconclusive'), committed);
  assert.equal(cautious.comparison, 'abstained');
  assert.equal(cautious.strictCreation, true);
});

test('une répétition manquante laisse les traces ambiguës sans attribution', () => {
  const result = matchTrials({ results: [{ trials: [trial()] }] }, [unit(), unit()]);
  assert.equal(result.trials[0].comparison, 'unmatched');
  assert.equal(result.traceOnly.length, 2);
});
