import { MIMEType } from 'node:util';
import { parse } from 'graphql/language/parser';
import type { ArgumentNode, ObjectFieldNode } from 'graphql/language/ast';
import type { FieldResult } from '../core/types';
import type { ExpectedField } from '../form/types';
import { asRecord } from './json';
import { columnName, ruleFor, type FieldRule } from './match-fields';
import { carries, checkRow, ignoredPath, readContext, readRow } from './match-record';
import type { RecordData } from './types';

// The guarded write path also limits requests to 160 kB. Never parse a prefix.
const MAX_BYTES = 160_000;
const MAX_KEYS = 256;
const MAX_DEPTH = 8;
const UTF8 = /^utf-?8$/i;
const invalidText = /[\u0000\uD800-\uDFFF]/u;
const localKey = /^[a-z][a-z0-9_-]{0,47}$/i;

function safeKey(key: string): boolean {
  return (
    key.length > 0 &&
    key.length <= 256 &&
    !invalidText.test(key) &&
    !/[\r\n]/.test(key) &&
    !/^(?:__proto__|prototype|constructor|__text|__recordId)$/i.test(key)
  );
}

/** Pull only the arguments of one actual GraphQL mutation. Unused variables,
 * operation names and query text do not establish a submitted field. */
function mutation(envelope: RecordData): RecordData | undefined {
  const { query, variables, operationName } = envelope;
  if (
    typeof query !== 'string' ||
    !asRecord(variables) ||
    Object.keys(envelope).some((k) => !['query', 'variables', 'operationName', 'extensions'].includes(k))
  )
    return;
  const supplied = variables;
  const doc = parse(query, { maxTokens: 2600, noLocation: true });
  const ops = doc.definitions.filter((d) => d.kind === 'OperationDefinition');
  if (
    ops.length !== 1 ||
    ops[0].operation !== 'mutation' ||
    (operationName != null && operationName !== ops[0].name?.value)
  )
    return;
  const selections = ops[0].selectionSet.selections;
  const root = selections[0];
  if (selections.length !== 1 || root.kind !== 'Field' || root.directives?.length || !root.arguments?.length)
    return;

  function bind(args: readonly (ArgumentNode | ObjectFieldNode)[], depth: number): RecordData | undefined {
    if (depth > MAX_DEPTH || args.length > MAX_KEYS) return;
    const row: RecordData = Object.create(null);
    for (const arg of args) {
      const key = arg.name.value;
      if (!safeKey(key) || Object.hasOwn(row, key)) return;
      const node = arg.value;
      if (node.kind === 'Variable') {
        const id = node.name.value;
        if (Object.hasOwn(supplied, id)) row[key] = supplied[id];
      } else if (node.kind === 'ObjectValue') {
        const nested = bind(node.fields, depth + 1);
        if (!nested) return;
        row[key] = nested;
      } else if (node.kind === 'ListValue') return;
      else row[key] = node.kind === 'NullValue' ? null : node.value;
    }
    return row;
  }
  return bind(root.arguments, 0);
}

function jsonInput(text: string): RecordData | undefined {
  const root: unknown = JSON.parse(text);
  if (!asRecord(root)) return;
  // JSON.parse normally keeps the last occurrence of a repeated key. Count
  // property tokens in the validated JSON and compare with the parsed shape
  // to catch overwrites, including differently escaped spellings of one name.
  let keys = 0;
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) {
    if (token[1] && ++keys > MAX_KEYS) return;
  }
  function valid(record: RecordData, depth: number): boolean {
    if (depth > MAX_DEPTH) return false;
    for (const [key, value] of Object.entries(record)) {
      if (--keys < 0 || !safeKey(key) || Array.isArray(value)) return false;
      if (typeof value === 'string' && invalidText.test(value)) return false;
      if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER))
        return false;
      if (asRecord(value) && !valid(value, depth + 1)) return false;
    }
    return true;
  }
  if (!valid(root, 0) || keys !== 0) return;
  return Object.hasOwn(root, 'query') ? mutation(root) : root;
}

/** Accept ordinary control names, including contact[email] or contact.email.
 * Repeated controls, indexed arrays and scalar/object collisions are ambiguous. */
function put(row: RecordData, key: string, value: string): boolean {
  if (
    !safeKey(key) ||
    value.length > 16384 ||
    invalidText.test(value) ||
    !/^[^.[\]]+(?:\.[^.[\]]+|\[[^.[\]]+\])*$/.test(key)
  )
    return false;
  const path = key.match(/[^.[\]]+/g);
  if (!path || path.length > MAX_DEPTH || path.some((p) => !safeKey(p) || /^\d+$/.test(p))) return false;
  for (const part of path.slice(0, -1)) {
    if (!Object.hasOwn(row, part)) row[part] = Object.create(null);
    const next = row[part];
    if (!asRecord(next)) return false;
    row = next;
  }
  const last = path[path.length - 1];
  if (Object.hasOwn(row, last)) return false;
  row[last] = value;
  return true;
}

function urlEncoded(text: string): RecordData | undefined {
  const result: RecordData = Object.create(null);
  const pairs = text.split('&', MAX_KEYS + 1);
  if (pairs.length > MAX_KEYS) return;
  const decode = (s: string) => decodeURIComponent(s.replace(/\+/g, ' '));
  for (const pair of pairs) {
    const equals = pair.indexOf('=');
    if (equals < 1 || !put(result, decode(pair.slice(0, equals)), decode(pair.slice(equals + 1)))) return;
  }
  return result;
}

/** Narrow multipart subset. A filename, an unknown header, binary data or
 * incomplete framing invalidates the entire diagnostic, never just a part. */
function multipart(text: string, boundary: string | null): RecordData | undefined {
  if (!boundary || !/^[A-Za-z0-9'()+_,./:=?-]{1,70}$/.test(boundary)) return;
  const delimiter = '--' + boundary;
  if (!text.startsWith(delimiter + '\r\n')) return;
  const parts = text.slice(delimiter.length).split('\r\n' + delimiter, MAX_KEYS + 2);
  const closing = parts.pop();
  if (parts.length > MAX_KEYS || (closing !== '--' && closing !== '--\r\n')) return;
  const row: RecordData = Object.create(null);
  for (const part of parts) {
    const split = part.indexOf('\r\n\r\n');
    if (!part.startsWith('\r\n') || split < 2 || split > 1024) return;
    const headers = part.slice(2, split).split('\r\n');
    const match = /^content-disposition:[ \t]*form-data[ \t]*;[ \t]*name="([^"\\\r\n]+)"[ \t]*$/i.exec(
      headers[0],
    );
    if (
      !match ||
      headers.length > 2 ||
      (headers.length === 2 &&
        !/^content-type:[ \t]*text\/plain(?:[ \t]*;[ \t]*charset=(?:"utf-?8"|utf-?8))?[ \t]*$/i.test(
          headers[1],
        ))
    )
      return;
    const value = part.slice(split + 4);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value) || !put(row, match[1], value)) return;
  }
  return row;
}

function decodeBody(body: Buffer | string, header: string): RecordData | undefined {
  if (body.length > MAX_BYTES || header.length > 512 || /[\r\n]/.test(header)) return;
  const mime = new MIMEType(header);
  const charset = mime.params.get('charset');
  if ((charset !== null && !UTF8.test(charset)) || (header.match(/;\s*charset\s*=/gi)?.length ?? 0) > 1) return;
  if (typeof body === 'string' && Buffer.byteLength(body, 'utf8') > MAX_BYTES) return;
  const text = typeof body === 'string' ? body : new TextDecoder('utf-8', { fatal: true }).decode(body);
  if (!text || invalidText.test(text)) return;
  if (/^application\/(?:[\w.+-]+\+)?json$/.test(mime.essence)) return jsonInput(text.replace(/^\uFEFF/, ''));
  if (mime.essence === 'application/x-www-form-urlencoded') return urlEncoded(text);
  if (mime.essence === 'multipart/form-data' && header.match(/;\s*boundary\s*=/gi)?.length === 1) {
    return multipart(text, mime.params.get('boundary'));
  }
  return undefined;
}

const wrapper =
  /^(?:variables|input|data|payload|params|record|entity|attributes|fields|values|form data|args|body|item|object|model)$/;
const transport = /^(?:id|type|method|action|submit|locale|version|operation name|client mutation id)$/;

function singleSubject(input: RecordData, rules: FieldRule[]): boolean {
  let remaining = MAX_KEYS;
  function visit(row: RecordData, depth: number): boolean {
    if (depth > MAX_DEPTH) return false;
    let subjects = 0;
    for (const [key, value] of Object.entries(row)) {
      if (--remaining < 0) return false;
      if (!asRecord(value)) continue;
      const label = columnName(key);
      if (!wrapper.test(label) && ignoredPath([key])) continue;
      const component =
        /^(?:address|adresse|location|coordinates|coordonnees)$/.test(label) ||
        rules.some((rule) => rule.aliases.has(label));
      if (!component && ++subjects > 1) return false;
      if (!visit(value, depth + 1)) return false;
    }
    return true;
  }
  return visit(input, 0);
}

/** Never pick a convenient matching row out of a batch or merge two candidate
 * payloads. Ordinary nested fields (e.g. an address) remain on the same row. */
function oneRecord(input: RecordData, rules: FieldRule[]): RecordData | undefined {
  let row = input;
  for (let depth = 0; depth <= MAX_DEPTH; ++depth) {
    const entries = Object.entries(row);
    const nested = entries.filter(([, value]) => asRecord(value));
    const envelopes = nested.filter(([key]) => wrapper.test(columnName(key)));
    if (envelopes.length > 1) return;
    if (!envelopes.length) return singleSubject(row, rules) ? row : undefined;
    const [key, next] = envelopes[0];
    if (
      !asRecord(next) ||
      entries.some(
        ([name, value]) =>
          name !== key && (asRecord(value) || !(transport.test(columnName(name)) || ignoredPath([name]))),
      )
    )
      return;
    row = next;
  }
  return undefined;
}

/** In-memory diagnostic only. A submission is never an independent read. */
export function compareSubmission(
  body: Buffer | string | null,
  contentType: string,
  fields: ExpectedField[],
  token: string,
): FieldResult[] | undefined {
  if (
    !body ||
    !fields.length ||
    fields.length > 64 ||
    new Set(fields.map((f) => f.key)).size !== fields.length ||
    fields.some(
      (f) =>
        !localKey.test(f.key) ||
        f.value.length > 16384 ||
        f.aliases.length > 256 ||
        (f.displayValues?.length ?? 0) > 32 ||
        f.displayValues?.some((v) => v.length > 4096),
    )
  )
    return;
  let input: RecordData | undefined;
  try {
    input = decodeBody(body, contentType);
  } catch {
    // Malformed encodings, JSON and GraphQL are not evidence of a bad value.
    return;
  }
  if (!input) return;
  const rules = fields.map(ruleFor);
  const target = oneRecord(input, rules);
  if (!target) return;
  const row = readRow(target, readContext(rules));
  if (!row) return;
  const tag =
    /^[a-z0-9]{6,96}$/i.test(token) && fields.some((f) => carries(f.value, token.toLowerCase()))
      ? token.toLowerCase()
      : '';
  const result = checkRow(row, rules, false, tag);
  if ((!result.marker && !result.distinctive) || result.checks.every((c) => c === 'unobserved')) return;
  return fields.map(({ key, kind }, i) => {
    const state = result.checks[i];
    return { key, kind, state: state === 'unobserved' ? 'hidden' : state };
  });
}

/** Keep only field states shared by every submission. Never cherry-pick the
 * last successful parse or copy arbitrary request properties into a report. */
export function combineSubmissions(values: Array<FieldResult[] | undefined>): FieldResult[] | undefined {
  const first = values[0];
  if (!first?.length || first.length > 64 || values.length > 64 || first.some((f) => !localKey.test(f.key)))
    return;
  const combined = first.map(({ key, kind, state }) => ({ key, kind, state }));
  for (const fields of values) {
    if (!fields || fields.length !== first.length) return;
    const byKey = new Map(fields.map((field) => [field.key, field]));
    if (byKey.size !== fields.length) return;
    for (const field of combined) {
      const other = byKey.get(field.key);
      if (!other || field.kind !== other.kind) return;
      if (other.state !== field.state) field.state = 'hidden';
    }
  }
  return combined.some((field) => field.state !== 'hidden') ? combined : undefined;
}
