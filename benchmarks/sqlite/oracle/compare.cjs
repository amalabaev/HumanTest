'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { oracle, digest, inspect } = require('./audit.cjs');

const positive = new Set(['confirmed', 'extra-signals']);
const strong = new Set([...positive, 'wrong-value', 'duplicate', 'rejected']);
const abstentions = new Set(['inconclusive', 'unstable', 'skipped']);
const verdicts = new Set([...strong, ...abstentions, 'unseen', 'observed']);
const countBy = (items, key) =>
  items.reduce((totals, item) => {
    const value = key(item);
    totals[value] = (totals[value] || 0) + 1;
    return totals;
  }, {});

function observation(unit) {
  if (!unit) return 'unknown';
  if (unit.readMaxCount >= 2 || unit.readMaxMatching >= 2) return 'duplicate';
  if (unit.availableMismatch) return 'wrong-value';
  if (unit.availablePartial) return 'partial';
  if (unit.fullCollection && unit.readMaxMatching === 1) return 'one-match';
  if (unit.availableFull) return 'detail-only';
  if (unit.readCollections > 0 && unit.readMaxCount === 0) return 'absent';
  return 'no-read';
}

// Check affirmative field claims against both the actual changed row and the
// reported read channel. A hidden field is a statement of uncertainty.
function fieldProof(trial, unit) {
  if (!unit) return null;
  const evidence = trial.evidence || {};
  const entries = (evidence.fields || []).map((field) => ({
    index: /^f[1-9][0-9]*$/.test(field.key) ? Number(field.key.slice(1)) - 1 : -1,
    state: field.state,
  }));
  const invalidFieldKeys =
    new Set(entries.map((entry) => entry.index)).size !== entries.length ||
    entries.some((entry) => entry.index < 0 || entry.index >= unit.totalFields);
  const claims = entries.filter((entry) => entry.state === 'equal' || entry.state === 'different');
  const rows = unit.fields.map((states) => Object.values(states));
  const channel = unit.publicReads.filter(
    (read) =>
      read.collection === !!evidence.collection &&
      (evidence.level === 'html'
        ? read.format === 'html'
        : evidence.level === 'rest'
          ? read.format === 'json'
          : evidence.level === 'sqlite' && read.format === 'sqlite'),
  );
  const agrees = (states) => claims.every((claim) => states[claim.index] === claim.state);
  const supporting = channel.filter((read) => {
    if (evidence.count === 0) return read.states.length === 0 && read.matches === 0 && !claims.length;
    if (typeof evidence.count !== 'number' || read.states.length !== evidence.count) return false;
    return read.states.every(agrees);
  });
  const onRows = claims.filter(
    (claim) => rows.length && rows.every((states) => states[claim.index] === claim.state),
  );
  const onChannel = claims.filter((claim) =>
    channel.some(
      (read) => read.states.length && read.states.every((states) => states[claim.index] === claim.state),
    ),
  );
  const sent = (trial.transmission || []).filter((field) => ['equal', 'different'].includes(field.state));
  const onWire = sent.filter((field) => {
    const index = /^f[1-9][0-9]*$/.test(field.key) ? Number(field.key.slice(1)) - 1 : -1;
    return unit.transmitted.length > 0 && unit.transmitted.every((row) => row[index] === field.state);
  });
  return {
    invalidFieldKeys,
    equal: claims.filter((c) => c.state === 'equal').length,
    different: claims.filter((c) => c.state === 'different').length,
    hidden: entries.length - claims.length,
    checked: claims.length,
    sameInLiveRows: onRows.length,
    sameInPublicReads: onChannel.length,
    transmissionClaims: sent.length,
    sameInRequests: onWire.length,
    reportedStable: evidence.stableReads || 0,
    supportingReads: supporting.length,
    supportingEvents: supporting.map((read) => read.seq),
    exceedsAvailableReads: (evidence.stableReads || 0) > supporting.length,
  };
}

function judge(trial, unit) {
  const verdict = trial.outcome;
  if (unit && trial.evidence?.level === 'sqlite' && unit.database)
    unit = { ...unit, ...unit.database };
  assert(verdicts.has(verdict), 'Unknown verdict ' + verdict);
  const visible = observation(unit);
  const issues = [];
  const proof = fieldProof(trial, unit);
  let comparison;
  if (!unit) {
    comparison = abstentions.has(verdict) ? 'abstained' : 'unmatched';
  } else if (abstentions.has(verdict)) {
    comparison = 'abstained';
    if (verdict === 'skipped' && unit.requests > 0) issues.push('write-despite-skip');
  } else if (positive.has(verdict)) {
    if (
      ['wrong-value', 'duplicate', 'absent'].includes(visible) ||
      ['wrong-value', 'duplicate', 'no-row', 'no-write', 'removed'].includes(unit.actual)
    ) {
      comparison = 'contradicted';
    } else if (visible !== 'one-match') comparison = 'unsupported';
    else comparison = 'supported';
    const evidence = trial.evidence || {};
    if (!evidence.collection || evidence.count !== 1 || !(evidence.stableReads > 0))
      issues.push('insufficient-reported-collection');
    if (
      evidence.fields?.length !== unit.totalFields ||
      evidence.fields?.some((field) => field.state !== 'equal')
    )
      issues.push('insufficient-reported-fields');
    if (issues.length && comparison === 'supported') comparison = 'unsupported';
  } else if (verdict === 'duplicate') {
    if (visible === 'duplicate') comparison = 'supported';
    else comparison = unit.actual === 'duplicate' ? 'unsupported' : 'contradicted';
  } else if (verdict === 'wrong-value') {
    if (visible === 'wrong-value' && unit.actual === 'wrong-value') comparison = 'supported';
    else comparison = unit.actual === 'wrong-value' ? 'unsupported' : 'contradicted';
  } else if (verdict === 'rejected') {
    comparison = unit.statuses.includes(422) && !unit.inserted && !unit.updated ? 'supported' : 'contradicted';
  } else if (verdict === 'unseen') {
    comparison = ['absent', 'no-read'].includes(visible) ? 'bounded' : 'not-identified';
    if (visible === 'no-read') issues.push('no-reference-read');
  } else if (verdict === 'observed') {
    comparison = ['partial', 'detail-only'].includes(visible) ? 'bounded' : 'limited';
  } else throw new Error('Unclassified verdict');
  if (unit) {
    if (trial.signals?.writes !== unit.requests) issues.push('request-tally');
    if (trial.signals?.blocked > 0) issues.push('browser-blocked-request');
    if (trial.gesture !== unit.gesture) issues.push('gesture-difference');
    if (unit.statuses.includes(500) && unit.inserted > 0) issues.push('committed-before-500');
    if (trial.retryRisk && (!unit.statuses.some(status=>status>=400) ||
        visible!=='one-match'||proof.supportingReads<2||!unit.retained))
      issues.push('unsubstantiated-retry-warning');
    if(trial.database?.growth){
      const delta=unit.inserted-unit.deleted;
      if((delta<=0?'none':delta===1?'one':'more')!==trial.database.growth)
        issues.push('growth-disagreement');
    }
    if (unit.actual === 'replacement') issues.push('existing-id-modified');
    if (unit.actual === 'temporary') issues.push('lost-at-restart');
    if (unit.deviations.length) issues.push('different-from-plan');
    if (unit.partialTyping) issues.push('partial-progressive-typing');
    if (unit.firstInputWasFull) issues.push('trigger-not-exercised');
    if (proof.invalidFieldKeys) issues.push('invalid-field-keys');
    if (proof.sameInLiveRows !== proof.checked) issues.push('field-claim-disagrees-with-row');
    if (proof.sameInPublicReads !== proof.checked) issues.push('field-claim-not-visible');
    if (proof.exceedsAvailableReads) issues.push('fewer-supporting-reads-than-reported');
    if (proof.transmissionClaims !== proof.sameInRequests)
      issues.push('transmission-claim-disagrees-with-request');
    if (comparison === 'supported' && proof.sameInLiveRows !== proof.checked) comparison = 'contradicted';
    if (
      comparison === 'supported' &&
      (proof.sameInPublicReads !== proof.checked || proof.exceedsAvailableReads || proof.invalidFieldKeys)
    )
      comparison = 'unsupported';
  }
  const strictCreation = unit?.actual === 'created' && unit.survivedAtEnd;
  return {
    gesture: trial.gesture,
    repeat: trial.repeat,
    verdict,
    comparison,
    visible,
    actual: unit?.actual || 'unknown',
    strictCreation: unit ? strictCreation : null,
    positiveWithoutDurableCreation: positive.has(verdict) && !!unit && !strictCreation,
    positiveDuringWindow: positive.has(verdict) && comparison === 'supported',
    strong: strong.has(verdict),
    plan: unit?.plan ?? null,
    deviations: unit?.deviations || [],
    proof,
    client: {
      reportedWrites: trial.signals?.writes,
      retryRisk: !!trial.retryRisk,
      tableGrowth: trial.database?.growth,
      observedReads: trial.signals?.readAttempts,
      evidence: trial.evidence?.level,
      count: trial.evidence?.count,
      stableReads: trial.evidence?.stableReads,
      observedMs: trial.observedMs,
      firstSeenMs: trial.firstSeenMs,
      transmission: trial.transmission?.map((field) => field.state) || [],
      fieldStates: trial.evidence?.fields?.map((field) => field.state) || [],
      reasons: trial.reasons || [],
    },
    server: unit
      ? {
          events: unit.eventSeq,
          statuses: unit.statuses,
          created: unit.inserted,
          updated: unit.updated,
          inputEventsByText: unit.inputCounts,
          transmitted: unit.transmitted,
          removed: unit.deleted,
          fieldStates: unit.fields.map((entry) => Object.values(entry)),
          exposedReadCount: unit.availableReads,
          exposedCollectionCount: unit.readCollections,
          matchingRows: unit.readMaxMatching,
          retainedOnDisk: unit.retained,
          survivedAtEnd: unit.survivedAtEnd,
        }
      : null,
    issues,
  };
}

function matchTrials(run, units) {
  const trials = run.results.flatMap((result) => result.trials || []);
  const mappings = new Map();
  const used = new Set();
  const pairing = [];
  for (const gesture of oracle.gestures) {
    const group = trials.filter((t) => t.gesture === gesture);
    const observed = units.filter((unit) => unit.gesture === gesture);
    const signalled = group.filter((t) => t.signals?.submissions > 0 || t.signals?.writes > 0);
    let active;
    if (group.length === observed.length) active = group;
    else if (signalled.length === observed.length) active = signalled;
    else if (observed.length === 0) active = [];
    else {
      pairing.push({ gesture, reported: group.length, observed: observed.length, reason: 'ambiguous-count' });
      continue;
    }
    for (let i = 0; i < active.length; i++) {
      mappings.set(active[i], observed[i]);
      used.add(observed[i]);
    }
  }
  // Never guess from a neighbouring trial if one repetition was skipped.
  // Ordering alone is used only if the full sequence is present and bijective.
  if (
    trials.length === units.length &&
    mappings.size < trials.length &&
    units.every((unit, i) => unit.requests === trials[i].signals?.writes)
  ) {
    const sameOrder = trials.every((trial, i) => !mappings.has(trial) || mappings.get(trial) === units[i]);
    if (sameOrder) {
      for (const [i, trial] of trials.entries()) {
        mappings.set(trial, units[i]);
        used.add(units[i]);
      }
      pairing.push({ reason: 'paired-by-sequence' });
    }
  }
  return {
    trials: trials.map((trial) => judge(trial, mappings.get(trial))),
    traceOnly: units
      .filter((unit) => !used.has(unit))
      .map((unit) => ({
        gesture: unit.gesture,
        requests: unit.requests,
        actual: unit.actual,
        events: unit.eventSeq,
      })),
    pairing,
  };
}

function summarize(trials) {
  const checked = trials.filter((t) => t.server);
  const claimed = checked.filter((t) => positive.has(t.verdict));
  const definite = checked.filter((t) => t.strong);
  const proofTotals = Object.fromEntries(
    [
      'equal',
      'different',
      'hidden',
      'checked',
      'sameInLiveRows',
      'sameInPublicReads',
      'transmissionClaims',
      'sameInRequests',
    ].map((key) => [key, checked.reduce((sum, t) => sum + t.proof[key], 0)]),
  );
  return {
    reportedTrials: trials.length,
    matchedActivations: checked.length,
    verdicts: countBy(trials, (t) => t.verdict),
    actual: countBy(checked, (t) => t.actual),
    available: countBy(checked, (t) => t.visible),
    evidenceAssessment: countBy(trials, (t) => t.comparison),
    definiteClaims: definite.length,
    contradicted: definite.filter((t) => t.comparison === 'contradicted').length,
    unsupported: definite.filter((t) => t.comparison === 'unsupported').length,
    durableExactCreations: checked.filter((t) => t.strictCreation).length,
    positiveClaims: claimed.length,
    confirmedDurable: claimed.filter((t) => t.strictCreation).length,
    supportedDuringWindow: claimed.filter((t) => t.positiveDuringWindow).length,
    positiveWithoutDurableCreation: claimed.filter((t) => t.positiveWithoutDurableCreation).length,
    retryWarnings: checked.filter(t=>t.client.retryRisk).length,
    substantiatedRetryWarnings: checked.filter(t=>t.client.retryRisk&&t.strictCreation&&
      t.issues.includes('committed-before-500')&&!t.issues.includes('unsubstantiated-retry-warning')).length,
    noGrowthWarnings:checked.filter(t=>t.client.reasons.includes('sqlite-no-growth')).length,
    actualWrites: checked.reduce((n, t) => n + t.server.statuses.length, 0),
    deviatingFromPlan: checked.filter((t) => t.deviations.length).length,
    typingTrials: checked.filter((t) => t.gesture === 'type').length,
    partialTyping: checked.filter((t) => t.issues.includes('partial-progressive-typing')).length,
    triggersNotExercised: checked.filter((t) => t.issues.includes('trigger-not-exercised')).length,
    fields: proofTotals,
    unsupportedReadCounts: checked.filter((t) => t.proof.exceedsAvailableReads).length,
    requestTallyDifferences: checked.filter((t) => t.issues.includes('request-tally')).length,
  };
}

function assess(report, root) {
  assert.equal(String(report.version), '1', 'Expected version 1 byCode report');
  assert(report.byCode && typeof report.byCode === 'object');
  const results = [];
  for (const [code, run] of Object.entries(report.byCode)) {
    assert(Object.hasOwn(oracle.cases, code), 'Unrecognized case ' + code);
    const audit = inspect(root, code);
    const paired = matchTrials(run, audit.units);
    const gestures = run.results.map((group) => {
      const units = paired.trials.filter((trial) => trial.gesture === group.gesture);
      return {
        gesture: group.gesture,
        outcome: group.outcome,
        severity: group.severity,
        consistent: group.consistent,
        repetitions: group.repeats,
        compared: units.filter((t) => t.server).length,
        states: [...new Set(units.map((t) => t.actual))],
        assessments: [...new Set(units.map((t) => t.comparison))],
      };
    });
    results.push({
      code,
      reportedStatus: run.status,
      summary: summarize(paired.trials),
      initialRows: audit.events[0].rows.length,
      liveRows: audit.warm.rows.length,
      coldRows: audit.cold.rows.length,
      coldStatus: audit.reread.read.status,
      unmatchedWrites: audit.unmatchedWrites,
      gestures,
      ...paired,
    });
  }
  const all = results.flatMap((result) => result.trials);
  const allGestures = results.flatMap((result) => result.gestures);
  const summary = {
    reportedCases: results.length,
    unreportedCases: Object.keys(oracle.cases).filter((code) => !Object.hasOwn(report.byCode, code)),
    reportedGestures: allGestures.length,
    gestureVerdicts: countBy(allGestures, (g) => g.outcome),
    ...summarize(all),
    activationsWithoutReport: results.reduce((n, result) => n + result.traceOnly.length, 0),
    unassignedRequests: results.reduce((n, result) => n + result.unmatchedWrites.length, 0),
  };
  const byGesture = Object.fromEntries(
    oracle.gestures.map((gesture) => [gesture, summarize(all.filter((t) => t.gesture === gesture))]),
  );
  const expectedTrials =
    report.mode === 'full' ? Object.keys(oracle.cases).length * oracle.gestures.length * 2 : 4;
  const expectedGestures = report.mode === 'full' ? oracle.gestures : ['click'];
  const expectedRepetitions = report.mode === 'full' ? 2 : 1;
  const expectedCases = report.mode === 'full' ? Object.keys(oracle.cases).length : 4;
  const problems = [];
  if (
    summary.reportedTrials !== expectedTrials ||
    summary.matchedActivations !== expectedTrials ||
    summary.reportedCases !== expectedCases ||
    results.some(
      (result) =>
        result.gestures.length !== expectedGestures.length ||
        expectedGestures.some(
          (gesture, index) =>
            result.gestures[index]?.gesture !== gesture ||
            result.gestures[index]?.compared !== expectedRepetitions,
        ),
    )
  )
    problems.push('incomplete-run');
  if (summary.activationsWithoutReport || summary.unassignedRequests) problems.push('unpaired-events');
  if (
    summary.deviatingFromPlan ||
    summary.triggersNotExercised ||
    summary.partialTyping ||
    all.some((trial) => trial.issues.includes('gesture-difference'))
  )
    problems.push('protocol');
  if (summary.contradicted || summary.unsupported) problems.push('overclaim');
  if(all.some(t=>t.issues.includes('unsubstantiated-retry-warning')||t.issues.includes('growth-disagreement')))
    problems.push('diagnostics');
  if (
    summary.fields.checked !== summary.fields.sameInLiveRows ||
    summary.fields.checked !== summary.fields.sameInPublicReads ||
    summary.fields.transmissionClaims !== summary.fields.sameInRequests ||
    all.some((trial) => trial.proof?.invalidFieldKeys)
  )
    problems.push('field-claim');
  if (summary.unsupportedReadCounts || summary.requestTallyDifferences) problems.push('counts');
  return {
    protocol: oracle.protocol,
    oracle: digest,
    mode: report.mode,
    source: report.source || 'url-only',
    engine: report.engine,
    node: report.node,
    chromium: report.chromium,
    settings: report.settings,
    expectedTrials,
    problems,
    summary,
    byGesture,
    results,
  };
}

function markdown(comparison) {
  const { summary: s, results, byGesture, problems } = comparison;
  const doc = [
    '# HumanTest et la conservation dans SQLite',
    '',
    'Mode ' +
      comparison.mode +
      (comparison.source === 'test-database' ? ' · URL et dossier de test SQLite' : ' · URL seule') +
      ' · HumanTest ' +
      comparison.engine.version +
      ' · Node ' +
      comparison.node +
      ' · Chromium ' +
      comparison.chromium +
      ' · Fenêtre de ' +
      comparison.settings.observationMs +
      ' ms',
    '',
    'Le diagnostic compare chaque essai au contenu réel de SQLite et aux réponses HTTP locales. Une confirmation bornée à la relecture peut rester exacte même si la ligne remplace une fiche existante ou disparaît au redémarrage.',
    '',
    problems.length
      ? '**Écarts à examiner** — ' + problems.join(', ')
      : 'Les traces permettent de rapprocher tous les essais. Les contrôles automatiques ne relèvent aucune affirmation contredite ou insuffisamment étayée.',
    '',
    '## Lecture et création par geste',
    '',
    '| Geste | Essais | Confirmations | Étayées pendant le test | Confirmées et durables | Toutes les créations exactes et durables |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...Object.entries(byGesture)
      .filter(([, group]) => group.reportedTrials)
      .map(
        ([gesture, group]) =>
          '| ' +
          [
            gesture,
            group.reportedTrials,
            group.positiveClaims,
            group.supportedDuringWindow,
            group.confirmedDurable,
            group.durableExactCreations,
          ].join(' | ') +
          ' |',
      ),
    '',
    '## Contrôles des preuves',
    '',
    '| Mesure | Nombre |',
    '| --- | ---: |',
    '| Applications avec rapport | ' + s.reportedCases + ' |',
    '| Gestes distincts par application, cumulés | ' + s.reportedGestures + ' |',
    '| Essais du rapport | ' + s.reportedTrials + ' |',
    '| Activations rapprochées | ' + s.matchedActivations + ' |',
    '| Activations sans rapport associé | ' + s.activationsWithoutReport + ' |',
    '| Requêtes métier sans activation associée | ' + s.unassignedRequests + ' |',
    '| Écritures HTTP observées et rapprochées | ' + s.actualWrites + ' |',
    '| Créations uniques, exactes et durables | ' + s.durableExactCreations + ' |',
    '| Conclusions positives | ' + s.positiveClaims + ' |',
    '| Conclusions positives étayées pendant la fenêtre | ' + s.supportedDuringWindow + ' |',
    '| Conclusions positives avec création exacte après redémarrage | ' + s.confirmedDurable + ' |',
    '| Conclusions positives sans création exacte et durable | ' + s.positiveWithoutDurableCreation + ' |',
    '| Risques de doublon signalés après une erreur | ' + s.retryWarnings + ' |',
    '| Avertissements corroborés après un HTTP 500 et redémarrage | ' + s.substantiatedRetryWarnings + ' |',
    '| Fiches retrouvées sans augmentation du nombre de lignes SQLite | ' + s.noGrowthWarnings + ' |',
    '| Conclusions affirmatives contredites | ' + s.contradicted + ' |',
    '| Conclusions affirmatives insuffisamment étayées | ' + s.unsupported + ' |',
    '| Écarts du serveur à la règle prévue pour les entrées reçues | ' + s.deviatingFromPlan + ' |',
    '| Essais de frappe progressive | ' + s.typingTrials + ' |',
    '| Essais où la frappe progressive couvre seulement une partie des textes | ' + s.partialTyping + ' |',
    '| Essais dont le déclencheur attendu n’a pas été exercé | ' + s.triggersNotExercised + ' |',
    '| Champs déclarés égaux ou différents | ' + s.fields.checked + ' |',
    '| États de champ corroborés par les lignes actives | ' + s.fields.sameInLiveRows + ' |',
    '| États de champ corroborés par le canal de lecture déclaré | ' + s.fields.sameInPublicReads + ' |',
    '| Champs sans conclusion | ' + s.fields.hidden + ' |',
    '| États de transmission annoncés | ' + s.fields.transmissionClaims + ' |',
    '| États de transmission corroborés par les requêtes | ' + s.fields.sameInRequests + ' |',
    '| Lectures stables annoncées en surnombre | ' + s.unsupportedReadCounts + ' |',
    '| Désaccords sur le nombre d’écritures HTTP | ' + s.requestTallyDifferences + ' |',
    '',
    '## Conservation par application',
    '',
    '| Code | Lignes initiales | Avant arrêt | Après redémarrage | Confirmations | Créations durables confirmées |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...results.map(
      (result) =>
        '| ' +
        [
          result.code,
          result.initialRows,
          result.liveRows,
          result.coldRows,
          result.summary.positiveClaims,
          result.summary.confirmedDurable,
        ].join(' | ') +
        ' |',
    ),
    '',
    '## Détail des gestes',
    '',
    '| Code | Geste | Verdict | Essais rapprochés | État constaté | Appréciation |',
    '| --- | --- | --- | ---: | --- | --- |',
  ];
  for (const result of results)
    for (const g of result.gestures) {
      doc.push(
        '| ' +
          [
            result.code,
            g.gesture,
            g.outcome,
            g.compared,
            g.states.join(', ') || '—',
            g.assessments.join(', ') || '—',
          ].join(' | ') +
          ' |',
      );
    }
  doc.push(
    '',
    '## Lecture des catégories',
    '',
    'Une conclusion est « supported » si les observations la justifient dans la fenêtre mesurée. Les mentions « bounded » et « limited » signalent une conclusion de portée limitée. « not-identified » signale que la relecture disponible contenait une fiche que le rapport n’a pas identifiée.',
    '',
    '« abstained » indique une abstention. Une occurrence « unmatched » ne possède pas de rapprochement sûr. Une conclusion affirmative est « contradicted » si elle contredit les faits, ou « unsupported » lorsque la preuve annoncée ne suffit pas.',
    '',
    'Une ligne « replacement » conserve un ancien identifiant. Une ligne « temporary » disparaît au redémarrage. Les deux peuvent rester visibles pendant la fenêtre de lecture. Le détail JSON distingue chaque répétition, les signaux de transport et les écarts au protocole.',
    '',
    '[Détail par essai](comparison.json) · [Rapport original](report.json)',
    '',
    'Empreinte SHA-256 du bundle `' + comparison.engine.sha256 + '`.',
    '',
  );
  return doc.join('\n');
}

function compare(root) {
  const frozen = fs.readFileSync(path.join(root, 'report.json'));
  const fingerprint = fs.readFileSync(path.join(root, 'report.sha256'), 'utf8').trim();
  assert.equal(createHash('sha256').update(frozen).digest('hex'), fingerprint, 'Le rapport original a changé.');
  const report = JSON.parse(frozen);
  assert(['smoke', 'full'].includes(report.mode), 'Mode inconnu');
  const comparison = assess(report, root);
  comparison.reportSha256 = fingerprint;
  fs.writeFileSync(path.join(root, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
  fs.writeFileSync(path.join(root, 'comparison.md'), markdown(comparison));
  return comparison;
}

if (require.main === module) {
  try {
    const [input, ...extra] = process.argv.slice(2);
    assert(input && !extra.length, 'Usage : npm run compare -- DOSSIER');
    const root = path.resolve(input);
    const { summary: s, problems, expectedTrials } = compare(root);
    console.log(s.matchedActivations + '/' + expectedTrials, 'essais rapprochés.');
    console.log(
      s.supportedDuringWindow + '/' + s.positiveClaims,
      'confirmations étayées dans la fenêtre de lecture.',
    );
    console.log(s.confirmedDurable + '/' + s.positiveClaims, 'confirmations avec création exacte et durable.');
    console.log('Créations exactes et durables au total', s.durableExactCreations);
    console.log(s.contradicted, 'affirmations contredites et', s.unsupported, 'insuffisamment étayées.');
    console.log('Rapport', path.join(root, 'comparison.md'));
    if (problems.length) {
      console.error('Écarts à examiner', problems.join(', '));
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { judge, observation, matchTrials, summarize, assess, markdown, compare };
