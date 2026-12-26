import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import { analyzeTest, asCallback, fixtures, gotoUrl, isData } from './analyze';
import { render } from './render';
import { constant, literal, member, nameOf, safeUrl, sensitive, SpecError, staticRef, unwrap } from './shared';
import type { Candidate, Constant, Gesture, Seed, SpecIssue } from './shared';

export { SpecError };
export type { Gesture, Seed, SpecIssue };

const maxSourceSize = 512 * 1024;
const maxTests = 256;
const playwright = new Set(['@playwright/test', 'playwright/test']);
const suiteKind = /^describe(?:\.(?:only|skip|fixme|parallel|serial))*$/;
const testKinds = new Set(['', 'only', 'skip', 'fixme', 'fail']);
const passiveOptions = new Set([
  'viewport',
  'locale',
  'colorScheme',
  'deviceScaleFactor',
  'timezoneId',
  'isMobile',
  'hasTouch',
  'browserName',
  'reducedMotion',
  'contrast',
  'testIdAttribute',
  'actionTimeout',
  'navigationTimeout',
  'headless',
  'strictSelectors',
  'javaScriptEnabled',
]);

interface Bindings {
  tests: Set<string>;
  expects: Set<string>;
  constants: Map<string, Constant>;
  setupUrl?: string;
  baseUrl?: string;
  issue?: SpecIssue;
}

function addModule(scope: Bindings, name: string) {
  scope.tests.add(name + '.test');
  scope.expects.add(name + '.expect');
}

function shadow(scope: Bindings, name: string) {
  for (const entry of [name, name + '.test', name + '.expect']) {
    scope.expects.delete(entry);
    scope.tests.delete(entry);
  }
  scope.constants.delete(name);
}

function addExport(scope: Bindings, name: string | undefined, local: string | undefined) {
  if (!local) return;
  if (name === 'test' || name === 'default') {
    scope.tests.add(local);
    scope.expects.add(local + '.expect');
  } else if (name === 'expect') scope.expects.add(local);
}

function requirePlaywright(n: t.Node | null | undefined): boolean {
  return (
    n?.type === 'CallExpression' &&
    staticRef(n.callee) === 'require' &&
    n.arguments.length === 1 &&
    playwright.has(literal(n.arguments[0]) ?? '')
  );
}

function bind(scope: Bindings, statement: t.Statement): void {
  if (statement.type === 'FunctionDeclaration' && statement.id) shadow(scope, statement.id.name);
  if (
    statement.type === 'ImportDeclaration' &&
    statement.importKind !== 'type' &&
    playwright.has(statement.source.value)
  ) {
    for (const s of statement.specifiers) {
      if (s.type === 'ImportNamespaceSpecifier') addModule(scope, s.local.name);
      if (s.type === 'ImportDefaultSpecifier') addExport(scope, 'default', s.local.name);
      if (s.type === 'ImportSpecifier' && s.importKind !== 'type')
        addExport(scope, nameOf(s.imported), s.local.name);
    }
  }
  if (statement.type !== 'VariableDeclaration') return;
  for (const d of statement.declarations) {
    const init = unwrap(d.init);
    const ref = staticRef(init);
    const fromModule = requirePlaywright(init) || (!!ref && scope.tests.has(ref + '.test'));
    if (d.id.type === 'Identifier') {
      const local = d.id.name;
      shadow(scope, local);
      if (statement.kind !== 'const') continue;
      const text = constant(init, scope.constants);
      if (text != null) scope.constants.set(local, text);
      if (fromModule) addModule(scope, local);
      if (requirePlaywright(init) || (ref && scope.tests.has(ref))) addExport(scope, 'test', local);
      else if (ref && scope.expects.has(ref)) addExport(scope, 'expect', local);
      else if (member(init) && requirePlaywright(init.object)) addExport(scope, init.property.name, local);
    } else if (d.id.type === 'ObjectPattern') {
      for (const field of d.id.properties) {
        if (field.type !== 'ObjectProperty' || field.computed || field.value.type !== 'Identifier') {
          scope.issue = 'dynamic-scenario';
          continue;
        }
        shadow(scope, field.value.name);
        if (statement.kind === 'const' && fromModule) addExport(scope, nameOf(field.key), field.value.name);
      }
    } else scope.issue = 'dynamic-scenario';
  }
}

function declaration(statement: t.Statement, scope: Bindings) {
  const expr = statement.type === 'ExpressionStatement' ? statement.expression : undefined;
  if (expr?.type !== 'CallExpression') return;
  const callee = staticRef(expr.callee, 5);
  if (!callee) return;
  const head = callee.split('.')[0];
  const key =
    scope.tests.has(head + '.test') && (callee === head + '.test' || callee.startsWith(head + '.test.'))
      ? head + '.test'
      : head;
  if (!scope.tests.has(key)) return;
  return { expr, key, kind: callee.slice(key.length).replace(/^\./, '') };
}

function readUse(call: t.CallExpression, scope: Bindings): void {
  const options = unwrap(call.arguments[0]);
  if (call.arguments.length !== 1 || options?.type !== 'ObjectExpression')
    throw new SpecError('unsupported-hook');
  const seen = new Set<string>();
  for (const item of options.properties) {
    if (item.type !== 'ObjectProperty' || item.computed) throw new SpecError('unsupported-hook');
    const key = nameOf(item.key);
    if (!key || seen.has(key)) throw new SpecError('unsupported-hook');
    seen.add(key);
    if (key === 'baseURL') {
      const raw = literal(item.value, scope.constants);
      if (!raw || !safeUrl(raw) || !/^https?:\/\//i.test(raw)) throw new SpecError('unsafe-url');
      scope.baseUrl = raw;
    } else if (!passiveOptions.has(key) || !isData(item.value, scope.constants)) {
      // A project may override page or inject authenticated storage here.
      throw new SpecError('unsupported-hook');
    }
  }
}

function readHook(call: t.CallExpression, scope: Bindings, kind: string) {
  const fn = asCallback(call.arguments.at(-1));
  if (
    !fn ||
    call.arguments.length > 2 ||
    (call.arguments.length === 2 && !literal(call.arguments[0], scope.constants))
  )
    throw new SpecError('unsupported-hook');
  if (fn.body.type === 'BlockStatement' && !fn.body.body.length && !fn.params.length) return;
  if (!fn.async || !['beforeEach', 'afterEach'].includes(kind)) throw new SpecError('unsupported-hook');
  const bindings = fixtures(fn);
  if (!bindings) throw new SpecError('unsupported-hook');
  const { page, names } = bindings;
  const constants = new Map(scope.constants);
  for (const name of names) constants.delete(name);
  const body = fn.body.type === 'BlockStatement' ? fn.body.body : [fn.body];
  for (const node of body) {
    if (node.type === 'EmptyStatement') continue;
    const expr = node.type === 'ExpressionStatement' ? node.expression : node;
    if (node.type === 'ExpressionStatement' && expr.type !== 'AwaitExpression')
      throw new SpecError('unsupported-hook');
    const action = expr.type === 'AwaitExpression' ? expr.argument : expr;
    if (action.type !== 'CallExpression') throw new SpecError('unsupported-hook');
    const method = staticRef(action.callee);
    if (kind === 'afterEach') {
      if (method === page + '.close' && !action.arguments.length) continue;
      throw new SpecError('unsupported-hook');
    }
    if (method === page + '.waitForLoadState' && action.arguments.every((a) => isData(a, constants))) continue;
    const url = gotoUrl(action, page, constants);
    if (!url) throw new SpecError('unsupported-hook');
    scope.setupUrl = url;
  }
}

function passiveDeclaration(statement: t.Statement, scope: Bindings): boolean {
  switch (statement.type) {
    case 'EmptyStatement':
    case 'FunctionDeclaration':
    case 'TSTypeAliasDeclaration':
    case 'TSInterfaceDeclaration':
    case 'TSDeclareFunction':
      return true;
    case 'ImportDeclaration':
      return statement.specifiers.length > 0;
    case 'VariableDeclaration':
      return statement.declarations.every((d) => {
        const value = unwrap(d.init);
        if (!value || asCallback(value) || requirePlaywright(value) || isData(value, scope.constants))
          return true;
        if (member(value) && requirePlaywright(value.object)) return true;
        const ref = staticRef(value);
        return !!ref && (scope.tests.has(ref) || scope.tests.has(ref + '.test') || scope.expects.has(ref));
      });
    default:
      return false;
  }
}

function scanScope(source: string, body: t.Statement[], parent: Bindings, found: Candidate[], depth = 0): void {
  if (depth > 16) throw new SpecError('source-too-large');
  const scope: Bindings = {
    ...parent,
    constants: new Map(parent.constants),
    tests: new Set(parent.tests),
    expects: new Set(parent.expects),
  };
  for (const statement of body) bind(scope, statement);
  const calls = body
    .map((s) => {
      const registered = declaration(s, scope);
      if (!registered && !passiveDeclaration(s, scope)) scope.issue = 'dynamic-scenario';
      return registered;
    })
    .filter((c) => c !== undefined);

  // Hooks apply to all tests in a suite, even if declared after the test.
  for (const { expr, kind } of calls) {
    try {
      if (['beforeEach', 'afterEach', 'beforeAll', 'afterAll'].includes(kind)) readHook(expr, scope, kind);
      else if (kind === 'use') readUse(expr, scope);
      else if (kind === 'slow' || kind === 'setTimeout') {
        if (!expr.arguments.every((a) => isData(a, scope.constants))) scope.issue = 'dynamic-scenario';
      } else if (testKinds.has(kind)) {
        if (kind && !asCallback(expr.arguments.at(-1))) scope.issue = 'unsupported-test';
      } else if (!suiteKind.test(kind)) scope.issue = 'unsupported-test';
    } catch (error) {
      if (!(error instanceof SpecError)) throw error;
      scope.issue = error.code;
    }
  }
  for (const { expr, key, kind } of calls) {
    if (suiteKind.test(kind)) {
      const suite = asCallback(expr.arguments.at(-1));
      if (suite?.body.type === 'BlockStatement') {
        const title = literal(expr.arguments[0], scope.constants);
        const nested = { ...scope };
        if (
          (kind !== 'describe' && kind !== 'describe.parallel') ||
          suite.params.length ||
          suite.async ||
          (expr.arguments.length > 1 && !title) ||
          expr.arguments.length > 3 ||
          (expr.arguments.length === 3 && !isData(expr.arguments[1], scope.constants))
        )
          nested.issue = 'unsupported-test';
        if (title && sensitive(title)) nested.issue = 'sensitive-action';
        scanScope(source, suite.body.body, nested, found, depth + 1);
      }
    } else if (kind === '' || (testKinds.has(kind) && asCallback(expr.arguments.at(-1)))) {
      if (found.length >= maxTests) throw new SpecError('too-many-tests');
      const temp = { ...scope, source };
      if (kind !== '') temp.issue = 'unsupported-test';
      found.push(analyzeTest(temp, expr, found.length, key));
    }
  }
}

function analyze(source: string): Candidate[] {
  if (typeof source !== 'string' || source.length > maxSourceSize || Buffer.byteLength(source) > maxSourceSize)
    throw new SpecError('source-too-large');
  try {
    const file = parse(source, { sourceType: 'unambiguous', plugins: ['typescript'], attachComment: false });
    const found: Candidate[] = [];
    scanScope(source, file.program.body, { tests: new Set(), expects: new Set(), constants: new Map() }, found);
    return found;
  } catch (error) {
    if (error instanceof SpecError) throw error;
    throw new SpecError('invalid-syntax');
  }
}

/** Inspect a string, never import, execute or resolve the project. */
export function inspectSpec(source: string): Seed[] {
  return analyze(source).map(({ seed }) => seed);
}

/** Return a review copy. No config files, code execution or filesystem writes. */
export function renderVariant(source: string, index: number, gesture: Gesture): string {
  if (!Number.isSafeInteger(index) || index < 0) throw new SpecError('test-not-found');
  const target = analyze(source)[index];
  if (!target) throw new SpecError('test-not-found');
  if (!target.replacement) throw new SpecError(target.seed.reason || 'unsupported-test');
  if (!target.seed.variants.includes(gesture)) throw new SpecError('unsupported-gesture');
  return render(source, target.replacement, gesture);
}
