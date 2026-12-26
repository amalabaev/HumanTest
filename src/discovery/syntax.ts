import { parse } from '@babel/parser';
import type * as t from '@babel/types';

/** A small, conservative index of literals. Imports, functions and expressions are never evaluated. */
export interface Syntax {
  program: t.Program;
  calls: t.CallExpression[];
  links: t.Node[];
  configs: t.Node[];
  bindings: Map<string, t.Node | undefined>;
  axios: Set<string>;
  /** Receivers with another binding or mutable defaults do not establish an origin. */
  ambiguous: Set<string>;
  playwright: boolean;
  otherTestRunner: boolean;
  angular: boolean;
  hasTest: boolean;
  hasForm: boolean;
}

type MaybeNode = t.Node | null | undefined;
const wrappers = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'ParenthesizedExpression',
]);
export const lineOf = (node: MaybeNode) => node?.loc?.start.line ?? 1;

/** Follow only literals and unique, constant local bindings. Shadowing invalidates a binding. */
export function resolve(node: MaybeNode, syntax: Syntax, bindings = true): t.Node | undefined {
  for (let i = 0; node && i < 8; i++) {
    if (wrappers.has(node.type) && 'expression' in node && typeof node.expression === 'object') {
      node = node.expression;
    } else if (bindings && node.type === 'Identifier' && syntax.bindings.has(node.name)) {
      node = syntax.bindings.get(node.name);
    } else return node;
  }
  return;
}

export function literal(node: MaybeNode, syntax: Syntax): string | undefined {
  const n = resolve(node, syntax);
  if (n?.type === 'StringLiteral') return n.value;
  if (n?.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked ?? undefined;
  return;
}

/** Only a port can be interpolated, and only from a statically known decimal literal.
 * Paths never accept substitutions. The assembled origin goes through localLiteral too. */
export function navigationLiteral(node: MaybeNode, syntax: Syntax): string | undefined {
  const value = literal(node, syntax);
  if (value !== undefined) return value;
  const n = resolve(node, syntax);
  if (n?.type !== 'TemplateLiteral' || n.expressions.length !== 1) return;
  const start = n.quasis[0].value.cooked;
  const end = n.quasis[1].value.cooked;
  if (
    !start ||
    !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):$/i.test(start) ||
    end == null ||
    (end && !end.startsWith('/'))
  )
    return;
  const port = resolve(n.expressions[0], syntax);
  if (port?.type !== 'NumericLiteral' && port?.type !== 'StringLiteral') return;
  if (/^[1-9]\d{0,4}$/.test(String(port.value))) return start + port.value + end;
  return;
}

export function nameOf(node: MaybeNode): string | undefined {
  return node?.type === 'Identifier' ? node.name : node?.type === 'StringLiteral' ? node.value : undefined;
}

/** Match a direct object member, without expanding spreads or computed names. */
export function member(node: MaybeNode, key: string, syntax: Syntax): t.Node | undefined {
  const obj = resolve(node, syntax);
  if (obj?.type !== 'ObjectExpression') return;
  for (let i = obj.properties.length - 1; i >= 0; i--) {
    const p = obj.properties[i];
    if (p.type === 'SpreadElement' || p.computed) return;
    if (nameOf(p.key) === key) return p.type === 'ObjectProperty' ? p.value : undefined;
  }
  return;
}

export function calleeName(node: MaybeNode): string {
  const parts: string[] = [];
  for (let i = 0; node && i < 4; i++) {
    if (node.type === 'Identifier') return [node.name, ...parts].join('.');
    if (node.type === 'ThisExpression') return ['this', ...parts].join('.');
    if (node.type !== 'MemberExpression' || node.computed || node.property.type !== 'Identifier') return '';
    parts.unshift(node.property.name);
    node = node.object;
  }
  return '';
}

function bind(s: Syntax, id: MaybeNode, value?: MaybeNode, depth = 0): void {
  if (!id || depth > 10) return;
  switch (id.type) {
    case 'Identifier':
      if (s.bindings.has(id.name)) s.ambiguous.add(id.name);
      s.bindings.set(id.name, s.bindings.has(id.name) ? undefined : (value ?? undefined));
      break;
    case 'ObjectPattern':
      for (const p of id.properties)
        bind(s, p.type === 'RestElement' ? p.argument : p.value, undefined, depth + 1);
      break;
    case 'ArrayPattern':
      for (const item of id.elements) bind(s, item, undefined, depth + 1);
      break;
    case 'AssignmentPattern':
      bind(s, id.left, undefined, depth + 1);
      break;
    case 'RestElement':
      bind(s, id.argument, undefined, depth + 1);
      break;
  }
}

function testLibrary(s: Syntax, name: string) {
  if (/^(?:@playwright\/test|playwright\/test)$/.test(name)) s.playwright = true;
  if (
    /^(?:node:test|bun:test|@jest\/globals|jest|vitest|mocha|ava|tap|uvu|jasmine|puppeteer(?:-core)?)$/.test(
      name,
    )
  ) {
    s.otherTestRunner = true;
  }
}

function inspect(s: Syntax, node: t.Node): void {
  switch (node.type) {
    case 'ImportDeclaration':
      testLibrary(s, node.source.value);
      if (node.source.value === '@angular/common/http') s.angular = true;
      for (const spec of node.specifiers) {
        bind(s, spec.local);
        if (node.source.value === 'axios' && spec.type === 'ImportDefaultSpecifier')
          s.axios.add(spec.local.name);
      }
      break;
    case 'VariableDeclaration':
      for (const d of node.declarations) {
        bind(s, d.id, node.kind === 'const' ? d.init : undefined);
        if (
          d.id.type === 'Identifier' &&
          d.init?.type === 'CallExpression' &&
          calleeName(d.init.callee) === 'require' &&
          d.init.arguments[0]?.type === 'StringLiteral' &&
          d.init.arguments[0].value === 'axios'
        )
          s.axios.add(d.id.name);
      }
      break;
    case 'ArrowFunctionExpression':
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ObjectMethod':
    case 'ClassMethod':
      if ('id' in node) bind(s, node.id);
      for (const param of node.params) bind(s, param);
      break;
    case 'CatchClause':
      bind(s, node.param);
      break;
    case 'ExportDefaultDeclaration':
      s.configs.push(node.declaration);
      break;
    case 'AssignmentExpression':
      if (calleeName(node.left) === 'module.exports' || calleeName(node.left) === 'exports.default') {
        s.configs.push(node.right);
      } else if (node.left.type === 'Identifier') bind(s, node.left);
      else if (node.left.type === 'MemberExpression') {
        if (
          ['window', 'globalThis'].includes(calleeName(node.left.object)) &&
          nameOf(node.left.property) === 'fetch'
        )
          s.ambiguous.add('fetch');
        let object: t.Node = node.left;
        while (object.type === 'MemberExpression') object = object.object;
        if (object.type === 'Identifier') s.ambiguous.add(object.name);
      }
      break;
    case 'JSXOpeningElement':
      if (node.name.type !== 'JSXIdentifier') break;
      if (node.name.name === 'form') s.hasForm = true;
      if (['a', 'Link', 'NavLink', 'RouterLink', 'Route'].includes(node.name.name)) {
        for (const a of node.attributes) {
          if (a.type !== 'JSXAttribute' || a.name.type !== 'JSXIdentifier' || !a.value) continue;
          if (['href', 'to', 'path'].includes(a.name.name)) {
            s.links.push(a.value.type === 'JSXExpressionContainer' ? a.value.expression : a.value);
          }
        }
      }
      break;
    case 'ObjectExpression':
      if (
        node.properties.some(
          (p) =>
            p.type === 'ObjectProperty' &&
            !p.computed &&
            ['element', 'component', 'Component', 'loadComponent'].includes(nameOf(p.key) ?? ''),
        )
      ) {
        const path = node.properties.find(
          (p) => p.type === 'ObjectProperty' && !p.computed && nameOf(p.key) === 'path',
        );
        if (path?.type === 'ObjectProperty') s.links.push(path.value);
      }
      break;
    case 'CallExpression': {
      const called = calleeName(node.callee);
      if (/^[\w$]+\.interceptors\b/.test(called)) s.ambiguous.add(called.split('.')[0]);
      if (called === 'require' && node.arguments[0]?.type === 'StringLiteral')
        testLibrary(s, node.arguments[0].value);
      if (/^(?:test|it)(?:\.(?:only|skip|fixme|serial))?$/.test(called)) s.hasTest = true;
      if (
        /\.(?:fill|pressSequentially|getByLabel)$/.test(called) ||
        (node.callee.type === 'MemberExpression' && nameOf(node.callee.property) === 'fill')
      )
        s.hasForm = true;
      s.calls.push(node);
      break;
    }
  }
}

const meta = new Set([
  'loc',
  'start',
  'end',
  'extra',
  'leadingComments',
  'trailingComments',
  'innerComments',
  'comments',
  'tokens',
]);
function isNode(value: unknown): value is t.Node {
  return !!value && typeof value === 'object' && 'type' in value && typeof value.type === 'string';
}

export function parseSource(source: string, jsx: boolean, startLine = 1): Syntax {
  const root = parse(source, {
    sourceType: 'unambiguous',
    startLine,
    attachComment: false,
    allowReturnOutsideFunction: true,
    plugins: ['typescript', 'decorators-legacy', 'importAttributes', ...(jsx ? ['jsx' as const] : [])],
  });
  const s: Syntax = {
    program: root.program,
    calls: [],
    links: [],
    configs: [],
    bindings: new Map(),
    axios: new Set(),
    ambiguous: new Set(),
    playwright: false,
    otherTestRunner: false,
    angular: false,
    hasTest: false,
    hasForm: false,
  };

  // Iterative walk keeps deeply nested, valid sources off the JavaScript call stack.
  const stack: t.Node[] = [root.program];
  let remaining = 40_000;
  while (stack.length) {
    if (--remaining < 0) throw new Error('Source exceeds the AST node limit');
    const n = stack.pop()!;
    inspect(s, n);
    for (const [key, value] of Object.entries(n)) {
      if (meta.has(key)) continue;
      if (isNode(value)) stack.push(value);
      else if (Array.isArray(value)) for (const child of value) if (isNode(child)) stack.push(child);
    }
  }
  return s;
}
