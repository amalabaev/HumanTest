import type * as t from '@babel/types';
import type { Collector } from './types';
import { calleeName, lineOf, literal, member, resolve, type Syntax } from './syntax';
import { collectionPath, formPath, localOrigin } from './paths';

/** Narrow file conventions which explicitly export a GET handler. A file
 * with a matching name but no GET export does not grant a read candidate. */
function fileHandler(file: string, s: Syntax, c: Collector) {
  const match = /(?:^|\/)(app|routes)\/(.+)\/(route|\+server)\.[cm]?[jt]s$/.exec(file);
  if (
    !match ||
    (match[1] === 'app' && match[3] !== 'route') ||
    (match[1] === 'routes' && match[3] !== '+server')
  )
    return;
  const path =
    '/' +
    match[2]
      .split('/')
      .filter((name) => !/^\([\w-]+\)$/.test(name))
      .join('/');
  if (!collectionPath(path)) return;
  for (const stmt of s.program.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration || stmt.exportKind === 'type') continue;
    const d = stmt.declaration;
    const isGet =
      (d.type === 'FunctionDeclaration' && !d.declare && d.id?.name === 'GET') ||
      (d.type === 'VariableDeclaration' &&
        d.kind === 'const' &&
        d.declarations.some(
          (v) =>
            v.id.type === 'Identifier' &&
            v.id.name === 'GET' &&
            v.init &&
            ['FunctionExpression', 'ArrowFunctionExpression'].includes(v.init.type),
        ));
    if (isGet) c.add('reads', path, lineOf(d), 91, match[3] === 'route' ? 'next.GET' : 'sveltekit.GET');
  }
}

type Framework = 'express' | 'fastify' | 'hono';
function framework(value: string | undefined): Framework | undefined {
  return value === 'express' || value === 'fastify' || value === 'hono' ? value : undefined;
}
function required(node: t.Node | undefined, s: Syntax) {
  if (
    !node ||
    node.type !== 'CallExpression' ||
    s.bindings.has('require') ||
    node.arguments.length !== 1 ||
    node.callee.type !== 'Identifier' ||
    node.callee.name !== 'require'
  )
    return;
  const arg = node.arguments[0];
  if (arg.type === 'StringLiteral') return framework(arg.value);
}
function bindings(s: Syntax) {
  const factories = new Map<string, Framework>();
  const instances = new Map<string, Framework>();
  for (const statement of s.program.body) {
    if (statement.type !== 'ImportDeclaration' || statement.importKind === 'type') continue;
    const kind = framework(statement.source.value);
    if (!kind) continue;
    for (const spec of statement.specifiers) {
      if (s.ambiguous.has(spec.local.name)) continue;
      if (
        (spec.type === 'ImportDefaultSpecifier' && kind !== 'hono') ||
        (spec.type === 'ImportSpecifier' &&
          spec.importKind !== 'type' &&
          spec.imported.type === 'Identifier' &&
          ((kind === 'hono' && spec.imported.name === 'Hono') ||
            (kind === 'fastify' && spec.imported.name === 'fastify')))
      ) {
        factories.set(spec.local.name, kind);
      }
    }
  }
  for (const [name, node] of s.bindings) {
    const kind = required(node, s);
    if (kind && kind !== 'hono' && !s.ambiguous.has(name)) factories.set(name, kind);
  }
  for (const [name, raw] of s.bindings) {
    if (s.ambiguous.has(name)) continue;
    const node = resolve(raw, s, false);
    if (node?.type !== 'NewExpression' && node?.type !== 'CallExpression') continue;
    const kind = node.callee.type === 'Identifier' ? factories.get(node.callee.name) : required(node.callee, s);
    if (!kind || (kind === 'hono') !== (node.type === 'NewExpression')) continue;
    if (kind === 'fastify' ? node.arguments.length > 1 : node.arguments.length !== 0) continue;
    instances.set(name, kind);
  }
  return instances;
}
function listen(call: t.CallExpression, kind: Framework, s: Syntax) {
  if (kind === 'hono') return;
  const [arg, second] = call.arguments;
  const options = kind === 'fastify' && resolve(arg, s)?.type === 'ObjectExpression' ? arg : undefined;
  const port = resolve(options ? member(options, 'port', s) : arg, s);
  const host = literal(options ? member(options, 'host', s) : second, s);
  if (!host || port?.type !== 'NumericLiteral' || !Number.isInteger(port.value)) return;
  return localOrigin(host, port.value);
}
/** Only recognized direct, top-level registrations. Never infer a mount path,
 * inspect callback bodies for URLs, invoke a router or assume a default port. */
export function inspectServer(file: string, s: Syntax, c: Collector) {
  fileHandler(file, s, c);
  const instances = bindings(s);
  if (!instances.size) return;
  const serving = new Set<string>();
  const origins: { name: string; origin: string; line: number; kind: Framework }[] = [];
  for (const statement of s.program.body) {
    if (statement.type !== 'ExpressionStatement') continue;
    const call = statement.expression;
    if (call.type !== 'CallExpression') continue;
    const match = /^([\w$]+)\.(get|listen)$/.exec(calleeName(call.callee));
    if (!match) continue;
    const [, name, action] = match,
      kind = instances.get(name);
    if (!kind) continue;
    if (action === 'listen') {
      const origin = listen(call, kind, s);
      if (origin) origins.push({ name, origin, line: lineOf(call), kind });
      continue;
    }
    if (call.arguments.length < 2) continue;
    const path = literal(call.arguments[0], s);
    if (!path) continue;
    if (collectionPath(path)) c.add('reads', path, lineOf(call), 90, kind + '.get');
    // A separate back-end port by itself is not an application entry point.
    if (path === '/' || formPath(path)) {
      serving.add(name);
      if (path !== '/') c.add('pages', path, lineOf(call), 77, kind + '.page');
    }
  }
  for (const { name, origin, line, kind } of origins) {
    if (serving.has(name)) c.add('bases', origin, line, 80, kind + '.listen');
  }
}
