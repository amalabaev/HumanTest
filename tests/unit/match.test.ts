import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import type { ExpectedField, FieldKind } from '../../src/form/types';
import type { MatchOptions, ReadSample, RecordData } from '../../src/evidence/types';
import { matchSample } from '../../src/evidence/match';

const token = 'j34pmb5v';
const email = 'contact+' + token + '@example.test';
const name = 'Maria ' + token;
const city = 'Clermont-Ferrand';
const phone = '0712345678';
const full = { id: 'rec-7', name, email, city };

function f(
  key: string,
  kind: FieldKind,
  value: string,
  aliases: string[] = [kind],
  distinctive = value.includes(token),
): ExpectedField {
  return { key, kind, value, aliases, distinctive };
}

const person: ExpectedField[] = [
  f('f1', 'name', name, ['client.name', 'Nom complet']),
  f('f2', 'email', email, ['emailAddress', 'Courriel']),
  f('f3', 'city', city, ['Adresse.Ville']),
];

function source(records: RecordData[], config: Partial<ReadSample> = {}): ReadSample {
  return {
    key: 'local-test',
    records,
    source: 'rest',
    linked: true,
    partial: false,
    shape: 'collection',
    ...config,
  };
}

function run(records: RecordData[], options: Partial<MatchOptions> = {}, config: Partial<ReadSample> = {}) {
  return matchSample(source(records, config), { fields: person, token, ...options });
}

test('associates an independently read row, returning only field ids and aggregate facts', () => {
  const result = run([{ id: 'rec-6', name: 'prior private row', city }, full]);
  assert.equal(result.finding, 'match');
  assert.equal(result.basis, 'token');
  assert.equal(result.enumerable, true);
  assert.equal(result.count, 1);
  assert.deepEqual(result.equal, ['f1', 'f2', 'f3']);
  assert.deepEqual(result.different, []);
  assert.deepEqual(result.unobserved, []);
  assert.ok(result.score > 55 && result.score <= 100);
  for (const privateText of [
    email,
    name,
    token,
    city,
    'rec-6',
    'rec-7',
    'local-test',
    'client.name',
    'prior private row',
  ]) {
    assert.ok(!JSON.stringify(result).includes(privateText));
  }
});

test('same suffix and record id do not mask an incorrect field', () => {
  const result = run([{ ...full, email: email.replace('contact', 'wrong') }]);
  assert.equal(result.finding, 'different');
  assert.deepEqual(result.different, ['f2']);
});

test('absent column, empty string and explicit null are distinct cases', () => {
  const missing = run([{ name, email }]);
  assert.equal(missing.finding, 'insufficient');
  assert.deepEqual(missing.equal, ['f1', 'f2']);
  assert.deepEqual(missing.unobserved, ['f3']);
  for (const value of ['', null]) {
    const blank = run([{ ...full, city: value }]);
    assert.equal(blank.finding, 'different');
    assert.deepEqual(blank.different, ['f3']);
  }
});

test('when another field is hidden a certain visible contradiction is still detected', () => {
  const result = run([{ name, city: 'autre' }]);
  assert.equal(result.finding, 'different');
  assert.deepEqual(result.different, ['f3']);
  assert.deepEqual(result.unobserved, ['f2']);
});

test('a complete empty collection is unseen, a partial or unrelated one cannot prove loss', () => {
  assert.equal(run([]).finding, 'unseen');
  assert.equal(run([], {}, { linked: false }).finding, 'unrelated');
  assert.equal(run([], {}, { partial: true }).finding, 'insufficient');
  assert.equal(run([], {}, { shape: 'detail' }).finding, 'insufficient');
  for (const sample of [{ partial: true }, { shape: 'detail' as const }]) {
    const result = run([full], {}, sample);
    assert.equal(result.finding, 'match');
    assert.equal(result.enumerable, false);
  }
});

test('preexisting rows cannot be counted as a fresh successful creation', () => {
  const before = source([{ ...full, id: 'old' }]);
  const old = run(before.records, { before });
  assert.equal(old.finding, 'insufficient');
  const after = run([...before.records, full], { before });
  assert.equal(after.finding, 'match');
  assert.equal(after.count, 1);
  assert.equal(run([full], { before: source([full], { key: 'another-list' }) }).finding, 'match');
  const sameId = source([{ id: full.id, name: 'unrelated' }]);
  assert.equal(run([full], { before: sameId }).finding, 'insufficient');
  assert.equal(run([full], { before: sameId, edit: true }).finding, 'match');
});

test('observed same-id duplicates collapse and differing ids count independently', () => {
  const repeated = run([full, { ...full, tag: 'second view' }]);
  assert.equal(repeated.finding, 'match');
  assert.equal(repeated.count, 1);
  const conflict = run([full, { ...full, city: 'inconsistent view' }]);
  assert.equal(conflict.finding, 'insufficient');
  const duplicate = run([full, { ...full, id: 'rec-8', city: 'other' }]);
  assert.equal(duplicate.finding, 'multiple');
  assert.deepEqual(duplicate.different, ['f3']);
  assert.equal(duplicate.count, 2);
  const partial = run([full, { ...full, id: 'other' }], {}, { partial: true });
  assert.equal(partial.finding, 'multiple');
  assert.equal(partial.enumerable, false);
});

test('anonymous duplicate rows keep their multiplicity after subtracting previous occurrences', () => {
  const row = { name, email, city };
  assert.equal(run([row, row]).finding, 'multiple');
  const before = source([row]);
  assert.equal(run([row], { before }).finding, 'insufficient');
  assert.equal(run([row, row], { before }).count, 1);
  assert.equal(run([row, row, row], { before }).count, 2);
  assert.equal(run([row, full]).finding, 'insufficient');
});

test('nested foreign ids do not coalesce unrelated rows', () => {
  const row = { name, email, city, owner: { id: 5 }, userId: 7 };
  assert.equal(run([row, row]).finding, 'multiple');
  assert.equal(
    run([
      { ...row, __recordId: 'a' },
      { ...row, __recordId: 'a' },
    ]).count,
    1,
  );
});

test('a visible response id is used only on a linked read with observable fields', () => {
  const fields = [f('f1', 'phone', phone, ['tel'], true)];
  const options = { fields, responseIds: ['42'] };
  const payload = { id: 42, tel: '0712345679' };
  const linked = run([payload], options);
  assert.equal(linked.basis, 'response-id');
  assert.equal(linked.finding, 'different');
  assert.equal(run([payload], options, { linked: false }).finding, 'unrelated');
  assert.equal(run([{ id: 42 }], options).finding, 'insufficient');
  assert.equal(run([{ userId: 42, tel: phone.slice(1) }], options).count, 0);
});

test('new row identity alone cannot turn a common value into evidence', () => {
  const before = source([{ id: 1, city: 'Paris' }]);
  const fields = [f('f1', 'city', city)];
  const all = [...before.records, { id: 2, city }];
  const result = run(all, { before, fields });
  assert.equal(result.finding, 'insufficient');
  assert.equal(result.count, 0);
  assert.equal(run(all, { fields }, { linked: false }).finding, 'unrelated');
});

test('two corroborating fields may ground a new identity on an otherwise unchanged linked collection', () => {
  const before = source([{ id: 1, name: 'Mina', city: 'Berlin' }]);
  const fields = [f('f1', 'name', 'Sofia'), f('f2', 'city', city)];
  const all = [...before.records, { id: 2, name: 'Sofia', city }];
  const r = run(all, { before, fields });
  assert.equal(r.basis, 'new-identity');
  assert.equal(r.finding, 'match');
  assert.equal(run(all, { before, fields }, { partial: true }).count, 0);
  assert.equal(run(all, { before, fields }, { linked: false }).count, 0);
  assert.equal(run([all[1]], { before, fields }).count, 0);
});

test('structured translated names, camel case, accents and nested fields', () => {
  const fields = [...person, f('f4', 'phone', phone, ['Téléphone'], true), f('f5', 'postal', '75000')];
  const rich = {
    client: { displayName: name, email_address: email },
    adresse: { CodePostal: '75 000', ville: city },
    numero_de_telephone: '07 12-34.56.78',
  };
  const result = run([rich], { fields });
  assert.equal(result.finding, 'match');
  assert.deepEqual(
    result.equal,
    fields.map((s) => s.key),
  );
  assert.equal(run([{ ...rich, numero_de_telephone: '07 12 34 56 79' }], { fields }).finding, 'different');
});

test('a named path overrides neighbouring aliases that happen to contain the expected value', () => {
  const fields = [f('f1', 'email', email, ['billing.email', 'email'])];
  const result = run([{ billing: { email: 'bad+' + token + '@example.test' }, shipping: { email } }], {
    fields,
  });
  assert.equal(result.finding, 'different');
  const ambiguous = run([{ billing: { email }, shipping: { email: 'other' } }], {
    fields: [f('f1', 'email', email)],
  });
  assert.equal(ambiguous.finding, 'insufficient');
});

test('a single cell cannot satisfy two distinct fields sharing an ambiguous alias', () => {
  const fields = [person[0], f('f2', 'email', email), f('f3', 'email', email)];
  const result = run([{ name, email }], { fields });
  assert.equal(result.finding, 'insufficient');
  assert.deepEqual(result.unobserved, ['f2', 'f3']);
});

test('a named field wins over incidental HTML text, ids and labels are not evidence by themselves', () => {
  const result = run([{ ...full, city: 'bad', __text: [name, email, city].join(' ') }], {}, { source: 'html' });
  assert.equal(result.finding, 'different');
  assert.equal(run([{ id: token, __text: 'Résumé inconnu' }], {}, { source: 'html' }).count, 0);
  assert.equal(run([{ message: 'Enregistré ' + token }], {}, { source: 'html' }).count, 0);
});

test('HTML cards can confirm complete delimited values, never a substring or omitted field', () => {
  const source = { source: 'html' as const };
  assert.equal(
    run([{ __text: 'Détails | ' + name + ' • ' + email + ' · ' + city }], {}, source).finding,
    'match',
  );
  const wrong = run([{ __text: name + ' ' + email + '.invalid ' + city + 'X' }], {}, source);
  assert.equal(wrong.finding, 'insufficient');
  assert.deepEqual(wrong.equal, ['f1']);
  assert.deepEqual(wrong.unobserved, ['f2', 'f3']);
  const store = { source: 'local-storage' as const, linked: false };
  assert.equal(run([{ __text: name }], { fields: [person[0]] }, store).finding, 'match');
  assert.equal(run([{ __text: 'Groupe ' + name }], { fields: [person[0]] }, store).finding, 'insufficient');
});

test('raw storage values and option labels have separate comparison semantics', () => {
  const fields = [person[0], { ...f('f2', 'choice', 'fr', ['country']), displayValues: ['France'] }];
  const row = { name, country: 'France' };
  assert.equal(run([row], { fields }, { source: 'html' }).finding, 'match');
  assert.equal(run([row], { fields }).finding, 'different');
  assert.equal(run([{ ...row, country: 'Inconnu' }], { fields }, { source: 'html' }).finding, 'insufficient');
});

test('a hidden or truncated display does not assert a content defect without a reliable value', () => {
  const r = run([{ ...full, email: 'c***@example.test' }], {}, { source: 'html' });
  assert.equal(r.finding, 'insufficient');
  assert.deepEqual(r.unobserved, ['f2']);
});

test('phone normalizes harmless separators, not leading zeroes or a changed digit', () => {
  const fields = [f('f1', 'phone', phone, ['tel'], true)];
  const r = run([{ tel: '07 12.34-56 78' }], { fields });
  assert.equal(r.finding, 'match');
  assert.equal(r.basis, 'distinctive-value');
  assert.equal(run([{ tel: '712345678' }], { fields }).count, 0);
  const international = [f('f1', 'phone', '+33612345678', ['tel'], true)];
  assert.equal(run([{ tel: '0033 6 12 34 56 78' }], { fields: international }).finding, 'match');
});

test('numeric formatting, booleans and dates compare without losing significant digits', () => {
  const fields = [
    person[0],
    f('f2', 'number', '12345678901234567890,50', ['price']),
    f('f3', 'boolean', 'true', ['enabled']),
    f('f4', 'date', '2026-12-25'),
  ];
  const good = { name, price: '12345678901234567890.500', enabled: true, date: '2026-12-25T00:00:00.000Z' };
  assert.equal(run([good], { fields }).finding, 'match');
  const r = run([{ ...good, price: '12345678901234567890.501', enabled: false }], { fields });
  assert.deepEqual(r.different, ['f2', 'f3']);
});

test('combined labels require the entire name, not an ambiguous fragment', () => {
  const fields = [f('f1', 'first', 'Maria'), f('f2', 'last', token)];
  assert.equal(run([{ fullName: name }], { fields }).finding, 'match');
  assert.equal(run([{ firstName: 'Maria', lastName: token }], { fields: [person[0]] }).finding, 'match');
  assert.notEqual(
    run([{ firstName: 'Maria-Mona', lastName: token }], { fields: [person[0]] }).finding,
    'match',
  );
});

test('echoes, technical keys and nested arrays are not sources of proof', () => {
  for (const row of [
    { request: full },
    { echo: full },
    { filters: { name, email, city } },
    { debug: full },
    { meta: full },
    { headers: full },
    { items: [full] },
    { secret: email, token: name, query: city },
  ]) {
    assert.equal(run([row]).count, 0);
  }
});

test('bounded reads, cyclic objects and accessors cause abstention without running application code', () => {
  const cyclic: RecordData = { ...full };
  cyclic.self = cyclic;
  let reads = 0;
  const unsafe = Object.defineProperty({ ...full }, 'surprise', {
    enumerable: true,
    get() {
      reads++;
      return 'untrusted';
    },
  });
  for (const records of [[cyclic], [unsafe], [full, { notes: 'Z'.repeat(65536) }], Array(5001).fill(full)]) {
    const result = run(records);
    assert.equal(result.finding, 'insufficient');
    assert.equal(result.enumerable, false);
  }
  assert.equal(reads, 0);
});

test('matching never mutates its arguments, nor leaks private values in mismatches', () => {
  const sample = source([Object.freeze({ ...full, name: 'Anaïs' })]);
  const frozen = Object.freeze({ ...sample, records: [...sample.records] });
  const before = JSON.stringify(frozen);
  const ret = matchSample(frozen, { fields: person, token });
  assert.equal(ret.finding, 'different');
  assert.ok(!JSON.stringify(ret).includes('Anaïs'));
  assert.equal(JSON.stringify(frozen), before);
  assert.equal(run([full], { fields: [] }).finding, 'insufficient');
  assert.equal(run([full], { fields: [person[0], person[0]] }).finding, 'insufficient');
});

test('revealing or hiding an id on a preexisting row is not evidence of a new creation', () => {
  const anonymous = { name, email, city };
  assert.equal(run([full], { before: source([anonymous]) }).finding, 'insufficient');
  assert.equal(run([anonymous], { before: source([full]) }).finding, 'insufficient');
  const stale = { name, email, city: 'Ailleurs' };
  assert.equal(run([anonymous], { before: source([stale]) }).finding, 'insufficient');
  assert.equal(run([anonymous], { before: source([stale]), edit: true }).finding, 'match');
  assert.equal(run([full], { before: source([full]), edit: true }).finding, 'insufficient');
});

test('contradictory edit baselines cannot be resolved by taking the last copy of an id', () => {
  const stale = { ...full, city: 'Ailleurs' };
  for (const records of [
    [stale, full],
    [full, stale],
  ]) {
    const result = run([full], { edit: true, before: source(records) });
    assert.equal(result.finding, 'insufficient');
    assert.equal(result.count, 0);
  }
  const same = source([stale, stale]);
  assert.equal(run([full], { edit: true, before: same }).finding, 'match');
});

test('the same id can recur in multiple formats but contradictory views make the read inconclusive', () => {
  const formatted = { ...full, email: email.toUpperCase() };
  assert.equal(run([full, formatted]).finding, 'match');
  const stale = { ...full, email: 'stale@example.test', name: 'Old' };
  assert.equal(run([full, stale]).finding, 'insufficient');
  assert.equal(run([stale, full]).finding, 'insufficient');
  const blank = { ...full, city: null };
  const absent = { id: full.id, name, email };
  assert.deepEqual(run([blank, absent]), run([absent, blank]));
  assert.equal(run([blank, absent]).finding, 'insufficient');
});

test('source identities do not depend on property order or on a shared actor uid', () => {
  const one = { uid: 'actor', ...full };
  const two = { ...full, id: 'rec-8', uid: 'actor' };
  assert.equal(run([one, two]).finding, 'multiple');
  const fields = [f('f1', 'email', email)];
  const result = run([{ uid: 'record-12', email: 'wrong@example.test' }], {
    fields,
    responseIds: ['record-12'],
  });
  assert.equal(result.basis, 'response-id');
  assert.equal(result.finding, 'different');
});

test('an additional unobservable reply does not let a single hit certify uniqueness', () => {
  const result = run([full, { id: 'unreadable' }], { responseIds: [full.id, 'unreadable'] });
  assert.equal(result.finding, 'match');
  assert.equal(result.enumerable, false);
});

test('a nonempty projection with no comparable field is never treated as proof of absence', () => {
  for (const row of [
    { id: 1 },
    { other: 123 },
    { requestVariables: full },
    { echoBody: full },
    { searchQuery: email },
    { original: full },
    { previous: full },
    { telemetry: full },
    { message: name },
  ]) {
    assert.equal(run([row]).finding, 'insufficient');
  }
  assert.equal(run([{ name: 'prior value' }]).finding, 'unseen');
  assert.equal(run([{ name: 'prior value' }], {}, { partial: true }).finding, 'insufficient');
});

test('explicit billing path outranks a generic alias in both flat and nested schemas', () => {
  const fields = [f('f1', 'email', email, ['email', 'billing[email]'])];
  const wrong = 'other+' + token + '@example.test';
  for (const row of [
    { email, billing: { email: wrong } },
    { email, billing_email: wrong },
    { email, billingEmail: wrong },
  ]) {
    const result = run([row], { fields });
    assert.equal(result.finding, 'different');
    assert.deepEqual(result.different, ['f1']);
  }
});

test('translated aliases apply to keys only and preserve accents and punctuation in stored values', () => {
  const first = 'Zoë-' + token;
  const fields = [f('f1', 'first', first, ['Prénom']), f('f2', 'last', 'Soler', ['Nom'])];
  const row = { patientFirstName: first.normalize('NFD'), patient_last_name: 'Soler' };
  assert.equal(run([row], { fields }).finding, 'match');
  const changed = run([{ ...row, patientFirstName: 'Zoe-' + token }], { fields });
  assert.equal(changed.finding, 'different');
  assert.deepEqual(changed.different, ['f1']);
  assert.equal(run([{ Prénom: first, Nom: 'Soler' }], { fields }).finding, 'match');
});

test('a known company field cannot impersonate a person with the same name', () => {
  const result = run([{ company: { name }, email, city }]);
  assert.equal(result.finding, 'insufficient');
  assert.deepEqual(result.unobserved, ['f1']);
});

test('an opaque key can prove a unique distinctive match but never choose between identical values', () => {
  const random = 'KLMNZRTQ';
  const custom = f('f4', 'text', random, ['reference'], true);
  const positive = run([{ opaque_42: random }], { fields: [custom] });
  assert.equal(positive.finding, 'match');
  assert.equal(positive.basis, 'distinctive-value');
  const other = { ...custom, key: 'f5', aliases: ['tag'] };
  for (const fields of [
    [person[0], custom, other],
    [other, custom, person[0]],
  ]) {
    const result = run([{ name, opaque_42: random }], { fields });
    assert.equal(result.finding, 'insufficient');
    assert.deepEqual(result.equal, ['f1']);
  }
});

test('a shared textual fragment is not credited twice across a city and a note', () => {
  const note = 'Arrivée à Paris ' + token;
  const fields = [f('f1', 'note', note), f('f2', 'city', 'Paris')];
  const html = { source: 'html' as const };
  for (const row of [{ __text: note }, { note, __text: note }]) {
    const result = run([row], { fields }, html);
    assert.equal(result.finding, 'insufficient');
    assert.deepEqual(result.equal, ['f1']);
    assert.deepEqual(result.unobserved, ['f2']);
  }
  assert.equal(run([{ __text: note + ' • Paris' }], { fields }, html).finding, 'match');
  assert.equal(run([{ note, __text: note + ' • Paris' }], { fields }, html).finding, 'match');
});

test('one printed phone must match in full, without guessing a country or matching a longer number', () => {
  const fields = [person[0], f('f2', 'phone', phone, ['tel'], true)];
  const html = { source: 'html' as const };
  assert.equal(run([{ __text: name + ' | 07 12 34 56 78' }], { fields }, html).finding, 'match');
  assert.equal(run([{ __text: name + ' | 07 12 34 56 78 90' }], { fields }, html).finding, 'insufficient');
  assert.equal(run([{ __text: name + ' | 0 ' + phone }], { fields }, html).finding, 'insufficient');
  assert.equal(run([{ name, tel: '+33 7 12 34 56 78' }], { fields }).finding, 'insufficient');
});

test('localized calendar labels compare only if the day and month cannot be confused', () => {
  const fields = [person[0], f('f2', 'date', '2026-05-14')];
  const html = { source: 'html' as const };
  for (const date of ['14/05/2026', '5/14/2026']) {
    assert.equal(run([{ name, date }], { fields }, html).finding, 'match');
  }
  const ambiguous = [person[0], f('f2', 'date', '2026-04-03')];
  assert.equal(run([{ name, date: '03/04/2026' }], { fields: ambiguous }, html).finding, 'insufficient');
  const local = [person[0], f('f2', 'date', '2026-05-14T10:00')];
  assert.equal(run([{ name, date: '2026-05-14T10:00:00' }], { fields: local }).finding, 'match');
});

test('fixed-width numeric codes preserve leading zeroes even when ordinary decimals normalize', () => {
  const fields = [person[0], f('f2', 'number', '001287483', ['reference'], true)];
  assert.equal(run([{ name, reference: '001287483' }], { fields }).finding, 'match');
  const changed = run([{ name, reference: 1287483 }], { fields });
  assert.equal(changed.finding, 'different');
  assert.deepEqual(changed.different, ['f2']);
});

test('a URL can normalize its host without ignoring a different path, query or fragment', () => {
  const url = 'https://Example.test/' + token;
  const fields = [f('f1', 'url', url)];
  assert.equal(run([{ website: url.toLowerCase() }], { fields }).finding, 'match');
  for (const suffix of ['/sub', '?extra=1', '#part']) {
    assert.equal(run([{ url: url + suffix }], { fields }).finding, 'different');
    assert.equal(run([{ __text: url + suffix }], { fields }, { source: 'html' }).finding, 'insufficient');
  }
});

test('reordering rows, field definitions or JSON keys never changes verdicts and private identifiers stay private', () => {
  const versions = [
    { ...full },
    { ID: full.id, locality: city, courriel: email, nom: name },
    { adresse: { ville: city }, contact: { emailAddress: email, fullName: name }, uuid: full.id },
  ];
  const unrelated = { id: 'private-prior', city, email: 'unrelated@example.test', name: 'Other' };
  for (const row of versions) {
    for (const fields of [person, [...person].reverse()]) {
      for (const rows of [
        [row, unrelated],
        [unrelated, row],
      ]) {
        for (const records of [rows, rows.map((r) => Object.fromEntries(Object.entries(r).reverse()))]) {
          const report = run(records, { fields, before: source([unrelated]) });
          assert.equal(report.finding, 'match');
          assert.equal(report.count, 1);
          assert.deepEqual([...report.equal].sort(), ['f1', 'f2', 'f3']);
          assert.ok(!JSON.stringify(report).includes('private-prior'));
          assert.ok(!JSON.stringify(report).includes(token));
        }
      }
    }
  }
});

test('flattened echo paths cannot silently turn a request into persistence evidence', () => {
  for (const key of [
    'echoBody',
    'input',
    'requestVariables',
    'formState',
    'payloadSent',
    'submitted',
    'analytics',
  ]) {
    assert.equal(run([full], {}, { hints: ['data', key, 'nodes'] }).finding, 'insufficient');
    assert.equal(run([{ [key]: full }]).finding, 'insufficient');
  }
  assert.equal(run([full], {}, { hints: ['data', 'contacts', 'nodes'] }).finding, 'match');
});

test('actor metadata and neighboring identifiers do not confirm user data or manufacture contradictions', () => {
  const noEmail = { name, city, owner: { email: 'someone-else@example.test' } };
  const result = run([noEmail]);
  assert.equal(result.finding, 'insufficient');
  assert.deepEqual(result.unobserved, ['f2']);
  const owner = [f('f1', 'email', email, ['owner.email'])];
  assert.equal(run([{ owner: { email } }], { fields: owner }).finding, 'match');
  const fields = [f('f1', 'phone', phone, ['tel'], true)];
  for (const key of ['actor_id', 'userId', 'publicKey', 'slug', 'updatedAt']) {
    assert.equal(run([{ [key]: phone }], { fields }).count, 0);
  }
});

test('a name join must come from siblings in the same object', () => {
  const fields = [person[0]];
  assert.equal(run([{ profile: { firstName: 'Maria', lastName: token } }], { fields }).finding, 'match');
  assert.equal(
    run([{ client: { firstName: 'Maria' }, other: { lastName: token } }], { fields }).finding,
    'insufficient',
  );
});

test('redaction in an API projection is not misreported as a bad write', () => {
  for (const masked of ['[REDACTED]', 'c***@example.test', 'masqué', 'contact…']) {
    const result = run([{ ...full, email: masked }]);
    assert.equal(result.finding, 'insufficient');
    assert.deepEqual(result.unobserved, ['f2']);
    assert.deepEqual(result.different, []);
  }
});

test('a malformed detail holding multiple rows cannot establish duplication', () => {
  const records = [full, { ...full, id: 'other' }];
  assert.equal(run(records, {}, { shape: 'detail' }).finding, 'insufficient');
  const partial = run(records, {}, { partial: true });
  assert.equal(partial.finding, 'multiple');
  assert.equal(partial.enumerable, false);
});

test('an input suffix on a real field is not confused with an input echo wrapper', () => {
  const fields = [f('f1', 'email', email, ['emailInput'])];
  assert.equal(run([{ email_input: email }], { fields }).finding, 'match');
  assert.equal(run([{ inputValues: { email_input: email } }], { fields }).finding, 'insufficient');
});

test('numeric fragments embedded in identifiers or decimals are not whole displayed values', () => {
  const html = { source: 'html' as const };
  const phoneFields = [f('f1', 'phone', phone, ['tel'], true)];
  const codeFields = [f('f1', 'number', '99833721', ['code'], true)];
  assert.notEqual(run([{ __text: 'badge' + phone + 'A' }], { fields: phoneFields }, html).finding, 'match');
  assert.notEqual(run([{ __text: 'Total 99833721,50 €' }], { fields: codeFields }, html).finding, 'match');
  assert.equal(run([{ __text: 'Code 99833721' }], { fields: codeFields }, html).finding, 'match');
});

test('localized table quantities handle unambiguous grouping without rounding or locale guesses', () => {
  const html = { source: 'html' as const };
  const fields = [person[0], f('f2', 'number', '1234.50', ['price'])];
  for (const price of ['1 234,50 €', '$1,234.50', '1.234,50 EUR', '1234,5']) {
    assert.equal(run([{ name, price }], { fields }, html).finding, 'match');
  }
  assert.equal(run([{ name, price: '1 234,51 €' }], { fields }, html).finding, 'different');
  const fraction = [person[0], f('f2', 'number', '0.1250', ['price'])];
  assert.equal(run([{ name, price: '0,125' }], { fields: fraction }, html).finding, 'match');
  for (const value of ['1234', '1.234']) {
    const ambiguous = [person[0], f('f2', 'number', value, ['price'])];
    assert.equal(run([{ name, price: '1,234' }], { fields: ambiguous }, html).finding, 'insufficient');
  }
});

test('date-only UTC midnight is equivalent, an unspecified application timezone is not guessed', () => {
  const fields = [person[0], f('f2', 'date', '2026-05-14')];
  assert.equal(run([{ name, date: '2026-05-14T00:00:00+00:00' }], { fields }).finding, 'match');
  assert.equal(run([{ name, date: '2026-05-13T22:00:00Z' }], { fields }).finding, 'insufficient');
  assert.equal(run([{ name, date: '2026-06-01T00:00:00Z' }], { fields }).finding, 'different');
});

test('generic value wrappers retain the field identity even when a stored value is wrong', () => {
  const wrapped = { name: { value: name }, email: { value: email }, city: { value: city } };
  assert.equal(run([wrapped]).finding, 'match');
  const wrong = run([{ ...wrapped, city: { value: 'Ailleurs' } }]);
  assert.equal(wrong.finding, 'different');
  assert.deepEqual(wrong.different, ['f3']);
});

test('select DTOs use the option key and do not mistake their label for the person’s name', () => {
  const country = { ...f('f4', 'choice', 'fr', ['country']), displayValues: ['France'] };
  const fields = [...person, country];
  const value = { value: 'fr', label: 'France' };
  const id = { id: 'fr', name: 'France' };
  for (const option of [value, id, { code: 'fr', displayName: 'France' }]) {
    const row = { ...full, country: option };
    assert.equal(run([row], { fields }).finding, 'match');
    const projection = run([{ email, city, country: option }], { fields });
    assert.deepEqual(projection.unobserved, ['f1']);
  }
  const changed = run([{ ...full, country: { id: 'be', name: 'France' } }], { fields });
  assert.deepEqual(changed.different, ['f4']);
  const conflicting = run([{ ...full, country: { id: 12, code: 'fr' } }], { fields });
  assert.equal(conflicting.finding, 'insufficient');
  const explicit = [...person, { ...country, aliases: ['countryCode'] }];
  assert.equal(run([{ ...full, country: { id: 12, code: 'fr' } }], { fields: explicit }).finding, 'match');
});

test('a generic email and a dedicated backup email are resolved structurally, exposing transposed values', () => {
  const backup = 'backup+' + token + '@example.test';
  const primaryField = f('f1', 'email', email, ['email']);
  const backupField = f('f2', 'email', backup, ['backupEmail', 'courriel', 'email']);
  for (const fields of [
    [primaryField, backupField],
    [backupField, primaryField],
  ]) {
    assert.equal(run([{ email, backup_email: backup }], { fields }).finding, 'match');
    assert.equal(run([{ backupEmail: backup, email }], { fields }).finding, 'match');
    const swapped = run([{ backupEmail: email, email: backup }], { fields });
    assert.equal(swapped.finding, 'different');
    assert.deepEqual([...swapped.different].sort(), ['f1', 'f2']);
    const noKeys = run([{ shipping: { email }, billing: { email: backup } }], { fields });
    assert.equal(noKeys.finding, 'insufficient');
    assert.equal(run([{ x: email, y: backup }], { fields }).finding, 'insufficient');
    assert.equal(
      run([{ __text: email + ' • ' + backup }], { fields }, { source: 'html' }).finding,
      'insufficient',
    );
  }
});

test('complementary fragments never create a complete record or an anonymous duplicate', () => {
  const html = { source: 'html' as const };
  const fragments = [
    [{ name }, { email, city }],
    [{ __text: name }, { __text: email + ' • ' + city }],
  ];
  for (const rows of fragments) {
    const result = run(rows, {}, html);
    assert.equal(result.finding, 'insufficient');
    assert.equal(result.enumerable, false);
    assert.notEqual(result.equal.length, person.length);
  }
  // A single anchored row still describes its observable fields only.
  const weak = run([{ name, email }, { city }], {}, html);
  assert.equal(weak.finding, 'insufficient');
  assert.deepEqual(weak.unobserved, ['f3']);
  assert.equal(run([{ name }, { name }], {}, html).finding, 'multiple');
  assert.equal(
    run(
      [
        { id: 1, name },
        { id: 2, email, city },
      ],
      {},
      html,
    ).finding,
    'multiple',
  );
});

test('a linked collection exposing only a common field cannot establish an absent marker', () => {
  assert.equal(run([{ city }]).finding, 'insufficient');
  assert.equal(run([{ id: 7, city }]).finding, 'insufficient');
  assert.equal(run([{ city, __text: city }], {}, { source: 'html' }).finding, 'insufficient');
  assert.equal(run([{ name: 'An earlier entry', city }]).finding, 'unseen');
  assert.equal(run([{ name: 'An earlier entry' }, { city }]).finding, 'insufficient');
});

test('a new opaque neighbor limits uniqueness while the same old row is safely subtracted', () => {
  const old = { id: 'old', city: 'Rouen' };
  const anonymous = { city: 'Rouen', opaque: 'custom' };
  const reordered = { opaque: 'custom', city: 'Rouen' };
  const newRow = { name, email, city };
  for (const [known, fresh] of [
    [old, full],
    [anonymous, newRow],
  ] as const) {
    const mixed = run([known, fresh]);
    assert.equal(mixed.finding, 'match');
    assert.equal(mixed.enumerable, false);
    const previous = run([known, fresh], { before: source([known]) });
    assert.equal(previous.finding, 'match');
    assert.equal(previous.enumerable, true);
  }
  const before = source([anonymous]);
  assert.equal(run([reordered, newRow], { before }).enumerable, true);
  assert.equal(run([anonymous, reordered, newRow], { before }).enumerable, false);
  assert.equal(run([{ name: 'Prior', city }, newRow]).enumerable, true);
});

test('private identity tracking emits stable sorted IDs once without changing or extending Match', () => {
  const calls: string[][] = [];
  const trackIdentities = (ids: string[]) => {
    calls.push(ids);
  };
  const records = [
    { ...full, id: 'rec-B' },
    { ...full, id: 'rec-A' },
    { ...full, id: 'rec-B' },
  ];
  const result = run(records, { trackIdentities });
  assert.equal(result.finding, 'multiple');
  assert.deepEqual(result, run(records));
  assert.deepEqual(calls, [['rec-A', 'rec-B']]);
  assert.ok(!JSON.stringify(result).includes('rec-'));
  calls[0].push('only-in-callback');
  assert.equal(result.count, 2);
  run([{ ...full, id: 42 }], { trackIdentities });
  assert.deepEqual(calls[1], ['42']);
  run([{ ...full, id: '43' }], { trackIdentities });
  assert.deepEqual(calls[2], ['43']);
});

test('anonymous, ambiguous, pre-existing and submitted-value identities stay out of the observer', () => {
  const trackIdentities = () => {
    assert.fail('unexpected identifier disclosure');
  };
  const anonymous = { name, email, city };
  run([anonymous], { trackIdentities });
  run([anonymous, full], { trackIdentities });
  run([full], { trackIdentities, before: source([full]) });
  run([full, { ...full, city: 'Rouen' }], { trackIdentities });
  run([{ ...full, id: email }], { trackIdentities });
  run([{ ...full, id: phone, tel: phone }], {
    trackIdentities,
    fields: [...person, f('f4', 'phone', phone, ['tel'], true)],
  });
});
