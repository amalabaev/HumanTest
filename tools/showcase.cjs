'use strict';
// Produce the offline guide from measured trials, not illustrative counts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '..');
const script = path.join(root, 'skills/humantest/scripts/humantest.cjs');
const ht = require(script);
const template = path.join(__dirname, 'showcase');
const input = process.argv.slice(2);
if (input.length !== 2) throw Error('node tools/showcase.cjs <measurements-folder> <target-folder>');
const [lab, output] = input.map((value) => path.resolve(value));
const read = (f) => fs.readFileSync(f, 'utf8');
const write = (file, text) => {
  const dest = path.join(output, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text, { flag: 'wx' });
};
const sha = createHash('sha256').update(fs.readFileSync(script)).digest('hex');
assert.equal(
  sha,
  read(path.join(lab, 'engine-hash')).toLowerCase().trim(),
  'Use a complete run from this engine',
);
const load = (name) => JSON.parse(read(path.join(lab, name)));
const demos = load('demos/report.json');
const components = load('components/report.json');
const restart = load('restart/restart.json');
const lookup = load('lookup/lookup.json');
const library = load('library/summary.json');
const broken = load('library/before/report.json');
const fixed = load('library/after/report.json');
const versions = [demos, components, restart, lookup, library, broken, fixed];
assert.ok(versions.every((d) => d.version === ht.VERSION));
assert.equal(library.engineSHA256, sha);
assert.equal(library.rounds, 2);
assert.equal(library.chromium, demos.chromium);
assert.equal(library.messageOnly.confirmationVisible, true);
assert.deepEqual(library.messageOnly.omittedAt, [1]);
const proofHash = createHash('sha256')
  .update(fs.readFileSync(path.join(lab, 'library/before/regression.cjs')))
  .digest('hex');
for (const [report, summary, replay, fail] of [
  [broken, library.before, library.replayBefore, true],
  [fixed, library.after, library.replayAfter, false],
]) {
  assert.equal(summary.conforming, fail ? 6 : 8);
  assert.equal(summary.visible, 8);
  assert.equal(summary.extraSubmissions, 0);
  assert.equal(summary.posts, 8);
  assert.equal(summary.stored, 8);
  assert.equal(replay.code, fail ? 1 : 0);
  assert.equal(replay.regressionSHA256, proofHash);
  assert.deepEqual(summary.omittedAt, fail ? [7, 8] : []);
  assert.deepEqual(replay.omittedAt, summary.omittedAt);
  const trials = report.runs[0].results.flatMap((group) => group.trials);
  assert.equal(trials.length, 8);
  for (const [i, trial] of trials.entries()) {
    const error = fail && i >= 6;
    assert.equal(trial.evidence.level, 'html');
    assert.equal(trial.evidence.count, 1);
    assert.equal(trial.outcome, error ? 'wrong-value' : 'confirmed');
    assert.equal(
      trial.evidence.fields.find((f) => f.kind === 'publisher').state,
      error ? 'different' : 'equal',
    );
  }
}
assert.equal(demos.chromium, components.chromium);
assert.equal(lookup.chromium, demos.chromium);
assert.ok(lookup.after.lookup);
assert.equal(lookup.witness.extraSubmissions, 0);
assert.equal(lookup.witness.submissions, 8);
assert.equal(lookup.after.results.length, 8);
assert.equal(restart.ok, true);
assert.equal(restart.cases.length, 2);
assert.equal(components.runs.length, 4);
assert.equal(demos.settings.observationMs, 3200);
assert.equal(demos.settings.repetitions, 2);
assert.ok(demos.settings.fullWindow);
assert.equal(demos.runs.length, 12);
const gestures = ['click', 'type', 'enter-button', 'enter-field'];
const inspection = gestures.map((gesture) => {
  const before = lookup.web.runs[0].results.find((g) => g.gesture === gesture).trials;
  const after = lookup.after.results.filter((r) => r.gesture === gesture);
  const witness = lookup.witness.observations.filter((r) => r.gesture === gesture);
  assert.ok([before, after, witness].every((rows) => rows.length === 2));
  assert.ok(
    before.every((trial) => trial.evidence.fields.some((f) => f.kind === 'city' && f.state === 'hidden')),
  );
  assert.ok(
    after.every(
      (r, i) =>
        r.count === 1 &&
        r.stableReads >= 2 &&
        r.prior === before[i].outcome &&
        r.outcome === (witness[i].cityMatch ? 'found' : 'changed') &&
        witness[i].rows === 1,
    ),
  );
  assert.ok(witness.every((r) => r.code === witness[0].code && r.cityMatch === witness[0].cityMatch));
  return { gesture, code: witness[0].code, count: after.length, ok: witness[0].cityMatch };
});
assert.deepEqual(
  inspection.map((r) => r.ok),
  [true, false, true, true],
);
assert.deepEqual(
  inspection.map((r) => r.code),
  [204, 204, 500, 204],
);
const samples = {};
const repeat = (outcome) => gestures.map(() => outcome);
const confirmed = repeat('confirmed');
const expected = {
  contacts: confirmed,
  doublon: [...confirmed.slice(0, 3), 'duplicate'],
  dedoublonne: [...confirmed.slice(0, 3), 'extra-signals'],
  altere: repeat('wrong-value'),
  retard: confirmed,
  brouillons: confirmed,
  fantome: repeat('unseen'),
  classique: confirmed,
  incomplet: repeat('inconclusive'),
  ecrasement: confirmed,
  erreur: repeat('inconclusive'),
  sqlite: [...confirmed.slice(0, 3), 'wrong-value'],
};
for (const run of demos.runs) {
  assert.ok(!Object.hasOwn(samples, run.label));
  assert.deepEqual(
    run.results.map((g) => g.gesture),
    gestures,
  );
  assert.deepEqual(
    run.results.map((g) => g.outcome),
    expected[run.label],
    run.label,
  );
  assert.ok(run.results.every((g) => g.repeats === 2 && g.consistent));
  if (run.label === 'ecrasement') {
    assert.equal(run.followUp?.status, 'issues');
    assert.equal(run.followUp.results.filter((r) => r.outcome === 'found').length, 1);
  }
  if (run.label === 'erreur') assert.ok(run.results.every((g) => g.trials.every((t) => t.retryRisk)));
  if (run.label === 'brouillons')
    assert.ok(run.results.every((g) => g.trials.every((t) => t.afterExit === 'verified')));
  const report = { ...demos, runs: [run], elapsedMs: run.elapsedMs };
  const summary = ht.buildSummary(report);
  // Only compact numerical facts and controlled classifications reach the guide.
  samples[run.label] = {
    status: run.status,
    trials: run.results.map((g) => {
      const first = g.trials[0];
      const eq = first.evidence.fields.filter((f) => f.state === 'equal').length;
      const count = first.evidence.count;
      assert.ok(g.trials.every((t) => t.evidence.count === count && t.signals.writes === first.signals.writes));
      return {
        gesture: g.gesture,
        attempts: g.repeats,
        result: g.outcome,
        submits: first.signals.submissions,
        writes: first.signals.writes,
        accepted: first.signals.accepted,
        records: count,
        equal: eq,
        total: first.evidence.fields.length,
        channel: first.evidence.level,
        errors: first.signals.httpErrors ?? [],
      };
    }),
    fresh: summary.freshSession
      ? { found: summary.freshSession.found, total: summary.freshSession.attempts }
      : null,
  };
  for (const language of ['fr', 'en']) {
    write('examples/' + language + '/' + run.label + '.html', ht.renderHtml({ ...report, language }));
  }
}
assert.deepEqual(Object.keys(samples).sort(), Object.keys(expected).sort());
require('tsx/cjs');
const { restartHtml } = require('../src/report/restart.ts');
for (const language of ['fr', 'en']) {
  const folder = 'examples/' + language + '/';
  write(folder + 'all.html', ht.renderHtml({ ...demos, language }));
  write(folder + 'components.html', ht.renderHtml({ ...components, language }));
  write(folder + 'lookup-web.html', ht.renderHtml({ ...lookup.web, language }));
  write(folder + 'lookup-sqlite.html', ht.renderRecheckHtml({ ...lookup.after, language }));
  write(folder + 'library-before.html', ht.renderHtml({ ...broken, language }));
  write(folder + 'library-after.html', ht.renderHtml({ ...fixed, language }));
  write(folder + 'restart/index.html', restartHtml({ ...restart, language }));
  for (const record of restart.cases) {
    assert.ok(record.expected && record.differentProcess && record.reopened.postAttempts === 0);
    assert.ok(['temporary', 'disk'].includes(record.storage));
    write(
      folder + 'restart/' + record.storage + '-before.html',
      ht.renderHtml({ ...record.initial, language }),
    );
    write(
      folder + 'restart/' + record.storage + '-after.html',
      ht.renderRecheckHtml({ ...record.after, language }),
    );
  }
}
const prefix = 'HumanTest-' + ht.VERSION;
const sizes = {};
for (const kind of ['skill', 'source']) {
  const filename = prefix + '-' + kind + '.zip';
  const archive = path.join(output, filename);
  sizes[kind] = fs.existsSync(archive) ? fs.statSync(archive).size : 0;
}
// Compare compact UTF-8 JSON in both modes. A production summary applies
// to a single app, so give each example its own identical report envelope.
const byteLength = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const summaries = demos.runs.map((run) => {
  const report = { ...demos, elapsedMs: run.elapsedMs, runs: [run] };
  const summary = ht.buildSummary(report);
  assert.equal(summary.status, run.status);
  assert.equal(summary.requested, 8);
  return { name: run.label, reportBytes: byteLength(report), summaryBytes: byteLength(summary) };
});
const context = {
  unit: 'utf8-json-bytes',
  reportBytes: summaries.reduce((n, row) => n + row.reportBytes, 0),
  summaryBytes: summaries.reduce((n, row) => n + row.summaryBytes, 0),
  apps: summaries,
};
const meta = {
  context: { reportBytes: context.reportBytes, summaryBytes: context.summaryBytes },
  version: ht.VERSION,
  sizes,
  chromium: demos.chromium,
  recorded: demos.generatedAt,
  attempts: demos.runs.reduce((n, r) => n + r.results.reduce((k, g) => k + g.trials.length, 0), 0),
  samples,
  inspection,
};
// A guide can also be built without running the larger validation matrix.
// Display these numbers only for the current engine and paired applications.
const appendix = path.join(root, 'docs', 'mesures.json');
const metrics = fs.existsSync(appendix) ? JSON.parse(read(appendix)) : undefined;
const paired = {};
let comparison = '';
if (metrics?.engineSHA256 === sha && metrics.sqliteWeb && metrics.sqliteDirect) {
  const { sqliteWeb: web, sqliteDirect: db } = metrics;
  assert.equal(metrics.schema, 'humantest/validation-v1');
  assert.equal(metrics.version, ht.VERSION);
  assert.equal(web.oracleSHA256, db.oracleSHA256);
  assert.notEqual(web.source, db.source);
  for (const key of ['reportedCases', 'reportedTrials', 'durableExactCreations']) {
    assert.ok(Number.isSafeInteger(web[key]) && web[key] >= 0);
    assert.equal(web[key], db[key]);
  }
  for (const mode of [web, db]) {
    assert.ok(Number.isSafeInteger(mode.confirmedDurable) && mode.confirmedDurable >= 0);
    assert.ok(mode.confirmedDurable <= mode.durableExactCreations);
  }
  paired.validation = metrics;
  comparison = `<details id="measures">
    <summary data-en="What did the SQLite check add?">Qu’a apporté la lecture SQLite&nbsp;?</summary>
    <p data-en="We ran ${web.reportedTrials} trials per mode across ${web.reportedCases} local apps. An independent check found ${web.durableExactCreations} exact new records still present after restart. HumanTest confirmed ${web.confirmedDurable} of them using web reads alone and ${db.confirmedDurable} with access to the test database. These figures describe this experiment only.">Sur ${web.reportedCases} applications locales, nous avons exécuté ${web.reportedTrials} essais par mode. Une vérification indépendante a retrouvé ${web.durableExactCreations} créations conformes après redémarrage. HumanTest en avait confirmé ${web.confirmedDurable} avec le web seul et ${db.confirmedDurable} avec accès à la base de test. Ces chiffres ne valent que pour cette expérience.</p>
    <p><a href="examples/data/validation.json" download data-en="Download measurements (JSON)">Télécharger les mesures (JSON)</a></p>
  </details>`;
  if (metrics.projection) {
    const pr = metrics.projection;
    assert.ok(pr.newProcess && pr.unchanged);
    assert.equal(pr.extraPosts, 0);
    assert.equal(pr.webFound, 8);
    assert.equal(pr.sqliteFound, 6);
    assert.equal(pr.sqliteVisible, 8);
    assert.equal(pr.gesture, 'enter-field');
    assert.equal(pr.differentCities, 2);
    comparison += `<details id="projection">
      <summary data-en="Can the same error survive a restart?">Une erreur peut-elle rester invisible après redémarrage&nbsp;?</summary>
      <p data-en="Yes. Our test directory serves a separate copy of each submission. Even after restart, all eight records appeared correct on the web. With access to the test database, HumanTest found two incorrect cities. Both came from pressing Enter in a field. Neither readback made another submission.">Oui. Dans un salon fictif, la liste des exposants publie une copie des saisies. Même après redémarrage, les huit fiches semblent conformes sur le web. Avec l’autorisation de lire la base de test, HumanTest a trouvé deux villes incorrectes. Elles correspondent aux deux validations par Entrée dans un champ. Ces deux relectures n’ont rien renvoyé au formulaire.</p>
    </details>`;
  }
}
const html = read(path.join(template, 'index.html'))
  .replace('<!--MEASURES-->', () => comparison)
  .replace('<!--HEAD_STYLE-->', () => '<style>' + read(path.join(template, 'style.css')) + '</style>')
  .replace(
    '<!--ASSETS-->',
    () =>
      '<script>const DATA=' +
      JSON.stringify(meta).replaceAll('<', '\\u003c') +
      ';\n' +
      read(path.join(template, 'main.js')) +
      '\n</script>',
  )
  .replaceAll('@@VERSION@@', ht.VERSION);
assert.ok(!html.includes('<!--ASSETS-->') && !html.includes('<!--HEAD_STYLE-->'));
write('index.html', html);
for (const [id, item] of Object.entries({ demos, components, restart, lookup, library, context, ...paired })) {
  const serial = JSON.stringify(item, null, 2) + '\n';
  assert.doesNotMatch(serial, /checkpoint\.private\.json|127\.0\.0\.1:|localhost:|https?:\/\/|[a-z]:[\\\/]/i);
  write('examples/data/' + id + '.json', serial);
}
write('examples/data/engine.sha256', sha + '  humantest.cjs\n');
console.log('Offline guide  ' + meta.attempts + ' example trials  ' + ht.VERSION);
