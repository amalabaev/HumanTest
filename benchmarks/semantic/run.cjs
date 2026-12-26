#!/usr/bin/env node
'use strict';

const { cases, settling, validate, verify } = require('./criteria.cjs');
const { open } = require('./fixture.cjs');
const apps = { ...require('./rest.cjs'), ...require('./browser.cjs'), ...require('./protocols.cjs') };

const usage = [
  'node benchmarks/semantic/run.cjs [--quick | --settling | famille | famille/cas] [--json]',
  'Sans argument, exécute les 110 contrôles. --quick en sélectionne 16.',
  '--settling joue deux contrôles temporels complémentaires, hors des 110.',
  'Familles · ' + [...new Set(cases.map((test) => test.group))].join(', '),
].join('\n');

// Durées de l'audit d'origine. Le mode rapide choisit des cas sans raccourcir
// une fenêtre de lecture, ce qui changerait le comportement à vérifier.
const windows = {
  pagination: [1200, 320],
  dictionary: [1150, 300],
  reads: [1350, 300],
  html: [1500, 320],
  timing: [3200, 640],
  controls: [1400, 300],
  graph: [1400, 300],
  envelope: [1250, 290],
  storage: [1300, 290],
  relations: [1150, 290],
};

function settings({ group, name }) {
  const [observationMs, settleMs] = windows[group];
  const options = {
    gestures: ['click'],
    repetitions: 1,
    actionMs: group === 'controls' ? 900 : 1800,
    observationMs,
    settleMs,
  };
  if (group === 'timing') {
    if (name === 'intermittent-long') options.observationMs = 4600;
    if (name === 'late-long' || name === 'chunked-longer') options.settleMs = 1650;
    if (name.endsWith('-full')) options.fullWindow = true;
  }
  return options;
}

function select(args) {
  if (!args.length) return cases;
  if (args.length !== 1) return [];
  if (args[0] === '--quick') return cases.filter((test) => test.quick);
  if (args[0] === '--settling') return settling;
  const single = settling.find((test) => test.id === args[0]);
  if (single) return [single];
  return cases.filter((test) => test.group === args[0] || test.id === args[0]);
}

async function exercise(ht, browser, test, signal) {
  const app = apps[test.group](test.name, test.delayMs);
  const server = await open(app);
  try {
    const options = ht.optionsFor(server.origin + '/', { ...settings(test), signal });
    const run = await ht.audit(browser, options);
    const [gesture] = run.results;
    if (run.results.length !== 1 || gesture.gesture !== 'click' || gesture.trials.length !== 1)
      throw Error('essai');
    const [trial] = gesture.trials;
    const issue = verify(test, trial, server.stats);
    if (issue) {
      const outcomes = [
        'confirmed',
        'duplicate',
        'observed',
        'unseen',
        'wrong-value',
        'inconclusive',
        'skipped',
        'rejected',
        'unstable',
        'extra-signals',
      ];
      return {
        id: test.id,
        issue,
        expected: test.expected,
        actual: outcomes.includes(trial.outcome) ? trial.outcome : 'unknown',
      };
    }
  } finally {
    await server.close();
  }
}

function print(summary) {
  console.log('HumanTest ' + summary.version + ' · Chromium ' + summary.chromium);
  for (const [group, result] of Object.entries(summary.groups)) {
    console.log(group.padEnd(12) + ' ' + result.passed + '/' + result.total);
  }
  for (const { id, issue, expected, actual } of summary.failures) {
    console.log(id + ' · ' + issue + ' · attendu ' + expected.join(' ou ') + ' · obtenu ' + actual);
  }
  console.log(summary.passed + '/' + summary.total + ' contrôles réussis');
}

const argv = process.argv.slice(2);
const json = argv.includes('--json');
const stop = new AbortController();
const interrupt = () => stop.abort();
let stage = 'initialisation';
let current;
async function main() {
  if (argv.length === 1 && argv[0] === '--help') {
    console.log(usage);
    return 0;
  }
  validate();
  const args = argv.filter((arg) => arg !== '--json');
  const selected = select(args);
  if (!selected.length || argv.length - args.length > 1) {
    if (json) console.log(JSON.stringify({ error: 'arguments' }));
    else console.error(usage);
    return 2;
  }

  stage = 'chargement du bundle';
  const bundle = require.resolve('../../skills/humantest/scripts/humantest.cjs');
  const engineSHA256 = require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(bundle)).digest('hex');
  const ht = require(bundle);
  stage = 'démarrage de Chromium';
  const browser = await ht.openBrowser();
  const summary = {
    engineSHA256,
    version: ht.VERSION,
    chromium: browser.version(),
    mode: args[0]?.replace(/^--/, '') ?? 'full',
    passed: 0,
    total: selected.length,
    groups: {},
    failures: [],
  };
  try {
    stage = 'exécution';
    for (const test of selected) {
      stop.signal.throwIfAborted();
      current = test.id;
      const group = (summary.groups[test.group] ??= { passed: 0, total: 0 });
      group.total++;
      const failure = await exercise(ht, browser, test, stop.signal);
      if (failure) summary.failures.push(failure);
      else {
        summary.passed++;
        group.passed++;
      }
    }
    current = undefined;
    stage = 'fermeture de Chromium';
  } finally {
    await browser.close();
  }
  if (json) console.log(JSON.stringify(summary));
  else print(summary);
  return summary.failures.length ? 1 : 0;
}

process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);
main()
  .then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      const error = stop.signal.aborted ? 'interruption' : stage;
      if (json) console.log(JSON.stringify({ error, id: current }));
      else console.error('Banc interrompu · ' + error + (current ? ' · ' + current : ''));
      process.exitCode = stop.signal.aborted ? 130 : 2;
    },
  )
  .finally(() => {
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  });
