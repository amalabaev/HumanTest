import { localUrl, readAllowed } from '../core/rules';
import { asRecord } from './json';
import type { ReadSample } from './types';

/** Most app responses wrap the real collection in one envelope. Explicit
 * companion lists (suggestions, drafts, included resources) can echo the very
 * same inputs and even reuse their identifiers. They cannot establish a save. */
const auxiliary =
  /^(?:drafts?|pending|queue|queued|uncommitted|staging|temporary|temp|included|related|favorites?|favourites?|suggestions?|recent|autocomplete|predictions?|recommendations?|preview|history|notifications?|selections?|selected|cache|cached|echo|debug|tracking|analytics|changes|events|logs?|facets?|options|errors?|frequent|filters?)$/i;
const wrappers =
  /^(?:_embedded|data|records?|results?|items?|values?|entries|list|content|docs?|rows?|nodes?|edges|objects?|resources?|collection|payload|response|body|hydra:member)$/i;
const segment = (name: string) =>
  name.toLowerCase().replace(/[._-]/g, '').replace(/ies$/, 'y').replace(/s$/, '');
function resourceName(url: URL) {
  const parts = url.pathname
    .replace(/\.json$/i, '')
    .split('/')
    .filter(Boolean);
  if (/^(?:new|all|index|list|feed|create|save)$/i.test(parts.at(-1) || '')) parts.pop();
  return parts.at(-1) || '';
}
export function bindRest(samples: ReadSample[], url: URL) {
  const resource = resourceName(url);
  const collections = samples.filter((s) => s.shape === 'collection');
  const specific = (s: ReadSample) => s.hints?.some((h) => segment(h) === segment(resource));
  const hasExact = collections.some(specific);
  const generic = (s: ReadSample) => !!s.hints?.length && s.hints.every((k) => wrappers.test(k));
  const hasGeneral = collections.some(generic);
  for (const sample of samples) {
    const path = sample.hints ?? [];
    const otherBranch =
      collections.length > 1 &&
      sample.shape === 'collection' &&
      (hasExact ? !specific(sample) : hasGeneral ? !generic(sample) : true);
    const secondary =
      path.some((k) => auxiliary.test(k) && segment(k) !== segment(resource)) ||
      (path[0] === '_embedded' && !specific(sample) && !generic(sample)) ||
      (!sample.linked && auxiliary.test(resource));
    if (secondary || otherBranch) {
      sample.linked = false;
      sample.partial = true;
      sample.auxiliary = true;
    }
  }
  return samples;
}

/** HAL can identify a row solely by a self link. Use only an observed direct
 * child of this collection. Keep its identity distinct from a returned database
 * ID and never follow the link or expose the URL in a record. */
export function attachHalIdentities(sample: ReadSample, raw: unknown[], base: URL): boolean {
  if (raw.length !== sample.records.length || sample.hints?.length !== 2) return false;
  const prefix = base.pathname.replace(/\/$/, '') + '/';
  const keys = new Set<string>();
  let explicit = 0;
  for (const [index, row] of raw.entries()) {
    if (!asRecord(row)) return false;
    const record = sample.records[index];
    const ids = Object.keys(record).filter((key) => /^(?:_?id|uuid|uid|guid|pk)$/i.test(key));
    if (ids.length > 1) return false;
    if (ids.length) explicit++;
    const link = asRecord(row._links) ? row._links.self : undefined;
    if (link === undefined && ids.length) continue;
    if (
      !asRecord(link) ||
      link.templated ||
      typeof link.href !== 'string' ||
      (link.url != null && link.href !== link.url) ||
      /^\/\/|[?#%\\{}]|(?:^|\/)\.\.(?:$|\/)/.test(link.href)
    )
      return false;
    let self: URL;
    try {
      self = localUrl(link.href, base.href);
    } catch {
      return false;
    }
    if (self.origin !== base.origin || !self.pathname.startsWith(prefix) || !readAllowed(self)) return false;
    const segment = self.pathname.slice(prefix.length);
    if (
      !/^[a-zA-Z0-9_-]{1,100}$/.test(segment) ||
      keys.has(segment) ||
      (ids.length && String(record[ids[0]]) !== segment)
    )
      return false;
    keys.add(segment);
  }
  if (explicit) return explicit === raw.length;
  if (keys.size !== raw.length) return false;
  const identities = [...keys];
  sample.records = sample.records.map((row, i) => ({ ...row, __recordId: 'hal:' + identities[i] }));
  return true;
}
