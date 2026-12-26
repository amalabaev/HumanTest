import { collectionPath } from './paths';
import type { Collector } from './types';

type ObjectData = Record<string, unknown>;
function object(value: unknown): value is ObjectData {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
/** Follow a single in-document schema reference. No remote documents, file
 * paths, auth material, example requests or server addresses are consumed. */
function schemaOf(root: ObjectData, node: unknown) {
  if (!object(node)) return;
  const ref = node.$ref;
  if (!ref) return node;
  if (typeof ref !== 'string' || Object.keys(node).length !== 1) return;
  const match = /^#\/(components\/schemas|definitions)\/([a-zA-Z][\w.-]{0,100})$/.exec(ref);
  if (!match) return;
  const entries =
    match[1] === 'definitions'
      ? root.definitions
      : object(root.components)
        ? root.components.schemas
        : undefined;
  if (!object(entries) || !Object.hasOwn(entries, match[2])) return;
  const value = entries[match[2]];
  if (object(value) && !value.$ref) return value;
}
function collectionResponse(root: ObjectData, response: unknown) {
  if (!object(response) || response.$ref) return false;
  let schema = schemaOf(root, response.schema);
  if (object(response.content)) {
    const json = response.content['application/json'];
    if (object(json)) schema = schemaOf(root, json.schema);
  }
  if (!schema) return false;
  if (schema.type === 'array') return true;
  if (!object(schema.properties)) return false;
  for (const name of ['data', 'items', 'results', 'records', 'rows', 'entries', 'nodes', 'content', 'value']) {
    if (schemaOf(root, schema.properties[name])?.type === 'array') return true;
  }
  return false;
}
function automatic(objectValue: ObjectData) {
  if (
    objectValue.security !== undefined &&
    (!Array.isArray(objectValue.security) || objectValue.security.length)
  )
    return false;
  if (
    objectValue.parameters !== undefined &&
    (!Array.isArray(objectValue.parameters) ||
      objectValue.parameters.some((p) => !object(p) || p.$ref || p.required || p.in !== 'query'))
  )
    return false;
  return true;
}
function prefix(root: ObjectData) {
  if (root.host !== undefined || root.schemes !== undefined) return;
  if (root.swagger === '2.0' && root.openapi === undefined && root.servers === undefined) {
    return typeof root.basePath === 'string' ? root.basePath : root.basePath === undefined ? '' : undefined;
  }
  if (
    root.swagger !== undefined ||
    typeof root.openapi !== 'string' ||
    !/^3\.\d+\.\d+$/.test(root.openapi) ||
    root.basePath !== undefined
  )
    return;
  if (root.servers === undefined) return '';
  if (!Array.isArray(root.servers) || root.servers.length !== 1 || !object(root.servers[0])) return;
  return typeof root.servers[0].url === 'string' ? root.servers[0].url : undefined;
}
const writeVerbs =
  /\b(?:delete|destroy|revoke|commit|purge|sync|synchroni[sz]e|reset|send|submit|remove|clear|update|post|patch|approve|upload|download|create|import|export|trigger|activate|deactivate|notify|rotate|renew|rebuild|publish|restore|invalidate|insert|flush|run|dispatch|register)\b/i;
function safeGet(op: ObjectData) {
  if (op.operationId === undefined) return true;
  if (typeof op.operationId !== 'string' || op.operationId.length > 180) return false;
  const words = op.operationId
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_\W]+/g, ' ');
  return !writeVerbs.test(words);
}
/** Treat an API description as a low-cost source hint. It never selects a
 * host, and the runner still requires the current form's own write resource. */
export function inspectOpenApi(source: string, root: ObjectData, c: Collector) {
  const base = prefix(root);
  if (
    base === undefined ||
    !/^(?:\/(?:api|rest|v[0-9]{1,2}|api\/v[0-9]{1,2}))?\/?$/.test(base) ||
    !object(root.paths) ||
    !automatic(root)
  )
    return;
  let remaining = 360;
  for (const [path, item] of Object.entries(root.paths)) {
    if (--remaining < 0) {
      c.incomplete();
      return;
    }
    if (
      !path.startsWith('/') ||
      !object(item) ||
      item.servers !== undefined ||
      item.$ref !== undefined ||
      !automatic(item)
    )
      continue;
    const url = base.replace(/\/$/, '') + path;
    if (!collectionPath(url)) continue;
    const op = item.get;
    if (
      !object(op) ||
      op.servers !== undefined ||
      op.$ref !== undefined ||
      op.requestBody !== undefined ||
      op.deprecated ||
      !automatic(op) ||
      !safeGet(op) ||
      !object(op.responses)
    )
      continue;
    if (!collectionResponse(root, op.responses['200'])) continue;
    const start = source.indexOf(JSON.stringify(path), Math.max(0, source.indexOf('"paths"')));
    const line = start < 0 ? 1 : source.slice(0, start).split('\n').length;
    c.add('reads', url, line, 89, 'openapi.GET');
  }
}
