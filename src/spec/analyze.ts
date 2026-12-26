import type * as t from '@babel/types';
import {
  SpecError,
  constant,
  literal,
  member,
  nameOf,
  original,
  primitive,
  property,
  safeLabel,
  safeUrl,
  sensitive,
  staticRef,
  unwrap,
} from './shared';
import type { Candidate, Constant, Constants, Gesture, Seed, SpecIssue } from './shared';

type Callback = t.FunctionExpression | t.ArrowFunctionExpression;
type Target = {
  expression: string;
  name?: string;
  role?: string;
  multi?: boolean;
  suggestions?: boolean;
};

export interface TestScope {
  source: string;
  expects: Set<string>;
  constants: Constants;
  setupUrl?: string;
  baseUrl?: string;
  issue?: SpecIssue;
}

const locatorMethods = new Set([
  'locator',
  'getByRole',
  'getByLabel',
  'getByPlaceholder',
  'getByText',
  'getByTestId',
  'getByAltText',
  'getByTitle',
]);
const reads = new Set([
  'count',
  'inputValue',
  'innerText',
  'textContent',
  'innerHTML',
  'isVisible',
  'isEnabled',
  'isChecked',
  'getAttribute',
  'allTextContents',
  'allInnerTexts',
  'url',
  'title',
]);
const directExpectReads = new Set([
  'stringMatching',
  'stringContaining',
  'anything',
  'any',
  'objectContaining',
  'arrayContaining',
]);

function fail(code: SpecIssue): never {
  throw new SpecError(code);
}

export function asCallback(n: t.Node | undefined): Callback | undefined {
  if (n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression') return n;
  return undefined;
}

export function fixtures(fn: Callback): { page: string; names: string[] } | undefined {
  const [first, info] = fn.params;
  // Playwright rejects a non-destructured first fixture argument.
  if (fn.params.length > 2 || first?.type !== 'ObjectPattern' || (info && info.type !== 'Identifier')) return;
  const names: string[] = [];
  let page: string | undefined;
  for (const entry of first.properties) {
    if (entry.type !== 'ObjectProperty' || entry.computed || entry.value.type !== 'Identifier') return;
    names.push(entry.value.name);
    if (nameOf(entry.key) === 'page') {
      if (page) return;
      page = entry.value.name;
    }
  }
  if (info) names.push(info.name);
  if (page) return { page, names };
}

export function isData(raw: t.Node, constants: Constants, depth = 0): boolean {
  if (depth > 12) return false;
  const n = unwrap(raw);
  if (!n) return false;
  if (
    primitive(n, constants) != null ||
    n.type === 'BooleanLiteral' ||
    n.type === 'RegExpLiteral' ||
    n.type === 'NullLiteral'
  )
    return true;
  if (n.type === 'ArrayExpression') return n.elements.every((x) => !!x && isData(x, constants, depth + 1));
  return (
    n.type === 'ObjectExpression' &&
    n.properties.every(
      (p) => p.type === 'ObjectProperty' && !p.computed && isData(p.value, constants, depth + 1),
    )
  );
}

function locatorLabel(
  method: string,
  value: t.Node | undefined,
  options: t.Node | undefined,
  constants: Constants,
): Omit<Target, 'expression'> {
  const selector = literal(value, constants);
  const nameArg = options?.type === 'ObjectExpression' ? property(options, 'name') : undefined;
  const label = literal(nameArg, constants);
  const pattern = value?.type === 'RegExpLiteral' ? value.pattern : undefined;
  const labelPattern = nameArg?.type === 'RegExpLiteral' ? nameArg.pattern : undefined;
  // Only a fully anchored literal can be carried over as an exact locator hint.
  const exact = (pattern: string | undefined): string | undefined =>
    pattern?.match(/^\^([\p{L}\p{M}\p{N} _'’-]+)\$$/u)?.[1];
  if ((method === 'locator' || method === 'getByRole') && !selector) fail('unsupported-locator');
  if (!selector && !pattern) fail('unsupported-locator');
  if ([selector, label, pattern, labelPattern].some((text) => text && sensitive(text)))
    fail('sensitive-action');
  const css = method === 'locator' ? (selector ?? '') : '';
  const aria = css.match(/^(?:input|textarea|button)?\[aria-label=(?:"([^"]+)"|'([^']+)')\]$/i);
  const byRole = css.match(/^role=([a-z]+)\[name=(?:"([^"]+)"|'([^']+)')\]$/);
  const role = method === 'getByRole' ? selector : byRole?.[1];
  if (/>>\s*(nth|visible)=|:nth-match\(|(^|\s)(iframe|frame)\b/i.test(css)) fail('unsupported-locator');
  return {
    name:
      method === 'getByRole'
        ? (label ?? exact(labelPattern))
        : ['getByLabel', 'getByText', 'getByPlaceholder', 'getByTitle'].includes(method)
          ? (selector ?? exact(pattern))
          : (aria?.[1] ?? aria?.[2] ?? byRole?.[2] ?? byRole?.[3]),
    role,
    multi: /(?:^|[ >+~])textarea\b|\[contenteditable/i.test(css),
    suggestions: role === 'combobox' || /\[(?:aria-autocomplete|list|role\s*=\s*["']?combobox)/i.test(css),
  };
}

interface Environment {
  source: string;
  page: string;
  constants: Map<string, Constant>;
  targets: Map<string, Target>;
  observations: Set<string>;
  expects: Set<string>;
}

/** Only replay a side-effect-free chain of Playwright locator builders. */
function locate(raw: t.Node, env: Environment, depth = 0): Target | undefined {
  if (depth > 10) fail('unsupported-locator');
  const n = unwrap(raw);
  if (n?.type === 'Identifier') {
    const known = env.targets.get(n.name);
    return known && { ...known, expression: n.name };
  }
  if (n?.type !== 'CallExpression' || !member(n.callee) || !locatorMethods.has(n.callee.property.name)) return;
  if (staticRef(n.callee.object) !== env.page && !locate(n.callee.object, env, depth + 1)) return;
  const args = n.arguments;
  if (!args.length || args.length > 2 || !args.every((a) => isData(a, env.constants)))
    fail('unsupported-locator');
  const label = locatorLabel(n.callee.property.name, unwrap(args[0]), unwrap(args[1]), env.constants);
  return { expression: original(env.source, n), ...label };
}

function resolveTarget(call: t.CallExpression, env: Environment, arity: number): Target {
  if (!member(call.callee)) fail('unsupported-locator');
  if (staticRef(call.callee.object) === env.page) {
    if (call.arguments.length !== arity + 1) fail('ambiguous-gesture');
    const arg = call.arguments[0];
    const label = locatorLabel('locator', unwrap(arg), undefined, env.constants);
    return { expression: env.page + '.locator(' + original(env.source, arg) + ')', ...label };
  }
  if (call.arguments.length !== arity) fail('ambiguous-gesture');
  return locate(call.callee.object, env) ?? fail('unsupported-locator');
}

/** Track values read from the page, never their contents. */
function observation(raw: t.Node, env: Environment): boolean {
  const n = unwrap(raw);
  if (n?.type === 'Identifier') return env.observations.has(n.name);
  const awaited = n?.type === 'AwaitExpression';
  const call = awaited ? unwrap(n.argument) : n;
  if (call?.type !== 'CallExpression' || !member(call.callee)) return false;
  const method = call.callee.property.name;
  const owner = call.callee.object;
  const isPage = staticRef(owner) === env.page;
  if (method === 'url') return isPage && !call.arguments.length;
  if (!awaited || !reads.has(method)) return false;
  if (method === 'title') return isPage && !call.arguments.length;
  if (isPage && ['count', 'allTextContents', 'allInnerTexts'].includes(method)) return false;
  return (isPage || !!locate(owner, env)) && call.arguments.every((arg) => isData(arg, env.constants));
}

/** Recognize the original assertion syntax without rewriting or running its arguments. */
function isAssertion(node: t.Node, env: Environment): boolean {
  const expression = unwrap(node.type === 'AwaitExpression' ? node.argument : node);
  if (
    expression?.type !== 'CallExpression' ||
    !member(expression.callee) ||
    !/^to[A-Z]/.test(expression.callee.property.name)
  )
    return false;
  let check: t.Node = expression.callee.object;
  while (member(check) && ['not', 'resolves', 'rejects'].includes(check.property.name)) check = check.object;
  if (check.type !== 'CallExpression') return false;
  const ref = staticRef(check.callee);
  if (!ref || !env.expects.has(ref.replace(/\.soft$/, ''))) return false;
  const subject = check.arguments[0];
  if (!subject) return false;
  const live = locate(subject, env) || staticRef(subject) === env.page;
  if (live ? node.type !== 'AwaitExpression' : !observation(subject, env)) return false;

  const argument = (raw: t.Node, depth: number): boolean => {
    if (depth > 12) return false;
    const n = unwrap(raw);
    if (!n) return false;
    if (isData(n, env.constants) || staticRef(n) === env.page || n.type === 'Identifier' || locate(n, env))
      return true;
    if (n.type === 'AwaitExpression') return argument(n.argument, depth + 1);
    if (n.type !== 'CallExpression' || !member(n.callee)) return false;
    const method = n.callee.property.name;
    const receiver = n.callee.object;
    const name = staticRef(receiver);
    if (name && env.expects.has(name) && directExpectReads.has(method))
      return n.arguments.every((a) => argument(a, depth + 1));
    return (
      reads.has(method) &&
      (name === env.page || !!locate(receiver, env)) &&
      n.arguments.every((a) => isData(a, env.constants))
    );
  };
  return (
    check.arguments.slice(1).every((a) => argument(a, 0)) && expression.arguments.every((a) => argument(a, 0))
  );
}

export function gotoUrl(call: t.Node, page: string, constants: Constants): string | undefined {
  if (call.type !== 'CallExpression' || staticRef(call.callee) !== page + '.goto') return;
  if (call.arguments.length > 2 || (call.arguments[1] && !isData(call.arguments[1], constants)))
    fail('dynamic-scenario');
  const raw = literal(call.arguments[0], constants);
  if (!raw || !safeUrl(raw)) fail('unsafe-url');
  return raw;
}

interface Filled {
  field: Target;
  value: string;
  fill: t.ExpressionStatement;
}

/**
 * Playwright codegen often records a click immediately before filling the
 * very same control. Keep that click intact. Never infer this from proximity
 * alone. A different selector could be an independent submission.
 */
function focusesNextField(target: Target, next: t.Statement | undefined, env: Environment): boolean {
  if (next?.type !== 'ExpressionStatement' || next.expression.type !== 'AwaitExpression') return false;
  const action = unwrap(next.expression.argument);
  return (
    action?.type === 'CallExpression' &&
    member(action.callee) &&
    action.callee.property.name === 'fill' &&
    resolveTarget(action, env, 1).expression === target.expression
  );
}

function defineLocal(s: t.VariableDeclaration, env: Environment, test: string): void {
  if (s.kind !== 'const') fail('dynamic-scenario');
  for (const declarator of s.declarations) {
    if (declarator.id.type !== 'Identifier' || !declarator.init) fail('dynamic-scenario');
    const id = declarator.id.name;
    if (id === test.split('.')[0] || env.expects.has(id) || env.expects.has(id + '.expect') || id === env.page)
      fail('dynamic-scenario');
    env.constants.delete(id);
    const fixed = constant(declarator.init, env.constants);
    if (fixed != null) {
      env.constants.set(id, fixed);
      continue;
    }
    const target = locate(declarator.init, env);
    if (target) env.targets.set(id, target);
    else if (observation(declarator.init, env)) env.observations.add(id);
    else if (!isData(declarator.init, env.constants)) fail('dynamic-scenario');
  }
}

export function analyzeTest(scope: TestScope, call: t.CallExpression, index: number, test: string): Candidate {
  const seed: Seed = {
    index,
    line: call.loc?.start.line ?? 1,
    title: 'Test ' + (index + 1),
    fields: 0,
    variants: [],
  };
  const title = literal(call.arguments[0], scope.constants);
  const fn = asCallback(call.arguments.at(-1));
  const values: string[] = [];
  try {
    if (scope.issue) fail(scope.issue);
    if (
      !title ||
      !fn?.async ||
      fn.body.type !== 'BlockStatement' ||
      (call.arguments.length !== 2 &&
        (call.arguments.length !== 3 || !isData(call.arguments[1], scope.constants)))
    )
      fail('unsupported-test');
    if (sensitive(title)) fail('sensitive-action');
    const bindings = fixtures(fn);
    if (!bindings) fail('unsupported-test');
    const { page, names } = bindings;
    const env: Environment = {
      source: scope.source,
      page,
      constants: new Map(scope.constants),
      targets: new Map(),
      observations: new Set(),
      expects: scope.expects,
    };
    for (const name of names) {
      if (name === test.split('.')[0] || env.expects.has(name) || env.expects.has(name + '.expect'))
        fail('unsupported-test');
      env.constants.delete(name);
    }
    let url = scope.setupUrl;
    let navigated = false;
    let reloaded = false;
    let last: Filled | undefined;
    let submitted: { button: Target; click: t.ExpressionStatement } | undefined;
    let asserted = false;
    for (const [position, statement] of fn.body.body.entries()) {
      if (statement.type === 'EmptyStatement') continue;
      if (statement.type === 'VariableDeclaration') {
        defineLocal(statement, env, test);
        continue;
      }
      if (statement.type !== 'ExpressionStatement') fail('dynamic-scenario');
      if (isAssertion(statement.expression, env)) {
        if (submitted) asserted = true;
        continue;
      }
      const action =
        statement.expression.type === 'AwaitExpression' ? unwrap(statement.expression.argument) : undefined;
      if (action?.type !== 'CallExpression' || !member(action.callee)) fail('dynamic-scenario');
      const method = action.callee.property.name;
      if (
        ['waitForURL', 'waitForSelector', 'waitForLoadState', 'waitFor'].includes(method) &&
        action.arguments.every((a) => isData(a, env.constants)) &&
        (method === 'waitFor'
          ? locate(action.callee.object, env)
          : staticRef(action.callee.object) === env.page)
      )
        continue;
      // Preserve at most one existing reload. Require an assertion on the new
      // document. A previously sampled value proves nothing about persistence.
      if (
        submitted &&
        !reloaded &&
        method === 'reload' &&
        staticRef(action.callee.object) === env.page &&
        !action.arguments.length
      ) {
        reloaded = true;
        asserted = false;
        env.observations.clear();
        continue;
      }
      if (submitted) fail(/^to[A-Z]/.test(method) ? 'dynamic-scenario' : 'multiple-actions');
      if (method === 'goto') {
        if (navigated || last) fail('dynamic-scenario');
        url = gotoUrl(action, page, env.constants) ?? fail('dynamic-scenario');
        navigated = true;
      } else if (method === 'focus') {
        const focused = locate(action.callee.object, env);
        if (
          action.arguments.length ||
          !focused ||
          (last && !focusesNextField(focused, fn.body.body[position + 1], env))
        )
          fail('dynamic-scenario');
      } else if (method === 'fill') {
        const field = resolveTarget(action, env, 1);
        if (field.role && !['textbox', 'searchbox', 'combobox', 'spinbutton'].includes(field.role))
          fail('unsupported-locator');
        const arg = action.arguments.at(-1)!;
        const text = literal(arg, env.constants);
        if (!text || text.length > 512 || /[\u0000-\u001f]/.test(text)) fail('dynamic-input');
        values.push(text);
        seed.fields++;
        last = { field, value: original(env.source, arg), fill: statement };
      } else if (method === 'click') {
        const button = resolveTarget(action, env, 0);
        if (focusesNextField(button, fn.body.body[position + 1], env)) continue;
        if (!last) fail('missing-fill');
        if ((button.role && button.role !== 'button') || button.expression === last.field.expression)
          fail('ambiguous-gesture');
        submitted = { button, click: statement };
        env.observations.clear();
      } else fail('dynamic-scenario');
    }
    if (!last) fail('missing-fill');
    if (!submitted) fail('missing-click');
    if (!asserted) fail('missing-assertion');

    const inputName = safeLabel(last.field.name, values);
    const buttonName = safeLabel(submitted.button.name, values);
    if (inputName) seed.inputName = inputName;
    if (buttonName) seed.buttonName = buttonName;
    if (url) {
      const resolved = scope.baseUrl ? new URL(url, scope.baseUrl).href : url;
      if (safeUrl(resolved, values)) seed.url = resolved;
    }
    seed.title = safeLabel(title, values) ?? seed.title;
    const variants: Gesture[] = [];
    if (!last.field.suggestions && last.field.role !== 'spinbutton') {
      variants.push('type');
      if (!last.field.multi) variants.push('enter-field');
    }
    variants.push('enter-button');
    seed.variants = variants;
    return {
      seed,
      replacement: {
        test,
        page,
        field: last.field.expression,
        button: submitted.button.expression,
        value: last.value,
        fill: last.fill,
        click: submitted.click,
      },
    };
  } catch (error) {
    if (!(error instanceof SpecError)) throw error;
    seed.reason = error.code;
    return { seed };
  }
}
