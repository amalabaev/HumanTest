'use strict';

// Contrat fixé avant le rejeu. Un cas recevable sous plusieurs diagnostics
// est décrit explicitement par la liste des seules issues acceptables.
const groups = {
  pagination: {
    observed: 'x-total-pages filtered totalPages',
    duplicate: 'direct',
  },
  dictionary: {
    observed: 'map-meta map-pagination map-links array-meta',
    duplicate: 'map-all',
  },
  reads: {
    'inconclusive|duplicate': 'subset disjoint',
    'inconclusive|unseen|observed': 'unlinked sibling',
    inconclusive:
      'age-wrong age-duplicate age-correct hit hit-rfc hit-cf hit-squid rotating rotating-wide rotating-safe rotating-wrong',
  },
  html: {
    confirmed: 'direct city-split title-highlight title-split title-wbr title-space',
    observed: 'city-cut header header-link',
    'wrong-value': 'city-other',
    'inconclusive|duplicate': 'twotables',
    duplicate: 'tworows',
  },
  timing: {
    rejected: 'chunked-long chunked-short chunked-longer',
    duplicate: 'late-created late-accepted late-full slow-get slow-full',
    'inconclusive|duplicate': 'late-long',
    confirmed: 'intermittent intermittent-long detail-long',
  },
  controls: {
    confirmed:
      'native fixed controlled disabled-then-ready disabled-label hint-before-city rerender-stable select-number select-many native-time native-datetime native-datetime-short country',
    'wrong-value': 'city-normalized',
    observed: 'default-number default-date default-checkbox',
  },
  graph: {
    observed: 'filtered pager',
    duplicate: 'direct nested-id fragment post-only',
    'unseen|inconclusive': 'split-root split-ids',
  },
  envelope: {
    confirmed:
      'jsonapi included-absent labels old-labels included-collision canonical drafts-empty validation-errors',
    'observed|inconclusive|unseen': 'drafts-only pending-only',
    observed: 'nested-filter next-snake next-boxed double-headers',
  },
  storage: {
    confirmed: 'direct',
    observed:
      'filtered next meta-nested meta truncated page-size has-more session network auto-draft auto-draft-no-event auto-network',
  },
  relations: {
    observed: 'same-supplier other-supplier same-entity related-location other-author missing',
    'observed|inconclusive': 'two-entities',
    confirmed: 'named-path proper-address proper',
  },
};

const quick = new Set([
  'pagination/x-total-pages',
  'dictionary/map-meta',
  'reads/subset',
  'reads/age-duplicate',
  'html/city-split',
  'html/city-other',
  'timing/chunked-long',
  'timing/slow-get',
  'controls/disabled-label',
  'controls/default-checkbox',
  'graph/fragment',
  'graph/split-root',
  'envelope/jsonapi',
  'storage/auto-draft-no-event',
  'relations/same-supplier',
  'relations/named-path',
]);

// En dehors des 110 cas et de leur sous-ensemble rapide. Les deux délais
// encadrent le seuil de stabilité dans une fenêtre de 3 200 ms.
const settling = [820, 1030].map((delayMs) => ({
  id: 'timing/slow-' + delayMs,
  group: 'timing',
  name: 'slow-' + delayMs,
  delayMs,
  expected: [delayMs === 820 ? 'duplicate' : 'inconclusive'],
}));

const cases = [];
for (const [group, entries] of Object.entries(groups)) {
  for (const [outcomes, names] of Object.entries(entries)) {
    for (const name of names.split(' ')) {
      const id = group + '/' + name;
      cases.push({ id, group, name, expected: outcomes.split('|'), quick: quick.has(id) });
    }
  }
}

function validate() {
  const ids = new Set(cases.map((c) => c.id));
  if (cases.length !== 110 || ids.size !== 110 || quick.size !== 16 || [...quick].some((id) => !ids.has(id)))
    throw Error('catalogue');
  for (const group of Object.keys(groups)) {
    if (!cases.some((c) => c.quick && c.group === group)) throw Error('catalogue');
  }
}

function verify(test, trial, stats) {
  const { group, name, expected } = test;
  const { outcome, evidence: e, signals, reasons } = trial;

  // Les valeurs et les adresses restent en mémoire, y compris en cas d'échec.
  if (/127\.0\.0\.1|http:\/\/|Dossier [a-f0-9]{12}/i.test(JSON.stringify(trial)))
    return 'donnée brute dans le rapport';
  if (!expected.includes(outcome)) return 'diagnostic inattendu';
  if (stats.writes !== stats.expectedWrites || (stats.expectedWrites && !stats.reads))
    return 'scénario incomplet';
  if (
    outcome === 'confirmed' &&
    (!e?.collection ||
      e.count !== 1 ||
      !Number.isInteger(e.stableReads) ||
      e.stableReads < 2 ||
      !Array.isArray(e.fields) ||
      !e.fields.length ||
      e.fields.some((field) => field.state !== 'equal'))
  )
    return 'preuve insuffisante';
  if (
    test.delayMs !== undefined &&
    (e?.count !== 2 ||
      !(e.stableReads >= 2) ||
      (outcome === 'inconclusive' && !reasons?.includes('unfinished')))
  )
    return 'preuve temporelle incomplète';
  if (outcome === 'duplicate' && (!Number.isInteger(e?.count) || e.count < 2))
    return 'doublon sans deux fiches';
  if (
    outcome === 'wrong-value' &&
    (!Array.isArray(e?.fields) || !e.fields.some((field) => field.state === 'different'))
  )
    return 'écart sans champ différent';
  if (
    group === 'controls' &&
    name.startsWith('default-') &&
    (!trial.unchecked || !reasons.includes('unchecked-fields'))
  )
    return 'couverture incomplète non signalée';
  if (group === 'storage' && name.startsWith('auto-') && !reasons.includes('before-submit'))
    return 'écriture anticipée non signalée';
  if (group === 'graph' && e.level !== 'graphql') return 'lecture GraphQL absente';
  if (group === 'html' && e.level !== 'html') return 'lecture HTML absente';
  if (group === 'timing' && name.startsWith('chunked-') && (signals.accepted !== 0 || signals.rejected !== 1))
    return 'refus du serveur mal compté';
}

module.exports = { cases, settling, validate, verify };
