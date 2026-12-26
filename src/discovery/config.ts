import type * as t from '@babel/types';
import type { Collector } from './types';
import { inspectOpenApi } from './openapi';
import { cypressConfig, devConfig, playwrightConfig } from './files';
import { formPath, localLiteral, localOrigin, candidatePage } from './paths';
import { calleeName, lineOf, literal, member, navigationLiteral, resolve, type Syntax } from './syntax';

/** Accept literal alternatives on the right of a common environment fallback, never read process.env. */
function fallback(node: t.Node | undefined, syntax: Syntax) {
  const n = resolve(node, syntax);
  if (
    n?.type === 'LogicalExpression' &&
    (n.operator === '||' || n.operator === '??') &&
    /^process\.env\.[A-Za-z_][A-Za-z0-9_]*$/.test(calleeName(n.left))
  ) {
    return { node: resolve(n.right, syntax), discount: 22 };
  }
  return { node: n, discount: 0 };
}

function configObject(n: t.Node, s: Syntax, depth = 0): t.ObjectExpression | undefined {
  if (depth > 4) return;
  const v = resolve(n, s);
  if (v?.type === 'ObjectExpression') return v;
  if (
    v?.type === 'CallExpression' &&
    /^(?:(?:playwright|cypress|vite)\.)?define(?:Nuxt)?Config$/.test(calleeName(v.callee)) &&
    v.arguments.length === 1
  )
    return configObject(v.arguments[0], s, depth + 1);
  if (v?.type === 'ArrowFunctionExpression' || v?.type === 'FunctionExpression') {
    if (v.body.type !== 'BlockStatement') return configObject(v.body, s, depth + 1);
    const ret = v.body.body.filter((row) => row.type === 'ReturnStatement');
    if (ret.length === 1 && ret[0].argument) return configObject(ret[0].argument, s, depth + 1);
  }
  return;
}

function asList(node: t.Node | undefined, s: Syntax): t.Node[] {
  const n = resolve(node, s);
  if (!n) return [];
  return n.type === 'ArrayExpression' ? n.elements.filter((x): x is NonNullable<typeof x> => !!x) : [n];
}

type TestURL = 'playwright.baseURL' | 'playwright.test.use' | 'playwright.webServer.url' | 'cypress.baseUrl';
export function addTestURL(node: t.Node | undefined, s: Syntax, c: Collector, kind: TestURL) {
  const server = kind === 'playwright.webServer.url';
  const choice = fallback(node, s);
  const url = navigationLiteral(choice.node, s);
  // A readiness path establishes an origin only, never a form or a read.
  const origin =
    server && url
      ? url.replace(/^(https?:\/\/[^/?#]+)\/(?:api\/)?(?:_?healthz?|readyz?|status)\/?$/i, '$1')
      : url;
  const u = origin && localLiteral(origin);
  if (!u) return;
  const line = lineOf(choice.node);
  const score = server ? 95 : kind === 'playwright.baseURL' ? 100 : kind === 'playwright.test.use' ? 98 : 97;
  c.add('bases', u.origin, line, score - choice.discount, kind);
  if (!server && u.page !== '/' && candidatePage(u.page)) {
    c.add('pages', u.page, line, (formPath(u.page) ? 91 : 66) - choice.discount, kind);
  }
}

function addDevPort(node: t.Node | undefined, s: Syntax, c: Collector, label: string, score: number) {
  const options = resolve(node, s);
  if (
    options?.type !== 'ObjectExpression' ||
    options.properties.some((p) => p.type === 'SpreadElement' || p.computed)
  )
    return;
  const hostNode = member(options, 'host', s);
  const host = hostNode ? literal(hostNode, s) : 'localhost';
  const tls = resolve(member(options, 'https', s), s);
  if (!host || (tls && !['BooleanLiteral', 'ObjectExpression'].includes(tls.type))) return;
  const choice = fallback(member(options, 'port', s), s);
  const n = choice.node;
  const port = n?.type === 'NumericLiteral' ? n.value : literal(n, s);
  if (!port || !/^[1-9]\d{0,4}$/.test(String(port))) return;
  const origin = localOrigin(
    host,
    Number(port),
    tls?.type === 'ObjectExpression' || (tls?.type === 'BooleanLiteral' && tls.value),
  );
  if (origin) c.add('bases', origin, lineOf(n), score - choice.discount, label);
}

export function inspectConfig(file: string, s: Syntax, c: Collector): void {
  const pw = playwrightConfig.test(file);
  const cy = cypressConfig.test(file);
  const framework = devConfig.exec(file)?.[1]?.toLowerCase();
  if (!pw && !cy && !framework) return;
  for (const exported of s.configs) {
    const options = configObject(exported, s);
    if (!options) continue;
    if (pw) {
      for (const project of [options, ...asList(member(options, 'projects', s), s)]) {
        addTestURL(member(member(project, 'use', s), 'baseURL', s), s, c, 'playwright.baseURL');
      }
      for (const server of asList(member(options, 'webServer', s), s)) {
        const url = member(server, 'url', s);
        if (url) addTestURL(url, s, c, 'playwright.webServer.url');
        else addDevPort(server, s, c, 'playwright.webServer.port', 93);
      }
    } else if (cy) {
      addTestURL(member(member(options, 'e2e', s), 'baseUrl', s), s, c, 'cypress.baseUrl');
    } else if (framework) {
      const key = ['vue', 'webpack', 'nuxt', 'rspack'].includes(framework) ? 'devServer' : 'server';
      addDevPort(member(options, key, s), s, c, framework + '.' + key, 85);
      if (framework === 'vite') addDevPort(member(options, 'preview', s), s, c, 'vite.preview', 68);
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function locate(source: string, key: string, position = 0): number {
  const index = source.indexOf(JSON.stringify(key), Math.max(0, position));
  return index < 0 ? 1 : source.slice(0, index).split('\n').length;
}

/** Parse a tiny whitelist of runner flags. No shell, environment lookup or command execution. */
function scriptOrigin(command: string): string | undefined {
  if (command.length > 512 || /[;&|\x00-\x1f$<>%'"\\(){}]/.test(command)) return;
  const tokens = command.trim().split(/\s+/);
  if (tokens[0] === 'cross-env') tokens.shift();
  let host: string | undefined;
  let port: string | undefined;
  while (tokens.length && /^(?:PORT|HOST|NODE_ENV)=/.test(tokens[0])) {
    const [key, value] = tokens.shift()!.split('=');
    if (key === 'PORT') port = value;
    if (key === 'HOST') host = value;
  }
  if (tokens[0] === 'npx') tokens.shift();
  const runner = tokens.shift();
  if (
    !runner ||
    ![
      'vite',
      'next',
      'nuxt',
      'nuxi',
      'astro',
      'webpack',
      'ng',
      'vue-cli-service',
      'react-scripts',
      'rsbuild',
    ].includes(runner)
  )
    return;
  const verb = tokens[0];
  if (!verb || !verb.startsWith('-')) {
    if (!['dev', 'start', 'serve', 'preview'].includes(verb)) return;
    tokens.shift();
  } else if (runner !== 'vite') return;
  if (port && !['react-scripts', 'next', 'nuxt', 'nuxi'].includes(runner)) return;
  let https = false;
  while (tokens.length) {
    const arg = tokens.shift()!;
    if (/^--(?:strictPort|turbo|turbopack)$/.test(arg)) continue;
    if (arg === '--https' || arg === '--experimental-https') {
      https = true;
      continue;
    }
    const flag = /^(--port|--host|--hostname|-p|-H)(?:=([^=]+))?$/.exec(arg);
    if (!flag) return;
    const value = flag[2] ?? tokens.shift();
    if (!value) return;
    if (flag[1] === '--port' || (flag[1] === '-p' && ['next', 'nuxt', 'nuxi'].includes(runner))) {
      if (port) return;
      port = value;
    } else if (flag[1] !== '-p') {
      if (host) return;
      host = value;
    } else return;
  }
  return port && /^[1-9]\d{0,4}$/.test(port)
    ? localOrigin(host ?? 'localhost', Number(port), https)
    : undefined;
}

export function inspectJSON(file: string, source: string, c: Collector): void {
  const root: unknown = JSON.parse(source);
  if (!isObject(root)) return;
  if (/(?:^|\/)(?:openapi|swagger)\.json$/.test(file)) return inspectOpenApi(source, root, c);
  if (file.endsWith('package.json') && isObject(root.scripts)) {
    for (const [key, command] of Object.entries(root.scripts)) {
      if (
        !/^(?:dev|start|serve|preview)(?::(?:dev|local|e2e|test|web|ui|client|frontend))?$/.test(key) ||
        typeof command !== 'string'
      )
        continue;
      const origin = scriptOrigin(command);
      if (origin)
        c.add(
          'bases',
          origin,
          locate(source, key, source.indexOf('"scripts"')),
          key === 'preview' ? 65 : 76,
          'package.script',
        );
    }
  }
  if (file.endsWith('angular.json') && isObject(root.projects)) {
    for (const project of Object.values(root.projects)) {
      if (!isObject(project)) continue;
      const targets = project.architect ?? project.targets;
      if (!isObject(targets) || !isObject(targets.serve) || !isObject(targets.serve.options)) continue;
      const { port, host, ssl } = targets.serve.options;
      if (typeof port !== 'number' || (host !== undefined && typeof host !== 'string')) continue;
      const origin = localOrigin(host ?? 'localhost', port, ssl === true);
      if (origin)
        c.add('bases', origin, locate(source, 'port', source.indexOf('"serve"')), 85, 'angular.serve');
    }
  }
}
