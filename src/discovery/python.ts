import { collectionPath } from './paths';
import type { Collector } from './types';

interface Statement {
  line: number;
  code: string;
  literals: string[];
}

/** A deliberately small lexical subset. Preserve indentation and physical
 * line numbers. Replace strings before recognizing declarations, and do not
 * let a line inside a docstring or continued expression become a decorator. */
function statements(source: string): Statement[] | undefined {
  const rows: Statement[] = [];
  const stack: string[] = [];
  let triple = '';
  const lines = source.split(/\r\n?|\n/);
  for (const [n, raw] of lines.entries()) {
    const encoding = n < 2 && /^[ \t]*#.*?coding[=:][ \t]*([-\w.]+)/.exec(raw);
    if (encoding && !/^utf-?8$/i.test(encoding[1])) return;
    const continued = !!triple || stack.length > 0;
    let code = '';
    const literals: string[] = [];
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (triple) {
        if (ch === '\\') i++;
        else if (raw.startsWith(triple, i)) {
          triple = '';
          i += 2;
        }
      } else if (ch === '#') break;
      else if (ch === '"' || ch === "'") {
        const formatted = /[ft]r?$/i.test(raw.slice(Math.max(0, i - 2), i));
        if (raw.startsWith(ch.repeat(3), i)) {
          if (formatted) return;
          triple = ch.repeat(3);
          i += 2;
          code += '!';
          continue;
        }
        const start = ++i;
        while (i < raw.length && raw[i] !== ch) {
          if (raw[i] === '\\') i++;
          i++;
        }
        if (i >= raw.length) return;
        const literal = raw.slice(start, i);
        // Decline nested or multiline interpolation instead of guessing
        // where the Python expression ends.
        if (formatted && /[{}]/.test(literal.replace(/\{[A-Za-z_]\w*\}/g, ''))) return;
        literals.push(literal === 'GET' || (literal.startsWith('/') && literal.length <= 180) ? literal : '');
        code += '?';
      } else {
        if (ch === '\\' || ch === '?' || ch === ';' || /[^\t -~]/.test(ch)) return;
        const opening = '([{'.indexOf(ch);
        if (opening !== -1) stack.push(')]}'[opening]);
        if (')]}'.includes(ch) && stack.pop() !== ch) return;
        code += ch;
      }
    }
    if (!code.trim()) continue;
    if (continued) rows[rows.length - 1].code += '\n' + code.trimEnd();
    else rows.push({ line: n + 1, code: code.trimEnd(), literals });
  }
  if (!triple && !stack.length) return rows;
}

const readerNames = ['get', 'list', 'read', 'all', 'show', 'fetch', 'index', 'get_all', 'list_all', 'read_all'];
function reader(code: string, path: string) {
  const def = /^(?:async\s+)?def\s+([a-zA-Z_]\w*)\s*\(\s*\)\s*(?:->\s*[\w.\[\]]+\s*)?:/.exec(code);
  if (!def) return false;
  const parts = path
    .replace(/\/$|\.json$/, '')
    .toLowerCase()
    .replaceAll('-', '_')
    .split('/');
  const entity = /^(all|list|index)$/.test(parts.at(-1)!) ? parts.at(-2) : parts.at(-1);
  return def[1] === entity || readerNames.some((n) => [n, n + '_' + entity, entity + '_' + n].includes(def[1]));
}

/** Accept static metadata and disabling built-in routes. Avoid any option
 * that could change request dispatch, bind a router or invoke user code.
 * String contents have already been replaced, so a comma here is structural. */
function isApp(code: string) {
  const match = /^(?:app|api|server|application)\s*=\s*(FastAPI|Flask)\(([^()]*)\)$/.exec(code);
  if (!match) return false;
  const flask = match[1] === 'Flask';
  const args = match[2].split(',').map((arg) => arg.trim());
  if (!args.at(-1)) args.pop();
  if (flask && args.shift() !== '__name__') return false;
  const keys = new Set<string>();
  for (const arg of args) {
    const kv = /^(\w+)\s*=\s*(None|\?)$/.exec(arg);
    if (!kv || keys.has(kv[1])) return false;
    const [, key, value] = kv;
    keys.add(key);
    if (flask) {
      if (key !== 'static_folder' || value !== 'None') return false;
    } else if (value === 'None') {
      if (!/^(?:docs_url|redoc_url|openapi_url)$/.test(key)) return false;
    } else if (!/^(?:title|description|summary|version)$/.test(key)) return false;
  }
  return true;
}

/** Direct, module-level registrations on one imported Flask or FastAPI
 * instance. Never infer an origin, a mount point, or an implicit method. */
export function inspectPython(source: string, c: Collector) {
  if (!/\b(?:FastAPI|Flask)\b/.test(source)) return;
  const rows = statements(source);
  if (!rows) return;
  const creations = rows.filter((r) => isApp(r.code));
  if (creations.length !== 1) return;
  const instance = creations[0];
  const owner = instance.code.split('=')[0].trim();
  const flask = instance.code.includes('Flask');
  const factory = flask ? 'Flask' : 'FastAPI';
  const framework = flask ? 'flask' : 'fastapi';
  const imported = rows.find((r) => {
    if (r.line >= instance.line) return false;
    const from = /^from\s+(fastapi|flask)\s+import\s+(\w+(?:\s*,\s*\w+)*)$/.exec(r.code);
    return from?.[1] === framework && from[2].split(/\s*,\s*/).includes(factory);
  });
  if (!imported) return;
  const binding = new RegExp('\\b' + owner + '\\b');
  const constructor = new RegExp('\\b' + factory + '\\b');
  // Decline ambiguous bindings, router mounts and unknown uses of the app.
  for (const row of rows) {
    if (row === instance) continue;
    if (row !== imported && constructor.test(row.code)) return;
    if (/\bimport\s*\*|\b(?:exec|globals|locals)\s*\(/.test(row.code)) return;
    const usage = binding.exec(row.code);
    if (!usage) continue;
    if (!row.code.startsWith('@' + owner + '.') && !row.code.trimStart().startsWith(owner + '.run(')) return;
    if (binding.test(row.code.slice(usage.index + owner.length))) return;
  }
  for (const [i, row] of rows.entries()) {
    if (row.line <= instance.line || row.code.includes('\n') || rows[i - 1].code.startsWith('@')) continue;
    const route = /^@(\w+)\.(get|route)\(\s*\?(.*)\)$/.exec(row.code);
    if (!route || route[1] !== owner) continue;
    const options = route[3].trim();
    const [path, method] = row.literals;
    if (route[2] === 'route') {
      if (!flask || method !== 'GET' || !/^,\s*methods\s*=\s*\[\s*\?\s*\]$/.test(options)) continue;
    } else if (
      options &&
      (flask || !/^,\s*response_model\s*=\s*[Ll]ist\[[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)?\]$/.test(options))
    )
      continue;
    if (path && collectionPath(path) && reader(rows[i + 1]?.code || '', path))
      c.add('reads', path, row.line, 89, framework + '.' + route[2]);
  }
}
