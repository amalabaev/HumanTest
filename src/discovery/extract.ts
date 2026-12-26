import type * as t from '@babel/types';
import type { Collector } from './types';
import { addTestURL, inspectConfig, inspectJSON } from './config';
import { inspectServer } from './server';
import { inspectPython } from './python';
import { cypressConfig, cypressFile, testFile, devConfig, playwrightConfig, pythonEntry } from './files';
import { candidatePage, formPath, collectionPath, localLiteral } from './paths';
import {
  calleeName,
  literal,
  lineOf,
  member,
  nameOf,
  navigationLiteral,
  parseSource,
  resolve,
  type Syntax,
} from './syntax';

const permittedOptions = new Set([
  'method',
  'cache',
  'mode',
  'signal',
  'credentials',
  'redirect',
  'referrerPolicy',
  'keepalive',
  'timeout',
  'responseType',
  'failOnStatusCode',
  'maxRetries',
  'maxRedirects',
]);

function getOnly(options: t.Node | undefined, syntax: Syntax, extra?: 'url' | 'baseURL'): boolean {
  if (!options) return true;
  // An options variable can be mutated elsewhere. Do not assume it denotes a GET.
  const object = resolve(options, syntax, false);
  if (object?.type !== 'ObjectExpression') return false;
  for (const prop of object.properties) {
    if (prop.type !== 'ObjectProperty' || prop.computed) return false;
    const key = nameOf(prop.key);
    if (key && key === extra) continue;
    if (key === 'headers') {
      if (
        prop.value.type !== 'ObjectExpression' ||
        !prop.value.properties.every(
          (header) =>
            header.type === 'ObjectProperty' &&
            !header.computed &&
            /^(accept|content-type)$/i.test(nameOf(header.key) ?? ''),
        )
      )
        return false;
      continue;
    }
    if (!key || !permittedOptions.has(key)) return false;
    if (key === 'method' && literal(prop.value, syntax)?.toUpperCase() !== 'GET') return false;
  }
  return true;
}

function axiosReceiver(name: string, syntax: Syntax): boolean {
  return (
    !syntax.ambiguous.has(name) && (syntax.axios.has(name) || (name === 'axios' && !syntax.bindings.has(name)))
  );
}

/** Axios joins relative paths to a configured base, even for a leading slash. */
function axiosBase(receiver: string, s: Syntax): string | undefined {
  if (axiosReceiver(receiver, s)) return '';
  if (s.ambiguous.has(receiver)) return;
  const init = s.bindings.get(receiver);
  if (init?.type !== 'CallExpression' || init.arguments.length !== 1) return;
  const from = /^([\w$]+)\.create$/.exec(calleeName(init.callee));
  if (!from || !axiosReceiver(from[1], s)) return;
  const options = init.arguments[0];
  if (options.type !== 'ObjectExpression' || !getOnly(options, s, 'baseURL')) return;
  const base = literal(member(options, 'baseURL', s), s);
  if (base && base.length <= 80 && /^\/[\w/-]*$/.test(base) && !base.includes('//')) return base;
  return;
}

function readCall(call: t.CallExpression, name: string, s: Syntax, c: Collector) {
  const [first, second] = call.arguments;
  if (!first || call.arguments.length > 2) return;
  const receiver = name.split('.')[0];
  const axios = [receiver, receiver + '.get', receiver + '.request'].includes(name)
    ? axiosBase(receiver, s)
    : undefined;
  let arg: t.Node | undefined = first;
  let prefix = '';
  let kind: string, score: number;
  if (
    ['fetch', 'window.fetch', 'globalThis.fetch'].includes(name) &&
    !s.bindings.has(receiver) &&
    !s.ambiguous.has('fetch')
  ) {
    kind = 'fetch.get';
    score = 94;
    if (!getOnly(second, s)) return;
  } else if (axios !== undefined) {
    prefix = axios;
    kind = prefix ? 'axios.instance.get' : 'axios.get';
    score = prefix ? 92 : 94;
    if (name !== receiver + '.get' && first.type === 'ObjectExpression') {
      if (second || !getOnly(first, s, 'url')) return;
      arg = member(first, 'url', s);
    } else if (name === receiver + '.request' || !getOnly(second, s)) return;
  } else if (s.angular && /^(?:this\.)?(?:http|httpClient)\.get$/.test(name)) {
    if (!getOnly(second, s)) return;
    kind = 'angular.http.get';
    score = 89;
  } else if (s.playwright && /^(?:page\.)?request\.get$/.test(name)) {
    if (!getOnly(second, s)) return;
    kind = 'playwright.request.get';
    score = 96;
  } else return;
  const resource = literal(arg, s);
  if (!resource || resource.startsWith('//') || (!prefix && !resource.startsWith('/'))) return;
  const path = prefix ? prefix.replace(/\/$/, '') + '/' + resource.replace(/^\//, '') : resource;
  if (path && collectionPath(path)) c.add('reads', path, lineOf(call), score, kind);
}

/** Convention-only inferences are lower priority than actual test navigations. */
function pageConvention(file: string, hasForm: boolean, c: Collector) {
  if (!hasForm) return;
  let path: string | undefined;
  const next = /(?:^|\/)app\/(?:(.*)\/)?page\.[jt]sx?$/i.exec(file);
  const pages = /(?:^|\/)pages\/(.+)\.(?:[jt]sx?|vue)$/i.exec(file);
  const svelte = /(?:^|\/)routes\/(?:(.*)\/)?\+page\.svelte$/i.exec(file);
  if (next || svelte) {
    const segments = ((next ?? svelte)![1] ?? '').split('/').filter((k) => !/^\([\w-]+\)$/.test(k));
    path = '/' + segments.join('/');
  } else if (pages) path = '/' + pages[1].replace(/(?:^|\/)index$/, '');
  else if (/^(?:public\/)?index\.html?$/i.test(file)) path = '/';
  else if (/^(?:public\/)?[\w-]+\.html?$/i.test(file)) path = '/' + file.replace(/^public\//, '');
  if (path && candidatePage(path)) c.add('pages', path, 1, formPath(path) ? 75 : 57, 'file.form');
}

/** Relative router paths are useful only when the declaring array is a root.
 * Never detach a child path from its parent or try to fill route parameters. */
function rootRoutes(file: string, s: Syntax, c: Collector) {
  const lists = new Set<t.ArrayExpression>();
  function consider(node: t.Node | undefined) {
    const list = resolve(node, s);
    if (list?.type === 'ArrayExpression') lists.add(list);
  }
  if (/(?:^|\/)app\.routes\.ts$/i.test(file)) consider(s.bindings.get('routes'));
  for (const call of s.calls) {
    if (
      call.arguments.length === 1 &&
      ['createBrowserRouter', 'RouterModule.forRoot', 'provideRouter'].includes(calleeName(call.callee))
    )
      consider(call.arguments[0]);
  }
  for (const list of lists)
    for (const entry of list.elements) {
      if (
        entry?.type !== 'ObjectExpression' ||
        !['component', 'loadComponent', 'element', 'Component'].some((key) => member(entry, key, s))
      )
        continue;
      const path = member(entry, 'path', s);
      const value = literal(path, s);
      if (value && !value.startsWith('/') && formPath('/' + value)) {
        c.add('pages', '/' + value, lineOf(path), 72, 'ui.route');
      }
    }
}

/** A test can run a real browser against a synthetic page with no local server.
 * A narrower mock still makes its API unreliable as evidence of app reads. */
function simulatedResponses(s: Syntax): 'page' | 'api' | undefined {
  let replacesPage = false,
    fulfills = false;
  for (const call of s.calls) {
    const name = calleeName(call.callee);
    if (name.endsWith('.routeFromHAR')) return 'page';
    if (name.endsWith('.fulfill') || name === 'cy.intercept') fulfills = true;
    if (name.endsWith('.route') && ['**/*', '**/**', '**', '*'].includes(literal(call.arguments[0], s) ?? '')) {
      replacesPage = true;
    }
  }
  return fulfills ? (replacesPage ? 'page' : 'api') : undefined;
}

function inspectScript(file: string, source: string, startLine: number, c: Collector) {
  if (!source.trim()) return;
  const config = playwrightConfig.test(file) || cypressConfig.test(file) || devConfig.test(file);
  const cy = cypressFile.test(file);
  // Files with no relevant identifiers do not need an AST.
  if (
    !config &&
    !cy &&
    !testFile.test(file) &&
    !/\b(?:fetch|axios|playwright|goto|HttpClient|form|href|Route|RouterLink|component|Component|loadComponent|element|Link|NavLink|express|fastify|hono)\b/.test(
      source,
    ) &&
    !/(?:^|\/)(?:route|\+server)\.[cm]?[jt]s$/.test(file)
  )
    return;
  let s: Syntax;
  try {
    s = parseSource(source, !/\.[cm]?ts$/i.test(file), startLine);
  } catch {
    c.incomplete();
    return;
  }
  if (config) {
    inspectConfig(file, s, c);
    return;
  }
  const spec = testFile.test(file);
  if (s.otherTestRunner && (spec || s.hasTest)) return;
  // A custom test fixture can re-export Playwright from a project-local module.
  if (spec && s.hasTest && s.calls.some((call) => /^(?:this\.)?page\./.test(calleeName(call.callee)))) {
    s.playwright = true;
  }
  if (s.playwright && s.hasTest && !/\.(?:vue|svelte|html?)$/i.test(file)) c.spec();
  const synthetic = spec || s.playwright || cy ? simulatedResponses(s) : undefined;
  if (synthetic === 'page') return;
  if (!spec && !cy && !s.playwright && !s.otherTestRunner && !s.hasTest && /\.[cm]?[jt]sx?$/.test(file))
    inspectServer(file, s, c);
  for (const link of s.links) {
    const value = literal(link, s);
    if (value && formPath(value)) c.add('pages', value, lineOf(link), 78, 'ui.link');
  }
  rootRoutes(file, s, c);
  if (/\.[cm]?[jt]sx?$/i.test(file)) pageConvention(file, s.hasForm, c);
  for (const call of s.calls) {
    const name = calleeName(call.callee);
    if (s.playwright && name === 'test.use' && call.arguments.length === 1) {
      addTestURL(member(call.arguments[0], 'baseURL', s), s, c, 'playwright.test.use');
      continue;
    }
    const visit = cy && name === 'cy.visit' && !s.bindings.has('cy');
    if (visit || /^(?:this\.)?page\.goto$/.test(name)) {
      if (visit) {
        if (call.arguments.length > 2 || !getOnly(call.arguments[1], s)) continue;
      } else if (!(s.playwright || spec || /(?:^|\/)(?:e2e|playwright|tests?)\//i.test(file))) continue;
      const raw = navigationLiteral(call.arguments[0], s);
      if (!raw) continue;
      const local = localLiteral(raw);
      const path = local?.page ?? raw;
      if (!candidatePage(path)) continue;
      const line = lineOf(call);
      const kind = visit ? 'cypress.visit' : 'playwright.goto';
      if (local) c.add('bases', local.origin, line, 91, kind);
      const score = formPath(path) ? 100 : s.hasForm ? 94 : 81;
      c.add('pages', path, line, score, kind);
    } else if (!synthetic) readCall(call, name, s, c);
  }
}

function inspectMarkup(file: string, text: string, c: Collector) {
  // Parse inline scripts independently. No imports or src URLs are followed.
  const tag = /<!--|<(script|form|a|router-link|nuxt-link)\b([^<>]{0,2048})>/gi;
  const close = /<\/script\s*>/gi;
  let line = 1,
    at = 0,
    form = false,
    budget = 800;
  for (let m = tag.exec(text); m; m = tag.exec(text)) {
    if (--budget < 0) {
      c.incomplete();
      break;
    }
    if (m[0] === '<!--') {
      const stop = text.indexOf('-->', tag.lastIndex);
      if (stop < 0) break;
      tag.lastIndex = stop + 3;
      continue;
    }
    line += text.slice(at, m.index).split('\n').length - 1;
    at = m.index;
    const name = m[1].toLowerCase();
    if (name === 'script') {
      close.lastIndex = tag.lastIndex;
      const end = close.exec(text);
      if (!end) {
        c.incomplete();
        break;
      }
      if (!/\bsrc\s*=|\b(?:json|template|importmap)\b/i.test(m[2])) {
        const content = text.slice(tag.lastIndex, end.index);
        inspectScript(file, content, line + m[0].split('\n').length - 1, c);
      }
      tag.lastIndex = close.lastIndex;
    } else if (name === 'form') {
      form = true;
    } else {
      const value = /\s(?:href|to|routerLink)\s*=\s*["'](\/[^"']+)["']/i.exec(m[2])?.[1];
      if (value && formPath(value)) c.add('pages', value, line, 76, 'ui.link');
    }
  }
  pageConvention(file, form, c);
}

export function inspectFile(file: string, source: string, c: Collector): void {
  if (file.endsWith('.json')) inspectJSON(file, source, c);
  else if (file.endsWith('.py')) {
    if (pythonEntry.test(file)) inspectPython(source, c);
  } else if (/\.(?:vue|svelte|html?)$/i.test(file)) inspectMarkup(file, source, c);
  else inspectScript(file, source, 1, c);
}
