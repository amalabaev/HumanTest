import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { FieldResult } from '../../src/core/types';
import type { ExpectedField } from '../../src/form/types';
import { combineSubmissions, compareSubmission } from '../../src/evidence/wire';

const token = 'y7fcp1w8';
const name = 'Zoé Martin ' + token;
const email = 'zoe+' + token + '@example.test';
const phone = '0617835294';
const city = 'Saint-Étienne';
const complete = { name, email, phone, city };
const fields: ExpectedField[] = [
  { key: 'f1', kind: 'name', aliases: ['nom complet', 'full_name', 'name'], value: name, distinctive: true },
  { key: 'f2', kind: 'email', aliases: ['courriel', 'email'], value: email, distinctive: true },
  { key: 'f3', kind: 'phone', aliases: ['telephone', 'phone'], value: phone, distinctive: true },
  { key: 'f4', kind: 'city', aliases: ['ville', 'city'], value: city, distinctive: false },
];
const json = 'application/json; charset=UTF-8';
const form = 'application/x-www-form-urlencoded;charset=utf-8';
const boundary = '----TextParts-1203';
const multi = 'multipart/form-data; boundary="' + boundary + '"';
const allEqual = ['equal', 'equal', 'equal', 'equal'];

function submitted(body: unknown, expected = fields) {
  return compareSubmission(JSON.stringify(body), json, expected, token);
}
function states(result: FieldResult[] | undefined) {
  return result?.map((field) => field.state);
}
function multipart(pairs: string[][]) {
  return (
    pairs
      .map(
        ([key, value]) =>
          '--' + boundary + '\r\nContent-Disposition: form-data; name="' + key + '"\r\n\r\n' + value + '\r\n',
      )
      .join('') +
    '--' +
    boundary +
    '--\r\n'
  );
}

test('wire JSON returns only local field ids, kinds and statuses, with no request data', () => {
  const body = Buffer.from(JSON.stringify({ ...complete, privateAction: 'internal', password: 'sensitive' }));
  const original = Buffer.from(body);
  const result = compareSubmission(body, json, fields, token);
  assert.deepEqual(
    result,
    fields.map(({ key, kind }) => ({ key, kind, state: 'equal' })),
  );
  assert.deepEqual(body, original);
  const text = JSON.stringify(result);
  for (const privateText of [name, email, phone, city, token, 'privateAction', 'sensitive', 'nom complet']) {
    assert.ok(!text.includes(privateText));
  }
});

test('wrong, null, absent and masked fields have distinct meanings at submission', () => {
  const wrong = { name, email: 'other@example.test', phone: '0617835295' };
  assert.deepEqual(states(submitted(wrong)), ['equal', 'different', 'different', 'hidden']);
  assert.deepEqual(states(submitted({ name, email: null, city: '' })), [
    'equal',
    'different',
    'hidden',
    'different',
  ]);
  assert.deepEqual(states(submitted({ name, email: 'z***@example.test', city })), [
    'equal',
    'hidden',
    'hidden',
    'equal',
  ]);
  assert.deepEqual(states(submitted({ email: 'changed+' + token + '@example.test' })), [
    'hidden',
    'different',
    'hidden',
    'hidden',
  ]);
});

test('canonical formats, French labels and nested JSON API attributes use the same comparisons as reads', () => {
  const attributes = {
    profile: { fullName: name.normalize('NFD'), courriel: email.toUpperCase(), téléphone: '06 17-83.52.94' },
    adresse: { ville: city },
  };
  const body = JSON.stringify({ data: { type: 'contacts', attributes } });
  const result = compareSubmission(body, 'Application/Vnd.Api+JSON; charset="utf-8"', fields, token);
  assert.deepEqual(states(result), allEqual);
  assert.deepEqual(
    states(submitted({ record: { nom_complet: name, adresse_electronique: email, ville: city } })),
    ['equal', 'equal', 'hidden', 'equal'],
  );
});

test('the transmitted control value is compared, not a dropdown display label', () => {
  const choice: ExpectedField = {
    key: 'f5',
    kind: 'choice',
    aliases: ['country'],
    value: 'fr',
    displayValues: ['France'],
    distinctive: false,
  };
  assert.deepEqual(states(submitted({ name, country: 'France' }, [fields[0], choice])), ['equal', 'different']);
  assert.deepEqual(states(submitted({ name, country: 'fr' }, [fields[0], choice])), ['equal', 'equal']);
});

test('a distinctive constrained value is sufficient, a common field or a marker in metadata is not', () => {
  assert.deepEqual(states(submitted({ phone })), ['hidden', 'hidden', 'equal', 'hidden']);
  assert.equal(submitted({ city }), undefined);
  assert.equal(submitted({ email: 'other@example.test', csrfToken: token, city }), undefined);
  assert.equal(submitted({ original: complete, name: 'other' }), undefined);
  assert.equal(submitted({ queryString: token, echoBody: complete }), undefined);
});

test('a single GraphQL mutation maps its actual variable to the argument, independent of variable names', () => {
  const query = 'mutation Save($contact: ContactInput!) { saveContact(input: $contact) { id } }';
  const operation = { query, operationName: 'Save', variables: { contact: { ...complete, city: 'Ailleurs' } } };
  assert.deepEqual(states(submitted(operation)), ['equal', 'equal', 'equal', 'different']);
  const decoy = { ...operation, variables: { unrelated: complete, contact: { city: 'Elsewhere' } } };
  assert.equal(submitted(decoy), undefined);
  assert.deepEqual(states(submitted({ variables: { input: complete }, operationName: 'Save' })), allEqual);
  assert.deepEqual(states(submitted({ variables: { data: { attributes: complete } } })), allEqual);
});

test('GraphQL object arguments expose swapped variables and leave omitted optional ones hidden', () => {
  const query =
    'mutation Save($a:String!, $b:String!, $c:String) {' +
    ' saveContact(input:{email:$a, fullName:$b, city:$c}) { id } }';
  const before = submitted({ query, variables: { a: email, b: name } });
  assert.deepEqual(states(before), ['equal', 'equal', 'hidden', 'hidden']);
  const swapped = submitted({ query, variables: { a: name, b: email, c: city } });
  assert.deepEqual(states(swapped), ['different', 'different', 'hidden', 'equal']);
});

test('a query, ambiguous mutation, invalid document or unrelated variable is never a wire match', () => {
  const variables = { input: complete };
  for (const query of [
    'query Read($input: Contact!) { contacts(filter: $input) { id } }',
    'mutation A { save(input:$input){ id } other(input:$input){ id } }',
    'mutation A { save(input:$input){ id } } mutation B { save(input:$input){ id } }',
    'mutation A { save(input: $absent){ id } }',
    'mutation A { save(input:$input) @skip(if:true) { id } }',
    'mutation A { save(input: [$input]) { id } }',
    'mutation Broken {',
  ])
    assert.equal(submitted({ query, variables }), undefined);
  assert.equal(
    submitted({ query: 'mutation A { save(input:$input) { id } }', operationName: 'B', variables }),
    undefined,
  );
});

test('URL-encoded native fields decode accents, plus signs, embedded separators and structured keys', () => {
  const body = new URLSearchParams({
    'contact[full_name]': name,
    'contact.email': email,
    'contact[phone]': '06 17 83 52 94',
    'adresse[ville]': city,
    _csrf: 'x=y&z',
    submit: 'Créer',
  }).toString();
  assert.deepEqual(states(compareSubmission(Buffer.from(body), form, fields, token)), allEqual);
  const wrong = new URLSearchParams({ name, email: 'other+literal@example.test', city });
  assert.deepEqual(states(compareSubmission(wrong.toString(), form, fields, token)), [
    'equal',
    'different',
    'hidden',
    'equal',
  ]);
});

test('ambiguous URL-encoded paths and malformed encoding invalidate the whole body', () => {
  const start = new URLSearchParams({ name }).toString() + '&';
  for (const tail of [
    'email=x&%65mail=y',
    'obj=x&obj%5Bkey%5D=y',
    'obj.key=a&obj%5Bkey%5D=b',
    'people%5B0%5D%5Bemail%5D=x',
    'email%5B%5D=x',
    'email=%zz',
    'email=%ff',
    'email=%00',
    'email',
    '=value',
    'constructor%5Bx%5D=bad',
    '__proto__.flag=x',
  ])
    assert.equal(compareSubmission(start + tail, form, fields, token), undefined, tail);
});

test('plain multipart controls preserve Unicode and line breaks', () => {
  const body = multipart(Object.entries(complete));
  assert.deepEqual(states(compareSubmission(Buffer.from(body), multi, fields, token)), allEqual);
  const note = 'Première ligne ' + token + '\nDeuxième : "à bientôt"';
  const expected: ExpectedField[] = [
    { key: 'f1', kind: 'note', aliases: ['note'], value: note, distinctive: true },
  ];
  const multiline = multipart([['note', note.replace('\n', '\r\n')]]).replace(
    'name="note"',
    'name="note"\r\nContent-Type: text/plain; charset=utf-8',
  );
  assert.deepEqual(states(compareSubmission(multiline, multi, expected, token)), ['equal']);
});

test('native FormData framing works without network access and text files are still excluded', async () => {
  const data = new FormData();
  for (const [key, value] of Object.entries(complete)) data.append(key, value);
  async function inspect() {
    const encoded = new Response(data);
    const type = encoded.headers.get('content-type')!;
    return compareSubmission(Buffer.from(await encoded.arrayBuffer()), type, fields, token);
  }
  assert.deepEqual(states(await inspect()), allEqual);
  data.append('attachment', new Blob(['plain text'], { type: 'text/plain' }), 'note.txt');
  assert.equal(await inspect(), undefined);
});

test('multipart file parts, unknown headers, repeated names and incomplete framing are skipped', () => {
  const body = multipart(Object.entries(complete));
  for (const malformed of [
    body.replace('name="city"', 'name="city"; filename="document.txt"'),
    body.replace('name="city"', 'name="city"; filename=""'),
    body.replace('name="city"', 'name="city"\r\nContent-Type: application/octet-stream'),
    body.replace('name="city"', 'name="city"\r\nContent-Type: text/plain; charset="utf-8'),
    body.replace('name="city"', 'name="city"\r\nContent-Transfer-Encoding: base64'),
    body.replace('name="city"', 'name="name"'),
    body.replace(city, 'a\u0001b'),
    body.slice(0, -5),
    body + 'tail',
    body.replace(/\r\n/g, '\n'),
  ])
    assert.equal(compareSubmission(malformed, multi, fields, token), undefined);
  assert.equal(compareSubmission(body, 'multipart/form-data', fields, token), undefined);
  assert.equal(compareSubmission(body, multi + '; boundary=another', fields, token), undefined);
});

test('ambiguous envelopes, multiple objects and batches do not yield partial assertions', () => {
  for (const input of [
    [complete],
    [complete, complete],
    { items: [complete] },
    { input: [complete] },
    { variables: { input: complete, data: complete } },
    { input: complete, extra: complete },
    { payload: complete, name },
    { one: complete, two: complete },
    { body: { one: complete, two: complete } },
    { custom: { nested: { one: complete, two: complete } } },
  ])
    assert.equal(submitted(input), undefined);
});

test('duplicate JSON properties including Unicode-escaped spellings cannot overwrite evidence', () => {
  const good = JSON.stringify(name);
  for (const body of [
    '{"name":"wrong","name":' + good + '}',
    '{"name":"wrong","nam\\u0065":' + good + '}',
    '{"data":{"name":"wrong"},"data":{"name":' + good + '}}',
    '{"name":' + good + ',"__proto__":{}}',
  ])
    assert.equal(compareSubmission(body, json, fields, token), undefined);
  assert.deepEqual(
    states(submitted({ ...complete, details: 'Literal text "name": {"nested": 42}' })),
    allEqual,
  );
});

test('size, nesting, byte encoding and declared media type limits are fail-closed', () => {
  const body = JSON.stringify(complete);
  let nested: unknown = complete;
  for (let i = 0; i < 12; i++) nested = { record: nested };
  assert.equal(submitted(nested), undefined);
  assert.equal(submitted({ ...complete, pad: 'é'.repeat(82_000) }), undefined);
  assert.equal(compareSubmission(Buffer.alloc(160_001), json, fields, token), undefined);
  assert.equal(
    compareSubmission(Buffer.concat([Buffer.from(body), Buffer.from([255])]), json, fields, token),
    undefined,
  );
  for (const type of ['', 'application/octet-stream', 'text/plain', 'application/json;charset=iso-8859-1']) {
    assert.equal(compareSubmission(body, type, fields, token), undefined);
  }
  for (const malformed of [null, '', '{', 'null', '"abc"', '123', '{"email":"\\ud800"}']) {
    assert.equal(compareSubmission(malformed, json, fields, token), undefined);
  }
  assert.equal(compareSubmission(body, json, [], token), undefined);
  assert.equal(compareSubmission(body, json, [fields[0], fields[0]], token), undefined);
  assert.equal(compareSubmission(body, json, [{ ...fields[0], key: email }], token), undefined);
  const tooMany = new URLSearchParams(Array.from({ length: 257 }, (_, i) => ['n' + i, 'x']));
  assert.equal(compareSubmission('name=' + name + '&' + tooMany, form, fields, token), undefined);
});

test('combining submissions keeps agreements and hides only fields that changed or disappeared', () => {
  const first = submitted(complete)!;
  const second = submitted({ name, phone, email: 'other@example.test' })!.reverse();
  const original = JSON.stringify([first, second]);
  const combined = combineSubmissions([first, second, first]);
  assert.deepEqual(states(combined), ['equal', 'hidden', 'equal', 'hidden']);
  assert.deepEqual(
    combined?.map((f) => f.key),
    ['f1', 'f2', 'f3', 'f4'],
  );
  assert.equal(JSON.stringify([first, second]), original);
  assert.deepEqual(states(combineSubmissions([second, second])), states(second));
});

test('combining never ignores an unreadable request or serializes extra properties', () => {
  const same = submitted(complete)!;
  const extras = same.map((field) => ({ ...field, value: email, name: 'privateField' }));
  assert.deepEqual(combineSubmissions([extras]), same);
  assert.equal(combineSubmissions([]), undefined);
  assert.equal(combineSubmissions([same, undefined]), undefined);
  assert.equal(combineSubmissions([undefined, same]), undefined);
  assert.equal(combineSubmissions([same, same.slice(1)]), undefined);
  assert.equal(combineSubmissions([[same[0], same[0]]]), undefined);
  assert.equal(combineSubmissions([[same[0]], [{ ...same[0], kind: 'title' }]]), undefined);
  assert.equal(combineSubmissions([[same[0]], [{ ...same[0], state: 'different' }]]), undefined);
});
