import type { Page, Request, Response } from 'playwright';
import type { Signals, ReadOrigin, FieldResult } from '../core/types';
import type { ExpectedField } from '../form/types';
import { combineSubmissions, compareSubmission } from '../evidence/wire';
import { graphSamples, relatedGraph, graphReplyIds } from '../evidence/graphql';
import { bare, collectionOf, hasFilters, readAllowed, stem } from '../core/rules';
import type { ReadSample } from '../evidence/types';
import { extractJson, idsFromReply, looksRejected, MAX_BODY, parseBody } from '../evidence/json';
import type { Guard } from './guard';
import { graphOperation, type Operation } from './graphql';
import { creationLinks, declaredCollection } from '../evidence/created-links';
import { collectionPath } from '../discovery/paths';
import { MAX_PROJECT_READS } from '../discovery/types';

export interface ReadTarget {
  key: string;
  /** Never printed. Only URLs already checked against the user-selected app. */
  url: string;
  origin: ReadOrigin;
  channel: 'graphql' | 'rest' | 'html';
  partial: boolean;
  linked: boolean;
  priority: number;
  /** Only an actual GraphQL read seen on the isolated page. */
  payload?: Buffer;
  query?: Operation;
  operations?: Operation[];
  replyIds?: string[];
  /** Direct self relation advertised by the unique matched collection row. */
  rowLink?: true;
}
interface Mutation {
  httpError?: number;
  url: URL;
  emptyAck?: boolean;
  graph?: Operation;
  success: boolean | null;
  id: string[];
  location?: string;
  documentRedirect?: boolean;
  collection?: string;
  failed: boolean;
}
interface Observed {
  url: URL;
  op?: Operation;
  before: boolean;
  payload?: Buffer;
  collection: boolean;
  json: boolean;
  navigation: boolean;
  backlink?: boolean;
}

function selectGraph(request: Request) {
  if (request.method() !== 'POST') return;
  const body = request.postDataBuffer();
  if (!body || body.length > 64_000) return;
  const parsed = graphOperation(body);
  return parsed.type === 'other' ? undefined : parsed;
}
function targetKey(url: string, payload?: Buffer) {
  return payload ? 'gql|' + url + '|' + payload.toString('utf8') : 'get|' + url;
}
function isJson(ct: string) {
  return /(?:^|[+/])json(?:\s*;|$)|^text\/plain/i.test(ct);
}
function docType(ct: string) {
  return /^(?:text\/html|application\/xhtml\+xml)/i.test(ct);
}
function writeResource(a: URL, b: URL) {
  const left = stem(a),
    right = stem(b);
  // "/api/add" does not turn every list under "/api" into an
  // authoritative view of the created object. Unrelated prefilled choices
  // (e.g. categories) must never contradict a verified record.
  const resource = left.slice(a.origin.length);
  if (
    !resource ||
    /^(?:\/(?:api|api-v\d{1,2}|rest|v\d{1,2}|rpc|public|gateway|backend|service|services|web|app|data|server|db|graphql|actions?|commands?))+$/i.test(
      resource,
    )
  )
    return a.origin === b.origin && a.pathname === b.pathname;
  return left === right || (left.length > a.origin.length + 1 && right.startsWith(left + '/'));
}

/** Only an established local collection may be checked after a dropped
 * reply or server error. For action URLs rely on a previously declared or
 * observed read. Never follow relations from an unsuccessful response. */
function canReadAfterFailure(m: Mutation) {
  if (!m.failed || m.graph || m.url.search || (m.httpError && m.httpError < 500)) return false;
  const parent = m.url.pathname.replace(/\/(?:add|create|store|insert|submit|save)\/?$/i, '');
  return collectionPath(parent);
}

async function jsonResponse(response: Response): Promise<unknown> {
  const headers = response.headers();
  if (!isJson(headers['content-type'] || '') || Number(headers['content-length']) > MAX_BODY) return null;
  if (response.status() === 204 || response.status() === 304) return null;
  return parseBody(await response.body());
}

const MAX_SEEN = 26;
const MAX_READ_TARGETS = 7;
export class Journal {
  private records = new Map<string, Observed>();
  private writes = new Map<Request, Mutation>();
  private requestsBefore = new WeakSet<Request>();
  private tasks = new Set<Promise<void>>();
  private observedQueries = 0;
  private bound?: Page;
  private active = false;
  private intent?: { fields: ExpectedField[]; token: string };
  private sent: Array<FieldResult[] | undefined> = [];
  private submitted = 0;
  private beforeBytes = 0;
  private gate: Guard;
  private hints: string[];
  private declared?: string;
  readonly baseline = new Map<string, ReadSample>();
  readAttempts = 0;
  lastMutationAt = 0;
  lastNavigationAt = 0;
  lastInitialAt = 0;
  /** Accepted for later processing, so use the full observation window. */
  deferred = false;
  constructor(gate: Guard, projectReads: string[] = []) {
    this.gate = gate;
    this.hints = projectReads.slice(0, MAX_PROJECT_READS).filter(collectionPath);
  }
  get primary() {
    return this.gate.scope.page;
  }
  get detailIntent() {
    const s = this.signals;
    if (s.writes !== 1 || s.accepted !== 1 || s.blocked || s.failed || s.rejected) return;
    return this.intent;
  }
  carriesAddress(url: URL) {
    return this.gate.carriesAddress(url);
  }
  declareList(path: string) {
    if (!this.active) this.declared = path;
  }
  get hasList() {
    return [...this.records.values()].some((r) => r.collection);
  }
  visited(url: string) {
    return this.records.has(targetKey(url));
  }
  combineList(other: Journal, markup: ReadSample[]) {
    if (this.active || this.primary !== other.primary) return;
    for (const [key, rec] of other.records) {
      if (
        !rec.before ||
        !(rec.navigation || rec.collection) ||
        !this.gate.scope.resolve(rec.url.href) ||
        this.records.has(key) ||
        this.records.size >= MAX_SEEN
      )
        continue;
      if (rec.navigation && other.hasList && !markup.length) continue;
      this.records.set(key, {
        ...rec,
        backlink: true,
        collection: rec.collection || (rec.navigation && markup.length > 0),
      });
      if (rec.navigation) this.remember(markup.map((s) => ({ ...s, key: key + '|' + s.key })));
    }
    this.remember([...other.baseline.values()]);
  }
  get pending() {
    return [...this.writes.values()].some((m) => m.success === null && !m.failed);
  }
  get replyIds() {
    return [...new Set([...this.writes.values()].flatMap((m) => m.id))];
  }
  get writeCount() {
    return this.writes.size;
  }
  get hasRelatedWrite() {
    return this.writes.size > 0;
  }
  get transmission() {
    return combineSubmissions(this.sent);
  }
  get signals(): Signals {
    const entries = [...this.writes.values()];
    const httpErrors = entries.flatMap((e) => (e.httpError ? [e.httpError] : []));
    return {
      submissions: this.submitted,
      writes: entries.length,
      accepted: entries.filter((x) => x.success === true).length,
      rejected: entries.filter((x) => x.success === false).length,
      failed: entries.filter((x) => x.failed).length,
      ...(httpErrors.length ? { httpErrors } : {}),
      readAttempts: this.readAttempts,
      blocked: this.gate.blocked,
    };
  }

  async install(page: Page) {
    this.bound = page;
    this.gate.onWrite = (req) => {
      const url = this.gate.scope.resolve(req.url());
      if (!url) return;
      this.lastMutationAt = Date.now();
      this.writes.set(req, { url, graph: selectGraph(req), success: null, id: [], failed: false });
      if (this.intent) {
        try {
          this.sent.push(
            compareSubmission(
              req.postDataBuffer(),
              req.headers()['content-type'] || '',
              this.intent.fields,
              this.intent.token,
            ),
          );
        } catch {
          this.sent.push(undefined);
        }
      }
    };
    page.on('request', (r) => {
      if (!this.active) this.requestsBefore.add(r);
    });
    page.on('requestfailed', (r) => {
      const m = this.writes.get(r);
      // Chromium may discard an unconsumed fetch after a completed 204
      // response. A 204 is bodyless. We still require independent evidence.
      if (m?.emptyAck && r.failure()?.errorText === 'net::ERR_ABORTED') return;
      if (m) {
        m.failed = true;
        this.lastMutationAt = Date.now();
      }
    });
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) this.lastNavigationAt = Date.now();
    });
    page.on('response', (r) => {
      const task = this.handle(r)
        .catch(() => {})
        .finally(() => {
          this.tasks.delete(task);
        });
      this.tasks.add(task);
    });
    await page.exposeBinding('__htSubmitSignal', ({ frame }) => {
      if (this.active && frame === page.mainFrame()) this.submitted = Math.min(1000, this.submitted + 1);
    });
    // No FormData constructor or preventDefault: the application owns submission.
    await page.addInitScript({
      content:
        "if(window===window.top)document.addEventListener('submit',()=>{void globalThis.__htSubmitSignal().catch(()=>{})},true);",
    });
    // Chromium can leave requestfinished pending when the app checks only
    // response.ok. Drain a bounded *clone* of small acknowledgements. Return
    // the original promise and leave the app's Response and body untouched.
    // No second network request and no content sent to the exposed binding.
    await page.addInitScript({
      content: `(() => {
      if (self !== top || typeof fetch !== 'function') return;
      let remaining = 16;
      const drain = async response => {
        if (!response.ok || response.bodyUsed || !response.body ||
            Number(response.headers.get('content-length')) > ${MAX_BODY} ||
            !/(json|text\\/plain|text\\/html)/i.test(response.headers.get('content-type') || '')) return;
        const reader = response.clone().body.getReader();
        let length = 0;
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.byteLength;
          if (length > ${MAX_BODY}) { void reader.cancel().catch(() => {}); break; }
        }
      };
      globalThis.fetch = new Proxy(globalThis.fetch, {
        apply(fn, owner, args) {
          const result = Reflect.apply(fn, owner, args);
          const method = args[1]?.method || (args[0] instanceof Request ? args[0].method : 'GET');
          if (remaining && typeof method === 'string' && method.toUpperCase() === 'POST') {
            remaining--;
            void result.then(drain).catch(() => {});
          }
          return result;
        }
      });
    })()`,
    });
  }
  arm(token: string, fields: ExpectedField[]) {
    this.active = true;
    this.intent = { token, fields };
  }
  async drain(ms = 100) {
    if (!this.tasks.size) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.allSettled([...this.tasks]),
        new Promise((resolve) => {
          timer = setTimeout(resolve, Math.max(1, ms));
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async handle(response: Response) {
    const req = response.request();
    const url = this.gate.scope.resolve(req.url());
    if (!url) return;
    const status = response.status(),
      headers = response.headers();
    const mutation = this.writes.get(req);
    if (mutation) {
      this.lastMutationAt = Date.now();
      if (status === 202) this.deferred = true;
      let success = status >= 200 && status < 400;
      let payload: unknown;
      if (success) {
        if (headers.location) {
          const loc = this.gate.scope.resolve(headers.location, url.href);
          if (loc && readAllowed(loc) && !this.gate.carriesAddress(loc)) {
            mutation.location = bare(loc);
            mutation.documentRedirect = req.isNavigationRequest() && [301, 302, 303].includes(status);
          }
        }
        if (status === 204) {
          mutation.emptyAck = true;
        } else if (status < 300) {
          try {
            // A response event only means headers arrived. Keep this mutation
            // pending through the entire body, including streamed errors.
            const error = await response.finished();
            if (error) throw error;
            payload = await jsonResponse(response);
            if (looksRejected(payload)) success = false;
            else
              mutation.id =
                mutation.graph?.type === 'mutation'
                  ? graphReplyIds(payload, mutation.graph)
                  : idsFromReply(payload);
          } catch {
            mutation.failed = true;
          }
        }
      }
      if (success && status < 300 && !mutation.failed && !mutation.graph) {
        const related = creationLinks(url, headers, payload, mutation.id);
        mutation.collection = related.collection;
        if (!headers.location && related.detail) mutation.location = related.detail;
      }
      if (status >= 400 && status <= 599) mutation.httpError = status;
      if (status >= 500) mutation.failed = true;
      if (!mutation.failed) mutation.success = success;
      this.lastMutationAt = Date.now();
      return;
    }
    if (!readAllowed(url) || this.gate.carriesAddress(url) || status < 200 || status >= 300 || status === 204)
      return;
    const navigation = req.isNavigationRequest() && req.frame() === this.bound?.mainFrame();
    if (!navigation && !['xhr', 'fetch'].includes(req.resourceType())) return;
    const before = this.requestsBefore.has(req);
    const op = selectGraph(req);
    if (req.method() !== 'GET' && op?.type !== 'query') return;
    const ct = headers['content-type'] || '';
    const json = isJson(ct);
    if (!json && !(navigation && docType(ct))) return;
    const payload = op ? (req.postDataBuffer() ?? undefined) : undefined;
    if (payload && this.observedQueries >= 6) return;
    const key = targetKey(bare(url), payload);
    const old = this.records.get(key);
    if (!old && this.records.size >= MAX_SEEN) return;
    if (payload && !old) this.observedQueries++;
    const rec: Observed = {
      url,
      op,
      before: old?.before || before,
      payload,
      collection: old?.collection || false,
      json,
      navigation,
    };
    this.records.set(key, rec);
    if (before) this.lastInitialAt = Date.now();
    if (json && this.beforeBytes < 3 * MAX_BODY) {
      const data = await jsonResponse(response);
      if (data === null) return;
      const info = { key, partial: hasFilters(url) || status === 206, headers };
      const samples = op ? graphSamples(data, info, op, []) : extractJson(data, { source: 'rest', ...info });
      rec.collection = samples.some((s) => s.shape === 'collection');
      if (before && !this.active) {
        this.beforeBytes += Number(headers['content-length']) || JSON.stringify(data).length;
        for (const s of samples) if (!this.baseline.has(s.key)) this.baseline.set(s.key, s);
      }
    }
  }

  public remember(samples: ReadSample[]) {
    for (const s of samples) if (!this.baseline.has(s.key)) this.baseline.set(s.key, s);
  }
  /** Reads follow the app's own navigation, real queries, and the exact creation resource.
   * No endpoint enumeration, ID guessing, mutation replay, or arbitrary foreign URLs. */
  targets(): ReadTarget[] {
    const targets = new Map<string, ReadTarget>();
    // A server can commit and fail while building its reply. In this case
    // still check an evident local collection. A 500 is never permission to
    // follow arbitrary links, retry the POST, or accept a response body.
    const writes = [...this.writes.values()].filter(
      (w) => (!w.failed && w.success !== false) || canReadAfterFailure(w),
    );
    const add = (
      url: URL,
      origin: ReadOrigin,
      channel: ReadTarget['channel'],
      linked: boolean,
      priority: number,
      op?: Operation,
      payload?: Buffer,
      operations?: Operation[],
    ) => {
      if (!readAllowed(url) || this.gate.carriesAddress(url)) return;
      const value = bare(url),
        key = targetKey(value, payload);
      const replyIds = linked
        ? writes
            .filter(
              (m) =>
                m.success &&
                (op
                  ? m.graph?.type === 'mutation' && bare(m.url) === value && relatedGraph(op, [m.graph])
                  : !m.graph && (writeResource(m.url, url) || m.location === value || m.collection === value)),
            )
            .flatMap((m) => m.id)
        : [];
      const existing = targets.get(key);
      if (!existing || existing.priority < priority)
        targets.set(key, {
          key,
          url: value,
          origin,
          channel,
          partial: hasFilters(url),
          linked,
          priority,
          payload,
          query: op,
          operations,
          replyIds,
        });
    };
    // POST/Redirect/GET often returns to the catalogue with a query such
    // as ?created=42. Keep the exact unfiltered page that was visited before
    // the form, too. Never strip parameters to generate a new destination.
    const returns = new Set<Observed>();
    for (const m of writes) {
      if (!m.success || !m.documentRedirect || !m.location || m.failed) continue;
      const landing = this.records.get(targetKey(m.location));
      if (!landing?.navigation || landing.json || !landing.url.search || landing.url.origin !== m.url.origin)
        continue;
      const earlier = this.records.get(targetKey(landing.url.origin + landing.url.pathname));
      if (!earlier?.before || !earlier.navigation || earlier.json || earlier.url.search) continue;
      returns.add(earlier);
      returns.add(landing);
    }
    for (const rec of this.records.values()) {
      const operations = rec.op
        ? [...this.writes.values()].flatMap((w) =>
            w.graph?.type === 'mutation' && bare(w.url) === bare(rec.url) ? [w.graph] : [],
          )
        : undefined;
      const linked = rec.op
        ? relatedGraph(rec.op, operations || [])
        : returns.has(rec) ||
          writes.some(
            (m) =>
              !m.graph &&
              (writeResource(m.url, rec.url) || m.location === bare(rec.url) || m.collection === bare(rec.url)),
          );
      if (this.active && rec.op && !linked) continue;
      const origin: ReadOrigin = rec.backlink
        ? 'linked-list'
        : rec.op
          ? 'query'
          : rec.json
            ? rec.collection
              ? 'observed-list'
              : 'observed-detail'
            : 'navigation';
      const priority = rec.collection ? 80 : returns.has(rec) ? 63 : rec.navigation ? 47 : 50;
      add(
        rec.url,
        origin,
        rec.op ? 'graphql' : rec.json ? 'rest' : 'html',
        linked,
        priority + (linked ? 30 : 0) + (rec.before ? 1 : 0),
        rec.op,
        rec.payload,
        operations,
      );
    }
    for (const m of writes) {
      if (!m.failed && m.location) {
        const loc = this.gate.scope.resolve(m.location);
        if (loc) add(loc, 'write-location', 'rest', true, 76);
      }
      if (m.graph) continue;
      if (!m.failed && m.collection) {
        const collection = this.gate.scope.resolve(m.collection);
        if (collection) add(collection, 'response-list', 'rest', true, 92);
      }
      if (
        this.declared &&
        (m.success || canReadAfterFailure(m)) &&
        m.url.origin === this.primary &&
        !m.collection
      ) {
        const collection = declaredCollection(m.url, this.declared);
        if (collection && !targets.has(targetKey(collection.href)))
          add(collection, 'linked-list', 'rest', true, 91);
      }
      const same = collectionOf(m.url, 'POST');
      // Prefer the read actually observed on this page.
      const seenList = [...this.records.values()].some(
        (r) =>
          r.json && r.collection && !r.op && r.url.origin === m.url.origin && r.url.pathname === m.url.pathname,
      );
      if (
        same &&
        (!m.failed || collectionPath(m.url.pathname)) &&
        !seenList &&
        !m.collection &&
        !targets.has(targetKey(same))
      )
        add(m.url, 'collection', 'rest', true, 86);
      // A project hint must be a literal relative GET, on this mutation's own resource.
      const resource = stem(m.url);
      for (const url of this.hints) {
        const resolved = this.gate.scope.resolve(url, m.url.href);
        if (!resolved || resolved.search || resolved.hash || resolved.origin !== m.url.origin) continue;
        if (stem(resolved) !== resource || !writeResource(m.url, resolved)) continue;
        if (!targets.has(targetKey(bare(resolved))) && !(seenList && resolved.pathname === m.url.pathname))
          add(resolved, 'project', 'rest', true, 84);
      }
    }
    return [...targets.values()].sort((a, b) => b.priority - a.priority).slice(0, MAX_READ_TARGETS);
  }
}
