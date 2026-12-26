import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Control } from '../../src/form/describe';
import { aliasesFor } from '../../src/form/intent';
import type { ExpectedField, FieldKind } from '../../src/form/types';
import { propose } from '../../src/form/values';
import { extractJson } from '../../src/evidence/json';
import { matchSample } from '../../src/evidence/match';
import type { RecordData } from '../../src/evidence/types';

function input(name: string, label: string, type = 'text'): Control {
  return {
    name,
    label,
    type,
    id: name,
    selector: '',
    tag: 'input',
    title: '',
    testId: '',
    groupLabel: '',
    required: true,
    disabled: false,
    readonly: false,
    autocomplete: '',
    placeholder: '',
    inputMode: '',
    existing: false,
    min: '',
    max: '',
    minLength: -1,
    maxLength: -1,
    step: '',
    pattern: '',
    options: [],
    checked: false,
    suggestion: false,
  };
}

// Exercise the actual inference and normalization boundaries, using only
// synthetic in-memory inputs. No website, server or Playwright process.
test('inferred French form intent survives nested GraphQL reads with independent schema names', () => {
  const controls: Control[] = [
    input('first_name', 'Prénom'),
    input('last_name', 'Nom de famille'),
    input('email', 'Courriel', 'email'),
    input('telephone', 'Téléphone', 'tel'),
    input('company', 'Entreprise'),
    input('city', 'Ville'),
    input('postalCode', 'Code postal'),
    input('street', 'Adresse'),
    input('birth', 'Jour', 'date'),
    input('website', 'URL', 'url'),
    input('description', 'Remarques'),
    {
      ...input('countryCode', 'Pays', 'select-one'),
      tag: 'select',
      options: [{ value: 'fr', label: 'France' }],
    },
  ];
  const token = 't8svx529nd';
  const proposal = propose(controls, token);
  assert.ok(proposal.ok);
  const fields: ExpectedField[] = proposal.items.map(({ field, kind, trials }, i) => ({
    key: 'f' + (i + 1),
    aliases: aliasesFor(field, kind),
    kind,
    ...trials[0],
  }));
  function intent(kind: FieldKind) {
    const field = fields.find((item) => item.kind === kind);
    assert.ok(field, kind);
    return field;
  }
  const locationData = {
    ville: intent('city').value,
    code_postal: intent('postal').value,
    rue: intent('address').value,
  };
  const row = {
    id: 101,
    profile: {
      givenName: intent('first').value,
      familyName: intent('last').value,
      courriel: intent('email').value,
      tel: intent('phone').value.replace(/(\d\d)(?=\d)/g, '$1 '),
      companyName: intent('company').value,
    },
    locationData,
    birth: intent('date').value,
    siteWeb: intent('url').value,
    notes: intent('note').value,
    country: { id: 12, code: intent('choice').value, name: 'France' },
  };
  function read(...nodes: RecordData[]) {
    const data = { contacts: { edges: nodes.map((node) => ({ node })) } };
    const [sample] = extractJson({ data }, { source: 'graphql', key: 'read', linked: true });
    assert.ok(sample);
    return sample;
  }
  const options = { fields, token };
  const fresh = read(row);
  const intact = matchSample(fresh, options);
  assert.equal(intact.finding, 'match');
  assert.equal(intact.equal.length, controls.length);
  const wrong = matchSample(read({ ...row, locationData: { ...locationData, ville: 'Ailleurs' } }), options);
  assert.equal(wrong.finding, 'different');
  assert.deepEqual(wrong.different, [intent('city').key]);
  const { ville, ...rest } = locationData;
  const hidden = matchSample(read({ ...row, locationData: rest }), options);
  assert.equal(hidden.finding, 'insufficient');
  assert.deepEqual(hidden.unobserved, [intent('city').key]);
  assert.equal(matchSample(read(row, { ...row, id: 102 }), options).finding, 'multiple');
  assert.equal(matchSample(fresh, { ...options, before: fresh }).finding, 'insufficient');
  assert.ok(!JSON.stringify(intact).includes(token));
  assert.ok(!JSON.stringify(intact).includes(ville));
});
