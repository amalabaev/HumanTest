import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '@babel/parser';
import { inspectSpec, renderVariant, SpecError } from '../../src/spec';
import type { Gesture, SpecIssue } from '../../src/spec';

const gestures: Gesture[] = ['type', 'enter-field', 'enter-button'];
const common = "const {test, expect}=require('@playwright/test');";
const imported = "import {test, expect} from '@playwright/test';";
const actions = [
  '  const field=page.getByLabel("Ville");',
  '  const button=page.getByRole("button", {name:"Valider", exact:true});',
  '  await field.fill("Lyon");',
  '  await button.click();',
].join('\n');
const after = '  await expect(page.getByRole("status")).toHaveText("Enregistré");';
function source(body = actions, assertion = after) {
  return [common, "test('Ajouter une fiche', async ({page}) => {", body, assertion, '});'].join('\n');
}
function rejected(code: SpecIssue) {
  return (e: unknown) => e instanceof SpecError && e.code === code;
}

test('spec: extracts static metadata only and keeps the target locator names', () => {
  const input = source("  await page.goto('/contacts/new');\n" + actions);
  assert.deepEqual(inspectSpec(input), [
    {
      line: 2,
      index: 0,
      title: 'Ajouter une fiche',
      fields: 1,
      inputName: 'Ville',
      buttonName: 'Valider',
      url: '/contacts/new',
      variants: gestures,
    },
  ]);
  assert.equal(JSON.stringify(inspectSpec(input)).includes('Lyon'), false);
});

test('spec: changes only one original statement, preserving hooks, adjacent tests, trivia and CRLF', () => {
  const input = [
    imported,
    'test.beforeEach(async ({page})=> { await page.goto("/contacts"); });',
    'test.describe("Contacts",()=>{',
    '  test("Voir",async({page})=>{await expect(page).toHaveTitle("Contacts")});',
    '  test("Ajouter",async({page})=>{',
    ...actions.split('\n').map((x) => '  ' + x + ' // geste'),
    after,
    '  });',
    '});',
    'test("Suivant",async({page})=>{await expect(page).toHaveTitle("Suite")});',
    '',
  ].join('\r\n');
  const seeds = inspectSpec(input);
  assert.equal(seeds.length, 3);
  assert.equal(seeds[1].url, '/contacts');
  assert.equal(seeds[1].line, 5);
  for (const gesture of gestures) {
    const out = renderVariant(input, 1, gesture);
    const target = gesture === 'type' ? 'await field.fill("Lyon");' : 'await button.click();';
    const start = input.indexOf(target);
    assert.equal(out.slice(0, start), input.slice(0, start));
    assert.ok(out.endsWith(input.slice(start + target.length)));
    assert.equal(out.replaceAll('\r\n', '').includes('\n'), false);
    assert.ok(
      out.includes(
        gesture === 'type'
          ? '.pressSequentially("Lyon")'
          : gesture === 'enter-field'
            ? '.keyboard.press("Enter")'
            : 'Button.press("Enter")',
      ),
    );
    assert.equal(out.includes(target), false);
    assert.doesNotThrow(() => parse(out, { sourceType: 'module', plugins: ['typescript'] }));
  }
});

test('spec: variable names never shadow the test input and a generated copy cannot be mutated twice', () => {
  const input = source('  const __htField = "Lyon";\n' + actions.replace('"Lyon"', '__htField'));
  for (const gesture of gestures) {
    const copy = renderVariant(input, 0, gesture);
    assert.ok(copy.includes('__ht0_'));
    assert.equal(copy, renderVariant(input, 0, gesture));
    assert.deepEqual(inspectSpec(copy)[0].variants, []);
    assert.doesNotThrow(() => parse(copy, { sourceType: 'unambiguous', plugins: ['typescript'] }));
  }
  assert.ok(renderVariant(input, 0, 'type').includes('.pressSequentially(__htField)'));
});

test('spec: TypeScript, fixture alias, nested scopes and getByRole on a parent locator', () => {
  const input = [
    "import { test as it, expect as see, type Page } from 'playwright/test';",
    "const route = '/nouveau' as const;",
    "it.describe('Fiches', () => {",
    "  it.describe('Nouveau',()=>{",
    '    it.beforeEach(async({page: p})=>p.goto(route));',
    "    it('Créer', async ({page: tab}: {page:Page})=>{",
    "      const name: string = 'Octave';",
    "      const area = tab.getByRole('form', {name: 'Contact'});",
    "      await area.getByLabel('Nom').fill(name);",
    "      await area.getByRole('button',{name:/Valider/i}).click();",
    "      await see.soft(tab.getByRole('status')).not.toBeEmpty();",
    '    });',
    '  });',
    '});',
  ].join('\n');
  const result = inspectSpec(input);
  assert.deepEqual(result[0], {
    title: 'Créer',
    line: 6,
    index: 0,
    url: '/nouveau',
    fields: 1,
    variants: gestures,
    inputName: 'Nom',
  });
  const typed = renderVariant(input, 0, 'type');
  assert.ok(typed.includes('it.skip('));
  assert.ok(typed.includes('.pressSequentially(name)'));
  const entered = renderVariant(input, 0, 'enter-field');
  assert.ok(entered.includes('await tab.keyboard.press("Enter")'));
  assert.ok(entered.includes("area.getByRole('button',{name:/Valider/i})"));
  assert.ok(entered.includes("await see.soft(tab.getByRole('status')).not.toBeEmpty();"));
});

test('spec: CJS page.fill and page.click target the last field only', () => {
  const input = source(
    [
      "  await page.goto('http://127.0.0.1:3100/form');",
      "  await page.fill('#name','Arnaud');",
      "  await page.fill('#city','Metz');",
      "  await page.click('#save');",
    ].join('\n'),
  );
  const [spec] = inspectSpec(input);
  assert.equal(spec.fields, 2);
  assert.equal(spec.url, 'http://127.0.0.1:3100/form');
  assert.deepEqual(spec.variants, gestures);
  const typed = renderVariant(input, 0, 'type');
  assert.ok(typed.includes("await page.fill('#name','Arnaud');"));
  assert.ok(typed.includes("page.locator('#city')"));
  assert.ok(typed.includes(".pressSequentially('Metz')"));
  assert.ok(typed.includes("await page.click('#save');"));
  const enter = renderVariant(input, 0, 'enter-field');
  assert.ok(enter.includes("page.locator('#save')"));
  assert.ok(enter.includes("page.locator('#city')"));
});

test('spec: static TS fixture objects and routes are understood without reading runtime variables', () => {
  const input = source(
    [
      "  const route = 'http://localhost:4000' + '/new';",
      '  await page.goto(route);',
      "  const data = {city:'Lyon',cityLabel:'Ville', action:'Créer'} as const;",
      '  const field = page.getByLabel(data.cityLabel);',
      "  await field.waitFor({state:'visible'});",
      '  await field.fill(data.city);',
      "  await page.getByRole('button',{name:data.action}).click();",
      "  await page.waitForURL('**/saved');",
    ].join('\n'),
  );
  const [seed] = inspectSpec(input);
  assert.equal(seed.url, 'http://localhost:4000/new');
  assert.equal(seed.inputName, 'Ville');
  assert.equal(seed.buttonName, 'Créer');
  assert.equal(JSON.stringify(seed).includes('Lyon'), false);
  assert.ok(renderVariant(input, 0, 'type').includes('.pressSequentially(data.city)'));
  const getter = input.replace("city:'Lyon'", "get city(){ return 'Lyon' }");
  assert.throws(() => renderVariant(getter, 0, 'type'), rejected('dynamic-scenario'));
  const dynamic = input.replace('page.goto(route)', 'page.goto(process.env.URL)');
  assert.throws(() => renderVariant(dynamic, 0, 'type'), rejected('unsafe-url'));
});

test('spec: local URLs can interpolate static ports without turning numeric fill arguments into strings', () => {
  const fixture = 'const app = {port: 4123, city: "Lyon"} as const;';
  for (const url of ['`http://localhost:${app.port}/contact`', '"http://localhost:" + app.port + "/contact"']) {
    const input = source('await page.goto(' + url + ');\n' + actions.replace('"Lyon"', 'app.city')).replace(
      common,
      common + '\n' + fixture,
    );
    assert.equal(inspectSpec(input)[0].url, 'http://localhost:4123/contact');
    const bad = input.replace('fill(app.city)', 'fill(app.port)');
    assert.throws(() => renderVariant(bad, 0, 'type'), rejected('dynamic-input'));
  }
});

test('spec: preserves codegen focus clicks only when immediately followed by fill on the same locator', () => {
  const input = source(
    [
      "  await page.getByRole('textbox',{name:'Nom'}).click();",
      "  await page.getByRole('textbox',{name:'Nom'}).fill('Lou');",
      "  await page.click('#city');",
      "  await page.fill('#city','Metz');",
      "  await page.getByRole('button',{name:'Créer'}).click();",
    ].join('\n'),
  );
  const [seed] = inspectSpec(input);
  assert.equal(seed.fields, 2);
  assert.deepEqual(seed.variants, gestures);
  const out = renderVariant(input, 0, 'enter-field');
  assert.ok(out.includes("await page.click('#city');"));
  assert.ok(out.includes("await page.getByRole('textbox',{name:'Nom'}).click();"));
  assert.ok(!out.includes("await page.getByRole('button',{name:'Créer'}).click();"));
  assert.equal(
    inspectSpec(input.replace("page.click('#city')", "page.click('#another')"))[0].variants.length,
    0,
  );
});

test('spec: typing one character does not erase unrelated routing metadata', () => {
  const input = source("  await page.goto('/contacts');\n" + actions.replace('Lyon', 'a'));
  const [seed] = inspectSpec(input);
  assert.equal(seed.url, '/contacts');
  assert.equal(seed.buttonName, 'Valider');
  assert.equal(seed.title, 'Ajouter une fiche');
});

test('spec: refuses unawaited locator checks, including a hidden dynamic wait', () => {
  const missingAwait = source(actions, after.replace('await ', ''));
  assert.equal(inspectSpec(missingAwait)[0].variants.length, 0);
  const badWait = source(actions + '\nawait page.waitForURL(getRoute());');
  assert.equal(inspectSpec(badWait)[0].variants.length, 0);
});

test('spec: retains a source reload and post-submit observations used by persistence checks', () => {
  for (const assertion of [
    'const city = page.getByLabel("Ville"); await expect(city).toHaveValue("Lyon");',
    'const city = await page.getByLabel("Ville").inputValue(); expect(city).toBe("Lyon");',
    'const city = await page.inputValue("#city"); expect(city).toEqual("Lyon");',
    'expect(await page.getByRole("status").innerText()).toContain("Lyon");',
    'expect(page.url()).toContain("/saved");',
    'await expect(page).toHaveURL(/saved/);',
  ]) {
    const check = 'await page.reload();\n' + assertion;
    const input = source(actions, check);
    assert.deepEqual(inspectSpec(input)[0].variants, gestures, assertion);
    const copy = renderVariant(input, 0, 'enter-field');
    assert.ok(copy.includes(check));
    assert.equal(copy.match(/page\.reload\(\)/g)?.length, 1);
  }
});

test('spec: rejects assertions unrelated to the page and stale samples across click or reload', () => {
  for (const irrelevant of [
    source(actions, 'expect(true).toBe(true);'),
    source(actions, 'const fixed="Lyon"; expect(fixed).toEqual("Lyon");'),
    source(actions, after + '\nawait page.reload();'),
    source(actions, 'const old=await field.inputValue(); await page.reload(); expect(old).toBe("Lyon");'),
    source('const old=page.url();\n' + actions, 'expect(old).toContain("/saved");'),
    source(actions, 'await page.reload(); await page.reload();\n' + after),
    source(actions, 'expect(field.inputValue()).toBe("Lyon");'),
  ]) {
    assert.deepEqual(inspectSpec(irrelevant)[0].variants, []);
  }
});

test('spec: declarations, aliases, fixture objects and safe baseURL', () => {
  const shape = source()
    .replace(common, "const {test: it,expect: verify}=require('@playwright/test');")
    .replace('test(', 'it(')
    .replace('expect(', 'verify(');
  assert.deepEqual(inspectSpec(shape)[0].variants, gestures);
  const module = source()
    .replace(common, "import * as pw from '@playwright/test';")
    .replace('test(', 'pw.test(')
    .replace('expect(', 'pw.expect(');
  assert.deepEqual(inspectSpec(module)[0].variants, gestures);
  const workspace = source()
    .replace(common, "const suite=require('playwright/test');")
    .replace('test(', 'suite.test(')
    .replace('expect(', 'suite.expect(');
  assert.ok(renderVariant(workspace, 0, 'enter-field').includes('page.keyboard.press'));
  const invalid = workspace.replace('({page})', '(fixtures)').replaceAll('page.', 'fixtures.page.');
  assert.throws(() => renderVariant(invalid, 0, 'type'), rejected('unsupported-test'));
  const routed = source('await page.goto("/contacts");\n' + actions).replace(
    common,
    common + '\ntest.use({baseURL:"http://localhost:4222/app"});',
  );
  assert.equal(inspectSpec(routed)[0].url, 'http://localhost:4222/contacts');
  const withPrivateBase = routed.replace('4222/app', '4222/Lyon/').replace('"/contacts"', '"new"');
  assert.equal(inspectSpec(withPrivateBase)[0].url, undefined);
});

test('spec: follows simple rebindings and respects shadowed Playwright names in nested suites', () => {
  const raw = source().slice(common.length);
  for (const prefix of [
    "const pw=require('@playwright/test');const {test,expect}=pw;",
    "import * as pw from '@playwright/test';const test=pw.test;const expect=pw.expect;",
    "import {test as it, expect as check} from '@playwright/test';const test=it;const expect=check;",
  ])
    assert.deepEqual(inspectSpec(prefix + raw)[0].variants, gestures);
  for (const local of [
    'function test(){}',
    "const {test}={test:'unrelated'};",
    'const test = () => undefined;',
  ]) {
    const input = [common, "test.describe('Scope',()=>{", local, raw, '});', raw].join('\n');
    const seeds = inspectSpec(input);
    assert.equal(seeds.length, 1);
    assert.deepEqual(seeds[0].variants, gestures);
  }
});

test('spec: no execution or traversal into unknown tests and dynamically generated suites', () => {
  const sentinel = '__humanTestMustNeverExecute';
  const witness = globalThis as Record<string, unknown>;
  assert.equal(witness[sentinel], undefined);
  const strange = source().replace(common, common + '\nglobalThis.' + sentinel + '=42;');
  assert.equal(inspectSpec(strange)[0].reason, 'dynamic-scenario');
  assert.equal(witness[sentinel], undefined);
  for (const wrong of ['vitest', 'node:test', '@jest/globals', './custom-fixtures']) {
    assert.deepEqual(inspectSpec(source().replace('@playwright/test', wrong)), []);
  }
  assert.deepEqual(inspectSpec(source().replace('test(', 'fake.test(')), []);
  assert.deepEqual(
    inspectSpec(common + '\nfor (const id of ids){\n' + source().slice(common.length) + '\n}'),
    [],
  );
});

test('spec: fixture and hook parameters cannot reuse unrelated static values', () => {
  const baseline = source().replace(common, common + "\nconst route='/safe';");
  const hook = baseline + '\ntest.beforeEach(async({page,route})=>page.goto(route));';
  assert.throws(() => renderVariant(hook, 0, 'type'), rejected('unsafe-url'));
  const info = baseline
    .replace('({page})', '({page}, route)')
    .replace('const field=', 'await page.goto(route); const field=');
  assert.throws(() => renderVariant(info, 0, 'type'), rejected('unsafe-url'));
  for (const dynamic of [
    baseline.replace('({page})', '({page,thing=work()})'),
    baseline.replace('({page})', '({page, [read()]:foo})'),
    baseline.replace('({page})', '({page, expect})'),
    baseline.replace('({page})', '({page, test})'),
    baseline.replace('const field=', 'const route=route; const field='),
    common + '\ntest.describe(nameOfSuite(),()=>{' + source().slice(common.length) + '});',
  ])
    assert.deepEqual(inspectSpec(dynamic)[0].variants, []);
});

test('spec: keeps static setup and teardown in place, including hooks declared after the test', () => {
  const setup = [
    'test.use({baseURL:"http://localhost:4555",viewport:{width:940,height:620},locale:"fr-FR"});',
    'test.beforeEach(async({page})=>{await page.goto("/saisie");await page.waitForLoadState()});',
    'test.afterEach(async({page})=>{await page.close()});',
  ].join('\n');
  const input = source() + '\n' + setup;
  const seed = inspectSpec(input)[0];
  assert.equal(seed.url, 'http://localhost:4555/saisie');
  assert.ok(renderVariant(input, 0, 'enter-field').endsWith(setup));
  for (const hooks of [
    'test.beforeEach(async({page})=>{page.goto("/saisie")});',
    'test.use({baseURL:"http://localhost:3000",...options});',
    'test.use({storageState:"state.json"});',
    'test.use({extraHTTPHeaders:headers});',
    'test.use({page:custom});',
    'test.use({baseURL:"http://localhost",baseURL:"http://localhost"});',
  ])
    assert.throws(() => renderVariant(source() + '\n' + hooks, 0, 'type'), rejected('unsupported-hook'));
  assert.throws(
    () => renderVariant(source() + '\n' + 'test.use({baseURL:"https://example.test/"});', 0, 'type'),
    rejected('unsafe-url'),
  );
});

test('spec: refuses module-level work, implicit side effects and suite-wide skip conditions', () => {
  for (const statement of [
    'const value=startSession();',
    'configure();',
    'import "./setup.js";',
    'test.skip(isBusy,"not applicable");',
    'test.describe.configure({mode:"serial"});',
  ]) {
    const input = source().replace(common, imported + '\n' + statement);
    assert.deepEqual(inspectSpec(input)[0].variants, []);
  }
});

test('spec: exact label hints include anchored literals and unambiguous ARIA selectors', () => {
  const byPattern = source(actions.replace('"Ville"', '/^Ville$/i').replace('"Valider"', '/^Valider$/'));
  const [pattern] = inspectSpec(byPattern);
  assert.equal(pattern.inputName, 'Ville');
  assert.equal(pattern.buttonName, 'Valider');
  const loose = byPattern.replace('/^Ville$/i', '/Vill.*/i');
  assert.equal(inspectSpec(loose)[0].inputName, undefined);
  const aria = source(
    [
      '  await page.fill(\'input[aria-label="Ville"]\', "Lyon");',
      '  await page.click(\'role=button[name="Valider"]\');',
    ].join('\n'),
  );
  const [named] = inspectSpec(aria);
  assert.equal(named.inputName, 'Ville');
  assert.equal(named.buttonName, 'Valider');
});

test('spec: declines skipped or focused tests without losing the next eligible index', () => {
  const raw = source().slice(common.length + 1);
  const input =
    common +
    '\n' +
    ['skip', 'only', 'fixme', 'fail'].map((k) => raw.replace('test(', 'test.' + k + '(')).join('\n') +
    '\n' +
    raw;
  const seeds = inspectSpec(input);
  assert.equal(seeds.length, 5);
  assert.ok(seeds.slice(0, 4).every((s) => s.reason === 'unsupported-test' && !s.variants.length));
  assert.deepEqual(seeds[4].variants, gestures);
  assert.equal(seeds[4].index, 4);
});

test('spec: rejects ambiguous operations and side effects without evaluating fields', () => {
  const pairs: [string, SpecIssue][] = [
    [source(actions.replace('field.fill("Lyon")', 'field.fill(makeText())')), 'dynamic-input'],
    [source(actions.replace('field.fill("Lyon")', 'field.fill("")')), 'dynamic-input'],
    [source(actions.replace('button.click()', 'button.click({force:true})')), 'ambiguous-gesture'],
    [source(actions.replace('button.click()', 'button.click({clickCount:2})')), 'ambiguous-gesture'],
    [source(actions.replace('field.fill("Lyon")', 'field.fill("Metz", {force:true})')), 'ambiguous-gesture'],
    [source(actions.replace('button.click()', 'button.click(); await button.click()')), 'multiple-actions'],
    [
      source(actions.replace('field.fill("Lyon")', 'field.fill("Lyon"); await page.evaluate(()=>ping())')),
      'dynamic-scenario',
    ],
    [
      source(actions.replace('page.getByLabel("Ville")', 'sideEffect().getByLabel("Ville")')),
      'dynamic-scenario',
    ],
    [
      source(actions.replace('page.getByLabel("Ville")', 'page.getByLabel(await sideEffect())')),
      'unsupported-locator',
    ],
    [source(actions.replace('page.getByLabel("Ville")', 'page.locator("#city").first()')), 'dynamic-scenario'],
    [source(actions.replace('await field.fill', 'if (cond) await field.fill')), 'dynamic-scenario'],
    [source(actions.replace('await button.click();', '')), 'missing-click'],
    [source(actions.replace('await field.fill("Lyon");', '')), 'missing-fill'],
    [source(actions, ''), 'missing-assertion'],
    [source(actions, after + '\nawait page.request.post("/delete");'), 'multiple-actions'],
    [source(actions, after.replace('"Enregistré"', 'writeData()')), 'dynamic-scenario'],
    [source().replace(common, common + '\ntest.beforeEach(async({page})=>init(page));'), 'unsupported-hook'],
    [source().replace(common, common + '\ntest.afterEach(async({page})=>erase(page));'), 'unsupported-hook'],
  ];
  for (const [input, code] of pairs) {
    assert.deepEqual(inspectSpec(input)[0].variants, [], input);
    assert.throws(() => renderVariant(input, 0, 'type'), rejected(code), input);
  }
});

test('spec: metadata never includes field values even when copied into titles or labels', () => {
  const input = source()
    .replaceAll('Lyon', 'DossierPrivé')
    .replaceAll('Ville', 'DossierPrivé')
    .replaceAll('Ajouter une fiche', 'Ajouter DossierPrivé');
  const seed = inspectSpec(input)[0];
  assert.equal(seed.title, 'Test 1');
  assert.ok(!('inputName' in seed));
  assert.equal(JSON.stringify(seed).includes('DossierPrivé'), false);
  const unsafe = source()
    .replaceAll('Ajouter une fiche', 'Confirmer example@company.test')
    .replace('Ville', 'Adresse avec 00000000')
    .replace('Valider', 'Nom: SECRET-42');
  assert.equal(JSON.stringify(inspectSpec(unsafe)).includes('company.test'), false);
  const uuid = 'abcdefab-abcd-efab-abcd-abcdefabcdef';
  const labeled = source()
    .replace('Ville', 'Ville *')
    .replace('Ajouter une fiche', 'Ajouter une fiche: ' + uuid);
  const sanitized = inspectSpec(labeled)[0];
  assert.equal(sanitized.title, 'Test 1');
  assert.equal(sanitized.inputName, 'Ville *');
});

test('spec: secret-like selectors and dangerous actions are never offered', () => {
  for (const replacement of [
    ['Ville', 'Password'],
    ['Ville', 'Mot de passe'],
    ['Ville', 'Credit card'],
    ['Ville', 'Carte bancaire'],
    ['Ville', 'one-time-code'],
    ['Ville', 'Code de vérification'],
    ['Valider', 'Payer'],
    ['Valider', 'Supprimer'],
    ['Valider', 'Acheter'],
    ['Valider', 'Pay'],
    ['Valider', 'Send'],
    ['Valider', 'Réinitialiser'],
    ['Valider', 'Subscribe'],
    ['Ajouter une fiche', 'Login and submit'],
  ]) {
    const candidate = source().replace(replacement[0], replacement[1]);
    assert.throws(() => renderVariant(candidate, 0, 'type'), rejected('sensitive-action'), candidate);
  }
});

test('spec: URLs must be clean local routes and never expose credentials, fragments or query strings', () => {
  for (const raw of [
    'https://app.invalid/doc',
    '//app.invalid/doc',
    'https://localhost.example:80/create',
    'https://secret@localhost/create',
    'http://user:secret@127.0.0.1:423/',
    '/contacts?token=SECRET',
    '/account/logout',
    'javascript:click()',
    'file:///tmp/none',
    '/contacts#private',
    '/form/1234567890',
    '/form/42',
    '/form/abcdefab-abcd-efab-abcd-abcdefabcdef',
    '/users/../create',
    '/contact/a%40example.test',
    './/foreign.invalid',
    '/a//foreign.invalid',
  ]) {
    const c = source('await page.goto(' + JSON.stringify(raw) + ');\n' + actions);
    assert.equal(inspectSpec(c)[0].url, undefined);
    assert.throws(() => renderVariant(c, 0, 'enter-button'), rejected('unsafe-url'), raw);
  }
  for (const raw of ['./contacts', '/nouveau', 'http://localhost:4000/new', 'http://[::1]:8160/form']) {
    const c = source('await page.goto(' + JSON.stringify(raw) + ');\n' + actions);
    assert.equal(inspectSpec(c)[0].url, raw);
  }
});

test('spec: suggestions and multiline fields do not activate implicit submit', () => {
  const area = source(actions.replace('page.getByLabel("Ville")', 'page.locator("textarea")'));
  assert.deepEqual(inspectSpec(area)[0].variants, ['type', 'enter-button']);
  const combo = source(
    actions.replace('page.getByLabel("Ville")', 'page.getByRole("combobox",{name:"Ville"})'),
  );
  assert.deepEqual(inspectSpec(combo)[0].variants, ['enter-button']);
  assert.throws(() => renderVariant(combo, 0, 'enter-field'), rejected('unsupported-gesture'));
});

test('spec: invalid index, large input, syntax errors and unsupported gestures disclose no parser details', () => {
  assert.throws(() => renderVariant(source(), -1, 'type'), rejected('test-not-found'));
  assert.throws(() => renderVariant(source(), 1, 'type'), rejected('test-not-found'));
  assert.throws(() => renderVariant(source(), 0, 'other' as Gesture), rejected('unsupported-gesture'));
  assert.throws(() => inspectSpec('x'.repeat(520 * 1024)), rejected('source-too-large'));
  assert.throws(() => inspectSpec('é'.repeat(300 * 1024)), rejected('source-too-large'));
  const tooMany = common + "\ntest('One',async ({page})=>{});".repeat(257);
  assert.throws(() => inspectSpec(tooMany), rejected('too-many-tests'));
  const tooDeep = common + "\ntest.describe('Sub',()=>{".repeat(17) + '});'.repeat(17);
  assert.throws(() => inspectSpec(tooDeep), rejected('source-too-large'));
  assert.throws(
    () => inspectSpec('const leaked_value = "private email'),
    (e: unknown) => {
      return rejected('invalid-syntax')(e) && e instanceof Error && !e.message.includes('private');
    },
  );
});
