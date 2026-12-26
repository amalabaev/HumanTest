import { collectionPath } from '../discovery/paths';
import { localUrl, readAllowed, writeAllowed, resourcePath as basePath } from '../core/rules';
import { asRecord } from './json';

interface Destinations {
  collection?: string;
  detail?: string;
}
type Relation = 'collection' | 'self';

/** An explicit list alias can advertise children of its parent collection. */
export function collectionParent(url: URL) {
  const path = url.pathname.replace(/\/$/, '').replace(/\.json$/i, '');
  const parent = path.replace(/\/(?:all|index|list)$/i, '');
  return parent && parent !== path && collectionPath(parent) && collectionPath(path) ? parent : path;
}
function relatedCollection(base: string, url: URL) {
  return !!base && collectionPath(base) && collectionPath(url.pathname) && basePath(url.pathname) === base;
}
/** Only an explicit origin-relative collection of the current write may be
 * used when the document advertises an API link on the form itself. */
export function declaredCollection(write: URL, path: string) {
  if (!collectionPath(path) || !readAllowed(write) || !writeAllowed(write) || write.search) return;
  const url = new URL(path, write);
  if (
    url.origin === write.origin &&
    readAllowed(url) &&
    writeAllowed(url) &&
    relatedCollection(basePath(write.pathname), url)
  )
    return url;
}

/** Read a small explicit subset of collection and self relations from a
 * successful HTTP creation. An arbitrary data URL, a foreign resource, an
 * unrecognized verb, an ID alone or a URI template never cause a request. */
export function creationLinks(
  write: URL,
  headers: Record<string, string>,
  body: unknown,
  ids: string[],
): Destinations {
  const base = basePath(write.pathname);
  if (!base || !collectionPath(base) || !readAllowed(write) || !writeAllowed(write)) return {};
  const destinations: Record<Relation, Set<string>> = { collection: new Set(), self: new Set() };
  const invalid = new Set<Relation>();
  function collect(rel: unknown, value: unknown) {
    if (rel !== 'collection' && rel !== 'self') return;
    if (asRecord(value)) {
      if (
        value.templated ||
        value.anchor ||
        (value.method && value.method !== 'GET') ||
        (value.url !== undefined && value.url !== value.href)
      ) {
        invalid.add(rel);
        return;
      }
      value = value.href;
    }
    if (
      typeof value !== 'string' ||
      value.length > 450 ||
      !/^(?:\/(?!\/)|https?:\/\/)/i.test(value) ||
      /[\\%\s?#{}\u0000-\u001f]|(?:^|\/)\.{1,2}(?:\/|$)/u.test(value)
    ) {
      invalid.add(rel);
      return;
    }
    try {
      const u = localUrl(value, write.href);
      if (u.origin !== write.origin || !readAllowed(u) || !writeAllowed(u)) {
        invalid.add(rel);
        return;
      }
      if (rel === 'collection') {
        if (!relatedCollection(base, u)) {
          invalid.add(rel);
          return;
        }
      } else {
        const leaf = u.pathname.replace(/\/$/, '').replace(/\.json$/i, '');
        if (ids.length !== 1 || !/^[A-Za-z0-9_-]{1,80}$/.test(ids[0]) || leaf !== base + '/' + ids[0]) {
          invalid.add(rel);
          return;
        }
      }
      destinations[rel].add(u.href);
    } catch {
      invalid.add(rel);
    }
  }
  const header = headers.link;
  if (header && header.length <= 4096) {
    const entries = header.split(/,\s*(?=<)/);
    if (entries.length <= 12)
      for (const entry of entries) {
        const parts = /^\s*<([^<>]+)>\s*;\s*rel\s*=\s*(?:"(self|collection)"|(self|collection))\s*$/i.exec(
          entry,
        );
        if (parts) collect((parts[2] || parts[3]).toLowerCase(), parts[1]);
      }
  }
  if (asRecord(body)) {
    // A JSON:API creation response can advertise the created resource in
    // data.links. Bind that exact entity, never an included relationship.
    const data = body.data;
    const nested =
      !Object.hasOwn(body, 'id') &&
      !Object.hasOwn(body, '_id') &&
      asRecord(data) &&
      ids.length === 1 &&
      typeof data.type === 'string' &&
      data.type === base.split('/').at(-1) &&
      typeof data.id === 'string' &&
      data.id === ids[0] &&
      asRecord(data.links)
        ? data.links
        : undefined;
    for (const links of [body._links, body.links, nested]) {
      if (asRecord(links)) {
        for (const relation of ['collection', 'self'] as const)
          if (Object.hasOwn(links, relation)) collect(relation, links[relation]);
      } else if (Array.isArray(links) && links.length <= 12) {
        for (const node of links) if (asRecord(node)) collect(node.rel, node);
      }
    }
  }
  const one = (rel: Relation) =>
    !invalid.has(rel) && destinations[rel].size === 1 ? [...destinations[rel]][0] : undefined;
  return { collection: one('collection'), detail: one('self') };
}
