import type { GraphField, Operation } from '../runner/graphql';
import { asRecord, extractJson, looksRejected, pagePartial } from './json';
import type { ReadSample, RecordData } from './types';

type Path = GraphField[];
type Source = { key: string; headers?: Record<string, string>; partial?: boolean };
const MAX_BRANCHES = 16;
const MAX_ROWS = 1000;
const writeVerb = /^(?:create|add|insert|put|store|save|new|upsert|submit)$/;
const readVerb = /^(?:list|get|all|query|fetch|load)$/;
const context = /^(?:workspace|viewer|me|project|organization|team|tenant|account|shop|catalog|dashboard)$/i;
const collection = /^(?:nodes|edges|rows|records|results|items|data)$/;
const identifier = /^(?:_?id|uuid|uid|pk|guid|recordId|objectId|documentId)$/i;

/** Match whole schema words. A response alias, operation name, submitted
 * variable, or a coincidentally equal identifier cannot establish a link. */
function resource(key: string, write: boolean): string {
  const parts = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase()
    .split(/_+/)
    .filter(Boolean);
  if (write) {
    if (writeVerb.test(parts[0])) parts.shift();
    else if (writeVerb.test(parts.at(-1) ?? '')) parts.pop();
    else return '';
    if (/^(?:one|many)$/.test(parts[0])) parts.shift();
  } else {
    if (readVerb.test(parts[0])) parts.shift();
    if (parts.at(-1) === 'connection') parts.pop();
  }
  if (parts.at(-1) === 'one') parts.pop();
  return parts.join('');
}

function sameResource(a: string, b: string): boolean {
  const plural = (word: string) =>
    /[^aeiou]y$/.test(word)
      ? word.slice(0, -1) + 'ies'
      : /(?:s|x|z|ch|sh)$/.test(word)
        ? word + 'es'
        : word + 's';
  return a.length > 1 && b.length > 1 && (a === b || plural(a) === b || plural(b) === a);
}

function branches(query: Operation, writes: Operation[]): Path[] {
  if (query.type !== 'query' || !query.paths?.length || writes.length > MAX_BRANCHES) return [];
  // IDs handed to the matcher are shared by a trial. Abstain if they could
  // come from a different mutation resource in the same request or trial.
  let target = '';
  for (const write of writes) {
    if (write.type !== 'mutation' || !write.roots.length) return [];
    for (const root of write.roots) {
      if (root === '__typename') continue;
      const name = resource(root, true);
      if (!name || (target && !sameResource(target, name))) return [];
      target = name;
    }
  }
  if (writes.length && !target) return [];
  const found: Path[] = [];
  let remaining = MAX_BRANCHES;
  function collect(fields: GraphField[], prefix: Path) {
    for (const field of fields) {
      if (!field.fields.length) continue;
      if (--remaining < 0) return;
      const path = [...prefix, field];
      // Only cross known singleton scopes. In favorites { items { ... } }
      // "items" may just be the pagination wrapper of favorites.
      if (context.test(field.name)) collect(field.fields, path);
      if (!target || sameResource(resource(field.name, false), target)) found.push(path);
    }
  }
  collect(query.paths, []);
  if (remaining < 0) return [];
  if (!target || found.length < 2) return found;
  const direct = found.filter((path) => path.length === 1);
  if (direct.length) return direct;
  // Two workspaces with different aliases may have unrelated local IDs.
  const parents = new Set(found.map((path) => JSON.stringify(path.slice(0, -1).map((f) => f.response))));
  return parents.size === 1 ? found : [];
}

export function relatedGraph(query: Operation, writes: Operation[]): boolean {
  return writes.length > 0 && branches(query, writes).length > 0;
}

function own(row: RecordData, field: GraphField): unknown {
  return Object.getOwnPropertyDescriptor(row, field.response)?.value;
}

/** A mutation can supply one correlation ID, never a read sample. Follow
 * explicit creation envelopes only. Neither an alias named "id" for another
 * field nor the ID of a nested owner represents the created entity. */
export function graphReplyIds(value: unknown, mutation: Operation): string[] {
  if (mutation.type !== 'mutation' || !asRecord(value) || !asRecord(value.data) || looksRejected(value))
    return [];
  const roots = mutation.paths.filter((f) => f.name !== '__typename');
  if (roots.length !== 1) return [];
  const target = resource(roots[0].name, true);
  if (!target) return [];
  let field = roots[0],
    row = value.data;
  for (let depth = 0; depth < 5; depth++) {
    const data = own(row, field);
    if (!asRecord(data) || looksRejected(data)) return [];
    const ids = new Set<string>();
    const children: GraphField[] = [];
    for (const child of field.fields) {
      const raw = own(data, child);
      if (looksRejected({ [child.name]: raw })) return [];
      if (child.fields.length) {
        if (
          /^(?:node|record|entity|payload|result|created|data|resource)$/i.test(child.name) ||
          sameResource(child.name.replaceAll('_', '').toLowerCase(), target)
        )
          children.push(child);
        continue;
      }
      if (!identifier.test(child.name) || raw == null) continue;
      if (
        (typeof raw !== 'string' && !Number.isSafeInteger(raw)) ||
        !String(raw).trim() ||
        String(raw).length > 100
      )
        return [];
      ids.add(String(raw));
    }
    if (ids.size) return ids.size === 1 && children.length === 0 ? [...ids] : [];
    if (children.length !== 1) return [];
    field = children[0];
    row = data;
  }
  return [];
}

/**
 * Follow only fields selected by this query. Use the same response path for
 * initial and linked reads, including aliases. Keep canonical schema names in
 * rows, and let the common JSON extractor scrub values and assess pagination.
 * An empty writes array is reserved for the unlinked initial snapshot.
 */
export function graphSamples(
  value: unknown,
  info: Source,
  query: Operation,
  writes: Operation[],
): ReadSample[] {
  if (!asRecord(value) || !asRecord(value.data) || looksRejected(value)) return [];
  const sources = branches(query, writes);
  const samples: ReadSample[] = [];
  const limited = !!info.partial || value.hasNext === true;
  let attempts = 0;

  function sample(
    path: Path,
    rows: unknown[],
    parent: RecordData,
    siblings: GraphField[],
    shape: ReadSample['shape'],
  ) {
    if (++attempts > MAX_BRANCHES) return;
    let remaining = 48_000;
    const field = path.at(-1)!;
    let partial = limited || path.some((f) => f.partial);
    function project(row: unknown, fields: GraphField[], depth = 0): RecordData | null {
      if (!asRecord(row) || remaining < 0) return null;
      if (depth > 7 || fields.length > 80) {
        partial = true;
        return null;
      }
      const record: RecordData = Object.create(null);
      for (const column of fields) {
        if (--remaining < 0) return null;
        const raw = own(row, column);
        if (raw === undefined || Array.isArray(raw)) continue;
        // A second entity nested in a row cannot supply the row's identity
        // or complete its missing fields. Plain structured values are fine.
        if (asRecord(raw) && (!column.fields.length || column.fields.some((f) => identifier.test(f.name))))
          continue;
        if (column.fields.length && raw !== null && !asRecord(raw)) continue;
        const item = asRecord(raw) ? project(raw, column.fields, depth + 1) : raw;
        if (Object.hasOwn(record, column.name) && record[column.name] !== item) return null;
        record[column.name] = item;
        partial ||= column.partial;
      }
      return record;
    }

    // Keep sibling page indicators as metadata, never as records. In
    // particular an outer workspace ID must not hide its items collection.
    const metadata = siblings.filter(
      (f) => /^(?:page_?info|pagination)$/i.test(f.name) || (!f.fields.length && !f.partial),
    );
    const meta = project(parent, metadata);
    if (!meta) partial = true;
    const edge = path.at(-2)?.name === 'edges' && field.name === 'node';
    const records = rows
      .slice(0, MAX_ROWS + 1)
      .map((row) => project(edge && asRecord(row) ? own(row, field) : row, field.fields));
    if (remaining < 0) return;
    const [clean] = extractJson(records, {
      source: 'graphql',
      key: '',
      headers: info.headers,
      partial,
      linked: writes.length > 0,
    });
    if (!clean || clean.shape !== 'collection') return;
    if (meta && pagePartial(meta, clean.records.length)) clean.partial = true;
    const key = JSON.stringify([info.key, ['data', ...path.map((f) => f.response)], shape]);
    samples.push({ ...clean, key, shape, hints: ['data', ...path.map((f) => f.name)] });
  }

  for (const path of sources) {
    let parent: unknown = value.data,
      siblings = query.paths;
    for (const field of path.slice(0, -1)) {
      if (!asRecord(parent) || looksRejected(parent)) {
        parent = null;
        break;
      }
      parent = own(parent, field);
      siblings = field.fields;
    }
    if (!asRecord(parent) || looksRejected(parent)) continue;
    const field = path.at(-1)!;
    const data = own(parent, field);
    if (Array.isArray(data)) {
      sample(path, data, parent, siblings, 'collection');
    } else if (asRecord(data) && !looksRejected(data)) {
      // A row with an ID can itself contain other lists. Only expand an
      // explicitly selected collection wrapper on an envelope.
      const entity = field.fields.some((f) => identifier.test(f.name) && own(data, f) != null);
      const lists =
        entity || context.test(field.name)
          ? []
          : field.fields.filter((f) => f.fields.length && collection.test(f.name));
      if (!lists.length) sample(path, [data], parent, siblings, 'detail');
      for (const list of lists) {
        const rows = own(data, list);
        if (!Array.isArray(rows)) continue;
        const projection = [...path, list];
        if (list.name === 'edges') {
          const nodes = list.fields.filter((f) => f.name === 'node' && f.fields.length);
          if (nodes.length !== 1) continue;
          projection.push(nodes[0]);
        }
        sample(projection, rows, data, field.fields, 'collection');
      }
    }
  }
  return attempts > MAX_BRANCHES ? [] : samples;
}
