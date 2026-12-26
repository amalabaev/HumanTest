import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Observations } from '../../src/core/decision';
import type { Reading } from '../../src/runner/read';
import type { ExpectedField } from '../../src/form/types';
import type { MatchOptions, ReadSample, RecordData } from '../../src/evidence/types';
import { extractJson } from '../../src/evidence/json';
import { matchSample } from '../../src/evidence/match';
import { compareSubmission } from '../../src/evidence/wire';

const token = 'j378kppz';
const title = 'Dossier ' + token;
const city = 'Lyon';
const label: ExpectedField = {
  key: 'f1',
  kind: 'title',
  aliases: ['title', 'Titre'],
  value: title,
  distinctive: true,
};
const town: ExpectedField = {
  key: 'f2',
  kind: 'city',
  aliases: ['city', 'Ville'],
  value: city,
  distinctive: false,
};
const fields = [label, town];

function sample(...records: RecordData[]): ReadSample {
  return { source: 'rest', key: 'items', linked: true, shape: 'collection', partial: false, records };
}
function check(record: RecordData, options: Partial<MatchOptions> = {}) {
  return matchSample(sample(record), { token, fields, ...options });
}

test('a supplier’s city is neither proof nor a contradiction for the item’s missing city', () => {
  for (const location of [city, 'Paris', null, '']) {
    for (const supplier of [
      { id: 2, city: location },
      { city: location, id: 2 },
    ]) {
      const [read] = extractJson(
        { items: [{ id: 1, title, supplier }] },
        { source: 'rest', key: 'items', linked: true },
      );
      const result = matchSample(read, { token, fields });
      assert.equal(result.finding, 'insufficient');
      assert.deepEqual(result.equal, ['f1']);
      assert.deepEqual(result.unobserved, ['f2']);
      assert.deepEqual(result.different, []);
    }
  }
});

test('two separately identified children cannot together impersonate their parent', () => {
  const source = { id: 2, title };
  const destination = { id: 3, city };
  for (const row of [
    { id: 1, source, destination },
    { destination, source },
    { id: 1, source, city },
  ]) {
    const result = check(row);
    assert.equal(result.finding, 'insufficient');
    assert.equal(result.count, 0);
    assert.deepEqual(result.unobserved, ['f1', 'f2']);
  }
  const byId = check({ id: 1, source, city }, { responseIds: ['1'] });
  assert.deepEqual(byId.equal, ['f2']);
  assert.deepEqual(byId.unobserved, ['f1']);
});

test('an explicit relation path can verify or contradict its own value', () => {
  for (const path of ['supplier.city', 'supplier[city]']) {
    const explicit = [label, { ...town, aliases: [path, 'city'] }];
    const good = check({ id: 1, title, supplier: { id: 2, city } }, { fields: explicit });
    assert.equal(good.finding, 'match');
    const wrong = check({ id: 1, title, city, supplier: { city: 'Paris', id: 2 } }, { fields: explicit });
    assert.equal(wrong.finding, 'different');
    assert.deepEqual(wrong.different, ['f2']);
  }
});

test('a parent field cannot substitute for an explicit missing child field', () => {
  const explicit = { ...town, aliases: ['supplier.city', 'city'] };
  for (const place of [city, 'Paris']) {
    const row = { title, city: place, supplier: { id: 2 } };
    const result = check(row, { fields: [label, explicit] });
    assert.equal(result.finding, 'insufficient');
    assert.deepEqual(result.unobserved, ['f2']);
    const both = check(row, { fields: [label, explicit, { ...town, key: 'f3', value: place }] });
    assert.deepEqual(both.equal, ['f1', 'f3']);
    assert.deepEqual(both.unobserved, ['f2']);
  }
  const email = 'lou.' + token + '@example.test';
  const remote: ExpectedField = {
    key: 'f2',
    kind: 'email',
    aliases: ['supplier.email'],
    value: email,
    distinctive: true,
  };
  const opaque = check({ title, customColumn: email, supplier: { id: 2 } }, { fields: [label, remote] });
  assert.deepEqual(opaque.unobserved, ['f2']);
});

test('identity boundaries cover descendants and require the full path through the relation', () => {
  const row = { id: 1, title, supplier: { address: { city: { value: city } }, _id: { $oid: 'b' } } };
  assert.equal(check(row).finding, 'insufficient');
  assert.equal(check(row, { fields: [label, { ...town, aliases: ['address.city'] }] }).finding, 'insufficient');
  const explicit = [label, { ...town, aliases: ['supplier.address.city'] }];
  assert.equal(check(row, { fields: explicit }).finding, 'match');
  for (const key of ['id', 'ID', 'uuid', 'pk', '__recordId', 'supplierId', 'supplier_uuid']) {
    assert.equal(check({ id: 1, title, supplier: { city, [key]: 0 } }).finding, 'insufficient');
  }
});

test('plain nested value objects and a real root-level contradiction keep their usual semantics', () => {
  for (const address of [{ city }, { city, countryId: 2 }, { city: { value: city } }]) {
    assert.equal(check({ id: 1, title, address }).finding, 'match');
  }
  const wrong = check({ id: 1, title, city: 'Paris', supplier: { city, id: 2 } });
  assert.deepEqual(wrong.different, ['f2']);
  assert.equal(check({ id: 1, title, city, supplier: { city: 'Paris', id: 2 } }).finding, 'match');
});

test('a related value cannot re-enter through unknown labels, a joined name or a flattened caption', () => {
  const fullName: ExpectedField = {
    key: 'f2',
    kind: 'name',
    aliases: ['name'],
    value: 'Lou ' + token,
    distinctive: true,
  };
  const named = [label, fullName];
  for (const supplier of [
    { id: 2, customColumn: fullName.value },
    { id: 2, firstName: 'Lou', lastName: token },
    { id: 2, displayName: fullName.value },
  ]) {
    const result = check({ title, supplier, __text: title + ' ' + fullName.value }, { fields: named });
    assert.equal(result.finding, 'insufficient');
    assert.deepEqual(result.equal, ['f1']);
  }
});

test('a selected option can expose its own key without donating its other fields', () => {
  const row = { id: 1, title, supplier: { id: 2, city, name: 'Company' } };
  for (const alias of ['supplier', 'supplierId']) {
    const option: ExpectedField = {
      key: 'f3',
      kind: 'choice',
      aliases: [alias],
      value: '2',
      distinctive: false,
    };
    const result = check(row, { fields: [...fields, option] });
    assert.deepEqual(result.equal, ['f1', 'f3']);
    assert.deepEqual(result.unobserved, ['f2']);
    const explicit = [label, { ...town, aliases: ['supplier.city'] }, option];
    assert.equal(check(row, { fields: explicit }).finding, 'match');
  }
  const nested: ExpectedField = {
    key: 'f2',
    kind: 'choice',
    aliases: ['country'],
    value: 'fr',
    distinctive: false,
  };
  const other = { title, supplier: { id: 2, country: { id: 'fr' } } };
  assert.equal(check(other, { fields: [label, nested] }).finding, 'insufficient');
});

test('changing a related id and city does not change the parent snapshot or merge different parents', () => {
  const snapshots: string[] = [];
  const options = {
    token,
    fields,
    trackSnapshot: (ids: string[], signature: string) => {
      snapshots.push(JSON.stringify([ids, signature]));
    },
  };
  const first = { id: 11, title, city, supplier: { id: 42, city: 'Paris' } };
  const second = { id: 11, title, city, supplier: { id: 12, city: 'Nice' } };
  assert.equal(check(first, options).finding, 'match');
  assert.equal(check(second, options).finding, 'match');
  assert.equal(snapshots.length, 2);
  assert.equal(snapshots[0], snapshots[1]);
  assert.equal(matchSample(sample(first, second), options).count, 1);
  assert.equal(matchSample(sample(first, { ...first, id: 12 }), options).finding, 'multiple');
});

test('the independent POST diagnostic observes the same entity boundaries', () => {
  const input = { title, supplier: { id: 2, city: 'Paris' } };
  const submit = (intended: ExpectedField[]) =>
    compareSubmission(JSON.stringify({ input }), 'application/json', intended, token)?.map((f) => f.state);
  assert.deepEqual(submit(fields), ['equal', 'hidden']);
  assert.deepEqual(submit([label, { ...town, aliases: ['supplier.city'] }]), ['equal', 'different']);
});

const name = 'Lou ' + token;
const email = 'lou.' + token + '@example.test';
const contactFields: ExpectedField[] = [
  { key: 'f1', kind: 'name', aliases: ['name', 'nom'], value: name, distinctive: true },
  { key: 'f2', kind: 'email', aliases: ['email', 'courriel'], value: email, distinctive: true },
  { ...town, key: 'f3' },
];

/** Exercise the same decision chain as an observed list and a write Location
 * without making requests, starting a browser or reading application fixtures. */
function verdict(list: RecordData, detail: RecordData = list) {
  function read(record: RecordData, single: boolean): Reading {
    const origin = single ? 'write-location' : 'observed-list';
    const key = single ? 'contact' : 'contacts';
    const url = 'https://example.test/contacts' + (single ? '/1' : '');
    const [sample] = extractJson(single ? record : [record], { key, source: 'rest', linked: true });
    return {
      origin,
      sample,
      target: { url, key, origin, channel: 'rest', partial: false, linked: true, priority: 1 },
    };
  }
  const reads = [read(list, false), read(detail, true)];
  const observations = new Observations(contactFields, token, new Map());
  observations.push(reads, ['1'], 0);
  const result = observations.push(reads, ['1'], 500);
  return observations.decide(
    result,
    { submissions: 1, writes: 1, accepted: 1, rejected: 0, failed: 0, readAttempts: 4, blocked: 0 },
    { overflow: false, blockedWrite: false, incomplete: false, failedRead: false, active: false },
  );
}

test('a company city is not a visible contact city in either a list or its detail', () => {
  for (const value of [city, 'Elsewhere', null, '']) {
    const projection = { id: 1, name, email, company: { city: value } };
    for (const result of [verdict(projection), verdict({ id: 1, name, email }, projection)]) {
      assert.equal(result.outcome, 'observed');
      assert.deepEqual(result.reasons, ['some-fields-hidden']);
      assert.deepEqual(
        result.evidence.fields.map((f) => f.state),
        ['equal', 'equal', 'hidden'],
      );
    }
  }
});

test('a projected city in a separate or unknown object provides no evidence for the contact', () => {
  for (const branch of [
    'office',
    'branch',
    'team',
    'event',
    'parent',
    'venue',
    'bureau',
    'équipe',
    'sidecar',
    'x93',
  ]) {
    for (const place of [city, 'Headquarters', null]) {
      const contact = { id: 1, name, email };
      const related = { [branch]: { city: place } };
      const projection = { ...contact, ...related };
      for (const result of [verdict(projection), verdict(contact, projection), verdict(projection, contact)]) {
        assert.equal(result.outcome, 'observed', branch);
        assert.deepEqual(
          result.evidence.fields.map((f) => f.state),
          ['equal', 'equal', 'hidden'],
        );
      }
      const actual = place === city ? 'Other' : city;
      const own = { ...contact, address: { city: actual } };
      const outcome = actual === city ? 'confirmed' : 'wrong-value';
      assert.equal(verdict({ ...own, ...related }, { ...related, ...own }).outcome, outcome, branch);
    }
  }
});

test('an opaque container cannot delegate to its profile, address or value descendants', () => {
  for (const via of ['proxy', 'anything', 'event', 'office', 'parent']) {
    const other = { profile: { firstName: 'Lou', lastName: token, email }, address: { city: { value: city } } };
    const nested = { [via]: other };
    const hidden = check({ name, ...nested, __text: [name, email, city].join(' ') }, { fields: contactFields });
    assert.deepEqual(hidden.equal, ['f1']);
    assert.deepEqual(hidden.unobserved, ['f2', 'f3']);
    assert.equal(check({ [via]: { name, email, city } }, { fields: contactFields }).count, 0);
    assert.equal(check({ title, profile: nested }).finding, 'insufficient');
    assert.equal(
      check({ title, [via]: { text: city, other: email } }, { fields: [label, contactFields[1]] }).finding,
      'insufficient',
    );
  }
  for (const value of [city, 'Other']) {
    for (const wrapped of [{ value }, { name: value }]) {
      assert.deepEqual(check({ title, otherCity: wrapped }).unobserved, ['f2']);
    }
    const explicit = [label, { ...town, aliases: ['otherCity', 'city'] }];
    const projected = check({ title, otherCity: { value } }, { fields: explicit });
    assert.equal(projected.finding, value === city ? 'match' : 'different');
  }
});

test('only the explicitly requested path may use a remote branch, even with a missing branch', () => {
  for (const prefix of ['office', 'branch', 'team', 'event', 'parent', 'venue', 'x93']) {
    for (const key of [prefix + '.city', prefix + '[city]']) {
      const remote = { ...town, aliases: [key, 'city'] };
      const options = { fields: [label, remote] };
      const exact = { title, city: 'Other', [prefix]: { city } };
      const wrong = { title, city, [prefix]: { city: 'Other' } };
      assert.equal(check(exact, options).finding, 'match', key);
      assert.deepEqual(check(wrong, options).different, ['f2'], key);
      assert.deepEqual(check({ title, city }, options).unobserved, ['f2'], key);
      const both = [label, remote, { ...town, key: 'f3', value: 'Other' }];
      assert.equal(check(exact, { fields: both }).finding, 'match', key);
      assert.deepEqual(check(wrong, { fields: both }).different, ['f2', 'f3'], key);
    }
  }
});

test('a matching accessible label can identify a qualified HTML heading', () => {
  const venue: ExpectedField = {
    ...label,
    kind: 'name',
    aliases: ['name', 'id_name', 'Venue name:'],
    controlLabel: 'Venue name:',
  };
  const row = { 'Venue name': title, City: city };
  const html = (record: RecordData, field = venue) =>
    matchSample({ ...sample(record), source: 'html' }, { token, fields: [field, town] });
  assert.equal(html(row).finding, 'match');
  assert.equal(html({ ...row, City: 'Grenoble' }).finding, 'different');
  assert.notEqual(html({ ...row, Name: 'Somebody else' }).finding, 'match');
  assert.notEqual(html(row, { ...venue, controlLabel: undefined }).finding, 'match');
  assert.notEqual(html(row, { ...venue, controlLabel: 'Name' }).finding, 'match');
  assert.notEqual(html({ venueName: title, city }).finding, 'match');
  assert.notEqual(check(row, { fields: [venue, town] }).finding, 'match');
  assert.notEqual(check({ venue: { name: title }, city }, { fields: [venue, town] }).finding, 'match');
});

test('flattened relationship columns still need an explicit control', () => {
  for (const key of [
    'officeCity',
    'branch_city',
    'team.city',
    'event[city]',
    'parentCity',
    'venueCity',
    'bureauVille',
    'equipe_ville',
    'sidecar.city',
    'x93[city]',
  ]) {
    for (const place of [city, 'Elsewhere']) {
      const row = { title, [key]: place };
      assert.deepEqual(check(row).unobserved, ['f2'], key);
      const explicit = [label, { ...town, aliases: [key, 'city'] }];
      assert.equal(check(row, { fields: explicit }).finding, place === city ? 'match' : 'different', key);
      assert.deepEqual(check({ title, city }, { fields: explicit }).unobserved, ['f2'], key);
    }
  }
  for (const branch of ['office', 'branch', 'team', 'event', 'parent', 'venue', 'sidecar', 'x93']) {
    for (const key of [branch + '_city', branch + 'City']) {
      const explicit = [label, { ...town, aliases: [key, 'city'] }];
      const row = { title, city: 'Other', [branch]: { city } };
      assert.equal(check(row, { fields: explicit }).finding, 'match', key);
    }
  }
});

test('ordinary record envelopes do not hide a qualified field or erase a separate scope', () => {
  const explicit = [label, { ...town, aliases: ['office.city', 'city'] }];
  for (const data of [
    { office: { city } },
    { attributes: { office: { city } } },
    { data: { fields: { office: { city } } } },
  ]) {
    assert.equal(check({ title, city: 'Other', ...data }, { fields: explicit }).finding, 'match');
    assert.equal(check({ title, ...data }).finding, 'insufficient');
    assert.equal(check({ title, unrelated: data }, { fields: explicit }).finding, 'insufficient');
  }
  const identified = { title, attributes: { id: 9, office: { city } } };
  assert.equal(check(identified, { fields: explicit }).finding, 'insufficient');
  const complete = [label, { ...town, aliases: ['attributes.office.city'] }];
  assert.equal(check(identified, { fields: complete }).finding, 'match');
});

test('a selected relationship and a qualified field can share a serialization envelope', () => {
  const remote = { ...town, aliases: ['office.city', 'city'] };
  for (const alias of ['office', 'officeId']) {
    const selected: ExpectedField = {
      key: 'f3',
      kind: 'choice',
      aliases: [alias],
      value: '2',
      distinctive: false,
    };
    for (const id of [2, 3]) {
      const row = { id: 1, attributes: { title, office: { city, id, name: 'Other' } } };
      const bound = check(row, { fields: [label, remote, selected] });
      assert.equal(bound.finding, id === 2 ? 'match' : 'different', alias);
      assert.deepEqual(bound.different, id === 2 ? [] : ['f3'], alias);
      const unbound = check(row, { fields: [label, town, selected] });
      assert.deepEqual(unbound.unobserved, ['f2']);
    }
  }
});

test('record, contact, profile and postal components keep their own ordinary fields', () => {
  for (const envelope of [
    'attributes',
    'entity',
    'entry',
    'fields',
    'data',
    'record',
    'properties',
    'contact',
    'client',
    'profile',
    'profil',
    'person',
    'personne',
    'personalInfo',
    'contactDetails',
    'coordonnées',
  ]) {
    for (const place of [city, 'Elsewhere']) {
      const row = { id: 1, [envelope]: { name, email, city: place } };
      assert.equal(verdict(row).outcome, place === city ? 'confirmed' : 'wrong-value', envelope);
    }
  }
  for (const container of [
    'address',
    'adresse',
    'home',
    'homeAddress',
    'postal_address',
    'adressePostale',
    'location',
    'locationData',
    'localisation',
    'domicile',
    'residence',
  ]) {
    for (const place of [city, 'Elsewhere']) {
      const row = { id: 1, name, email, [container]: { city: place } };
      assert.equal(verdict(row).outcome, place === city ? 'confirmed' : 'wrong-value', container);
    }
  }
  for (const location of [
    { address: { home: { city } } },
    { home: { address: { city } } },
    { profile: { address: { locality: city } } },
    { city: { name: city } },
    { city: { value: city } },
    { 'city.name': city },
    { 'address[city][name]': city },
  ]) {
    assert.equal(verdict({ id: 1, name, email, ...location }).outcome, 'confirmed');
  }
  const addressName = verdict({ id: 1, email, address: { name, city } });
  assert.deepEqual(
    addressName.evidence.fields.map((f) => f.state),
    ['hidden', 'equal', 'equal'],
  );
});

test('submitted fields obey the same opaque object boundaries as independent reads', () => {
  const payload = { input: { name, email, sidecar: { city: 'Other' } } };
  const compare = (fields: ExpectedField[]) =>
    compareSubmission(JSON.stringify(payload), 'application/json', fields, token)?.map((f) => f.state);
  assert.deepEqual(compare(contactFields), ['equal', 'equal', 'hidden']);
  const remote = { ...contactFields[2], aliases: ['sidecar.city', 'city'] };
  assert.deepEqual(compare([contactFields[0], contactFields[1], remote]), ['equal', 'equal', 'different']);
});

test('an organization email does not confirm or contradict a missing personal email', () => {
  for (const address of [email, 'somebody-else@example.test']) {
    const result = verdict({ id: 1, name, city, company: { email: address } });
    assert.equal(result.outcome, 'observed');
    assert.deepEqual(
      result.evidence.fields.map((f) => f.state),
      ['equal', 'hidden', 'equal'],
    );
  }
  const mixed = verdict({ id: 1, name, city: 'Other', company: { email } });
  assert.equal(mixed.outcome, 'wrong-value');
  assert.deepEqual(
    mixed.evidence.fields.map((f) => f.state),
    ['equal', 'hidden', 'different'],
  );
});

test('a matching employer city cannot hide a wrong personal locality or outrank a correct one', () => {
  for (const own of [city, 'Ailleurs']) {
    const company = { city: own === city ? 'Ailleurs' : city };
    for (const direct of [
      { locality: own },
      { Ville: own },
      { addressLocality: own },
      { contact: { city: own } },
      { address: { city: own } },
      { adresse: { ville: own } },
    ]) {
      for (const row of [
        { id: 1, name, email, ...direct, company },
        { company, id: 1, ...direct, name, email },
      ]) {
        assert.equal(verdict(row).outcome, own === city ? 'confirmed' : 'wrong-value');
      }
    }
  }
});

test('common named third parties without IDs keep their own nested field scopes', () => {
  for (const role of [
    'company',
    'organization',
    'organisation',
    'société',
    'entreprise',
    'employer',
    'employeur',
    'supplier',
    'fournisseur',
    'vendor',
    'partner',
    'partenaire',
    'owner',
    'createdBy',
    'accountManager',
  ]) {
    for (const value of [city, 'Other']) {
      const related = { address: { city: value } };
      const result = check({ title, [role]: related });
      assert.equal(result.finding, 'insufficient', role);
      assert.deepEqual(result.unobserved, ['f2']);
      const bound = [label, { ...town, aliases: [role + '.address.city'] }];
      assert.equal(
        check({ title, [role]: related }, { fields: bound }).finding,
        value === city ? 'match' : 'different',
      );
    }
  }
});

test('an explicit company city and a personal city are not interchangeable in either direction', () => {
  for (const path of ['company.city', 'company[city]', 'company_city', 'companyCity']) {
    const business = { ...town, aliases: [path, 'city'] };
    const explicit = [label, business];
    assert.equal(check({ title, city: 'Other', company: { city } }, { fields: explicit }).finding, 'match');
    assert.equal(check({ title, city, company: { city: 'Other' } }, { fields: explicit }).finding, 'different');
    assert.equal(check({ title, companyCity: city }, { fields: explicit }).finding, 'match');
    for (const missing of [
      { title, city },
      { title, city, company: { name: 'Other' } },
    ]) {
      assert.equal(check(missing, { fields: explicit }).finding, 'insufficient');
    }
    const both = [...explicit, { ...town, key: 'f3', value: 'Paris' }];
    const right = check({ title, city: 'Paris', company: { city } }, { fields: both });
    assert.deepEqual(right.equal, ['f1', 'f2', 'f3']);
    const swapped = check({ title, city, company: { city: 'Paris' } }, { fields: both });
    assert.deepEqual(swapped.different, ['f2', 'f3']);
  }
});

test('a secondary hint cannot redirect an actual personal field to the organization', () => {
  const contactEmail = { ...contactFields[1], aliases: ['email', 'Company email', 'companyEmail'] };
  const qualified = { ...contactEmail, aliases: ['companyEmail', 'email'] };
  for (const projected of [{ company: { email } }, { companyEmail: email }]) {
    const row = { id: 1, name, email: 'other@example.test', ...projected };
    const personal = [contactFields[0], contactEmail];
    assert.deepEqual(check(row, { fields: personal }).different, ['f2']);
    assert.deepEqual(check({ name, ...projected }, { fields: personal }).unobserved, ['f2']);
    assert.equal(check(row, { fields: [contactFields[0], qualified] }).finding, 'match');
  }
  const personal = { ...contactFields[0], aliases: ['name', 'Company name', 'Company'] };
  const business: ExpectedField = { ...personal, key: 'f3', kind: 'company', aliases: ['companyName'] };
  for (const controls of [
    [personal, contactFields[1]],
    [personal, contactFields[1], business],
  ]) {
    for (const organization of [{ companyName: name }, { company: name }, { company: { name } }]) {
      const result = check({ ...organization, email }, { fields: controls });
      assert.deepEqual(result.unobserved, ['f1']);
    }
  }
  const owner = { ...contactFields[0], aliases: ['ownerName', 'name'] };
  const named = check({ name: 'Other', owner: { name } }, { fields: [owner] });
  assert.equal(named.finding, 'match');
});

test('flattened company fields require a qualified key instead of a generic suffix', () => {
  for (const key of [
    'companyCity',
    'company_city',
    'company.city',
    'employer_location_city',
    'organisationVille',
  ]) {
    assert.equal(check({ title, [key]: city }).finding, 'insufficient', key);
    assert.equal(check({ title, [key]: 'Other' }).finding, 'insufficient', key);
    assert.equal(
      check({ title, [key]: city }, { fields: [label, { ...town, aliases: [key] }] }).finding,
      'match',
    );
  }
});

test('a third-party marker on an unrelated row cannot change a complete reading into a suspected duplicate', () => {
  const current = { id: 1, name, email, city };
  const prior = { id: 2, name: 'Nina', email: 'other@example.test', city: 'Rouen' };
  const options = { token, fields: contactFields };
  const baseline = matchSample(sample(current, prior), options);
  assert.equal(baseline.enumerable, true);
  for (const extra of [
    { company: { name, email } },
    { companyEmail: email },
    { company_name: name },
    { supplierDisplayName: name },
    { owner_email: email },
  ]) {
    assert.deepEqual(matchSample(sample(current, { ...prior, ...extra }), options), baseline);
  }
});

test('ordinary collection formats keep earlier contacts, repeated rows and real duplicates distinct', () => {
  const shapes = [
    (rows: RecordData[]) => ({ items: rows }),
    (rows: RecordData[]) => ({
      data: rows.map(({ id, ...attributes }) => ({ id, type: 'contacts', attributes })),
    }),
    (rows: RecordData[]) => ({ data: { contacts: { edges: rows.map((node) => ({ node })) } } }),
    (rows: RecordData[]) => Object.fromEntries(rows.map((row) => [String(row.id), row])),
  ];
  for (const shape of shapes) {
    function read(...rows: RecordData[]) {
      const collection = extractJson(shape(rows), { source: 'rest', key: 'contacts', linked: true }).find(
        (sample) => sample.shape === 'collection',
      );
      assert.ok(collection);
      return collection;
    }
    const old = { id: 1, name: 'Anna', email: 'anna@example.test', city: 'Rouen' };
    const options = { token, fields: contactFields, before: read(old) };
    const other = { ...old, unrelated: { profile: { name, email, city } } };
    const current = { id: 2, name, email, home: { city }, event: { city: 'Other' } };
    const single = matchSample(read(other, current, current), options);
    assert.equal(single.finding, 'match');
    assert.equal(single.count, 1);
    assert.equal(single.enumerable, true);
    const duplicate = matchSample(read(current, other, { ...current, id: 3 }), options);
    assert.equal(duplicate.finding, 'multiple');
    assert.equal(duplicate.count, 2);
  }
});

test('a card can still present individual fields after removing an unrelated company column', () => {
  const read = (record: RecordData) =>
    matchSample({ ...sample(record), source: 'html' }, { token, fields: contactFields });
  const text = [name, email, city].join(' • ');
  assert.equal(read({ __text: text + ' • Atelier', companyName: 'Atelier' }).finding, 'match');
  const hidden = read({ __text: text, companyEmail: email });
  assert.deepEqual(hidden.unobserved, ['f2']);
  assert.deepEqual(hidden.equal, ['f1', 'f3']);
});

test('company names and choice keys stay observable without supplying personal names or locations', () => {
  const business = 'Atelier ' + token;
  const company: ExpectedField = {
    key: 'f2',
    kind: 'company',
    aliases: ['companyName', 'company'],
    value: business,
    distinctive: true,
  };
  for (const row of [
    { company: business },
    { companyName: business },
    { company: { name: business } },
    { entreprise: { nom: business } },
    { profile: { companyName: business } },
    { organization_name: business },
    { organization: { displayName: business } },
    { company: { companyName: business } },
  ]) {
    assert.equal(check({ title, ...row }, { fields: [label, company] }).finding, 'match');
  }
  for (const row of [
    { parentCompany: business },
    { parentCompany: { name: business } },
    { company: { parentCompany: business } },
  ]) {
    assert.equal(check({ title, ...row }, { fields: [label, company] }).finding, 'insufficient');
  }
  const selected: ExpectedField = {
    key: 'f3',
    kind: 'choice',
    aliases: ['company'],
    value: 'fr',
    distinctive: false,
  };
  const selectedRow = check({ title, company: { code: 'fr', name, city } }, { fields: [...fields, selected] });
  assert.deepEqual(selectedRow.equal, ['f1', 'f3']);
  assert.deepEqual(selectedRow.unobserved, ['f2']);
  const missing = check({ email, city, company: { name } }, { fields: contactFields });
  assert.deepEqual(missing.unobserved, ['f1']);
});

test('a company selector keeps its control key across scalar and option-object projections', () => {
  const select: ExpectedField = {
    key: 'f2',
    kind: 'choice',
    aliases: ['companyId', 'company'],
    value: '2',
    distinctive: false,
  };
  for (const row of [
    { company: 2 },
    { companyId: 2 },
    { company: { id: 2, name } },
    { company: { value: '2', label: name } },
  ]) {
    assert.equal(check({ title, ...row }, { fields: [label, select] }).finding, 'match');
  }
  assert.equal(check({ title, company: { id: 3, name } }, { fields: [label, select] }).finding, 'different');
});

test('a combined personal name stays usable even if a partner projects both name parts', () => {
  const first: ExpectedField = {
    key: 'f1',
    kind: 'first',
    aliases: ['prénom'],
    value: 'Lou',
    distinctive: false,
  };
  const last: ExpectedField = {
    key: 'f2',
    kind: 'last',
    aliases: ['nom de famille'],
    value: token,
    distinctive: true,
  };
  const person = { fullName: name, partner: { firstName: 'Other', lastName: 'Name' } };
  assert.equal(check(person, { fields: [first, last] }).finding, 'match');
});

test('a third party cannot donate markers, opaque values, name joins or text fragments', () => {
  const business = { firstName: 'Lou', lastName: token, email, custom: title, city };
  assert.equal(check({ id: 1, company: business }).count, 0);
  const hidden = check(
    { id: 1, email, company: business, __text: [name, email, city].join(' ') },
    { fields: contactFields },
  );
  assert.deepEqual(hidden.equal, ['f2']);
  assert.deepEqual(hidden.unobserved, ['f1', 'f3']);
  const person = { firstName: 'Lou', lastName: token };
  const result = check(
    { id: 1, person, email, address: { city }, company: business },
    { fields: contactFields },
  );
  assert.equal(result.finding, 'match');
});
