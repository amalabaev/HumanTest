import type { BrowserContext, Page } from 'playwright';
import { readAllowed, type Scope } from '../core/rules';
import type { ReadSample } from '../evidence/types';
import type { ReadOrigin } from '../core/types';
import { readBrowserStore } from '../evidence/browser-store';
import { readHtml } from '../evidence/html';
import { extractJson, MAX_BODY, parseBody, partialHeaders } from '../evidence/json';
import { mergePages, pagePart, PAGE_LIMIT, type PagePart } from '../evidence/pagination';
import { Journal, type ReadTarget } from './journal';
import { graphOperation } from './graphql';
import { graphSamples } from '../evidence/graphql';
import { bindRest } from '../evidence/rest';
import { linkedDetail, rememberRowLinks } from './linked-detail';

export interface Reading {
  sample: ReadSample;
  origin: ReadOrigin;
  target?: ReadTarget;
}

type Doc = {
  target: ReadTarget;
  markup: string;
  partial: boolean;
  headers: Record<string, string>;
  stale: boolean;
};
type Read = { ok: boolean; samples: Reading[]; doc?: Doc; part?: PagePart; retryAt?: number };

/** A larger observation window should also allow slower individual reads.
 * Retain room for two independent observations and cap every network call. */
export function readTimeout(windowMs: number, normal = 1150) {
  return windowMs <= 3200 ? normal : Math.max(normal, Math.min(10000, Math.floor(windowMs * 0.36)));
}

export function cacheHit(headers: Record<string, string>) {
  if (Number(headers.age) > 0) return true;
  return [
    'cache-status',
    'cf-cache-status',
    'x-cache',
    'x-cache-status',
    'x-proxy-cache',
    'x-varnish-cache',
  ].some((k) => /(?:^|[\s,;:_-])(?:stale|hit|cached)(?=$|[\s,;:_-])/i.test(headers[k] || ''));
}

/**
 * Pull fresh snapshots independently from the UI. Only allow same-scope reads
 * derived from this trial. No persistent browser profile or arbitrary headers.
 */
export class Reader {
  private store?: Page;
  private htmlContext?: BrowserContext;
  private htmlPage?: Page;
  private acceptMarkup?: Doc;
  private skipEmpty = new Set<string>();
  private errors = new Map<string, number>();
  private retryAt = new Map<string, number>();
  private visited = new Set<string>();
  unavailable = false;
  constructor(
    readonly page: Page,
    readonly journal: Journal,
    readonly scope: Scope,
  ) {}

  private async storagePage() {
    if (this.store && !this.store.isClosed()) return this.store;
    // An inert, same-origin document. The route is fulfilled locally without
    // any app code or network, so UI state cannot regenerate a missing record.
    const p = await this.page.context().newPage();
    this.store = p;
    const url = this.scope.page + '/';
    await p.route('**/*', async (route) => {
      if (route.request().url() === url && route.request().isNavigationRequest())
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><title>Local read</title>',
          headers: { 'content-security-policy': "default-src 'none'" },
        });
      else await route.abort();
    });
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 1400 });
    return p;
  }
  /** Use an offline, script-disabled context for the body from a fresh server GET. */
  private async htmlView(doc: Doc): Promise<Reading[]> {
    if (!this.htmlPage) {
      const browser = this.page.context().browser();
      if (!browser) return [];
      const ctx = (this.htmlContext = await browser.newContext({
        javaScriptEnabled: false,
        serviceWorkers: 'block',
        offline: true,
        acceptDownloads: false,
      }));
      this.htmlPage = await ctx.newPage();
      await ctx.route('**/*', async (route) => {
        const request = route.request();
        const allowed = this.acceptMarkup;
        if (
          allowed &&
          request.url() === allowed.target.url &&
          request.isNavigationRequest() &&
          request.frame() === this.htmlPage?.mainFrame()
        ) {
          this.acceptMarkup = undefined;
          await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            headers: {
              'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'",
            },
            body: allowed.markup,
          });
        } else await route.abort();
      });
    }
    this.acceptMarkup = doc;
    await this.htmlPage.goto(doc.target.url, { waitUntil: 'domcontentloaded', timeout: 1500 });
    if (this.htmlPage.url() !== doc.target.url || this.acceptMarkup) return [];
    const values = await readHtml(this.htmlPage);
    return values.map((s) => {
      // Navigation lists and help text commonly surround a real table. A list
      // without named fields cannot establish that the business row is absent.
      const textOnly =
        s.records.length > 0 &&
        s.records.every((row) => Object.keys(row).every((k) => k === 'id' || k.startsWith('__')));
      return {
        sample: {
          ...s,
          key: doc.target.key + '|' + s.key,
          linked: doc.target.linked && !textOnly,
          stale: doc.stale,
          partial: doc.partial || s.partial || partialHeaders(doc.headers, s.records.length),
        },
        origin: doc.target.origin,
        target: doc.target,
      };
    });
  }
  private async fetchOne(target: ReadTarget, ms: number): Promise<Read> {
    const none = { ok: false, samples: [] };
    const url = this.scope.resolve(target.url);
    if (!url || !readAllowed(url) || this.journal.readAttempts >= 84) return none;
    if (target.payload && (target.channel !== 'graphql' || graphOperation(target.payload).type !== 'query'))
      return none;
    const headers: Record<string, string> = {
      'Cache-Control': 'no-store, no-cache',
      Pragma: 'no-cache',
      Accept:
        target.channel === 'html' ? 'text/html,application/xhtml+xml' : 'application/json, text/html;q=0.4',
    };
    if (target.payload) headers['Content-Type'] = 'application/json';
    this.journal.readAttempts++;
    const response = await this.page.context().request.fetch(target.url, {
      method: target.payload ? 'POST' : 'GET',
      data: target.payload,
      headers,
      timeout: ms,
      maxRedirects: 0,
      failOnStatusCode: false,
      maxRetries: 0,
    });
    try {
      const h = response.headers();
      if ([401, 403, 405, 410, 413].includes(response.status())) return { ...none, retryAt: Infinity };
      if (response.status() === 429 || (response.status() === 503 && h['retry-after'])) {
        const delay = h['retry-after'] || '2';
        const at = /^\d+$/.test(delay) ? Date.now() + Number(delay) * 1000 : Date.parse(delay);
        return { ...none, retryAt: Number.isFinite(at) ? at : Date.now() + 2000 };
      }
      if (
        !response.ok() ||
        response.status() === 204 ||
        response.status() === 202 ||
        Number(h['content-length']) > MAX_BODY ||
        response.url() !== target.url
      )
        return none;
      const stale = cacheHit(h);
      const body = await response.body();
      if (body.length > MAX_BODY) return none;
      const ct = h['content-type'] || '';
      const partial = target.partial || response.status() === 206 || stale;
      if (/text\/html|application\/xhtml\+xml/i.test(ct)) {
        // A returned list page (POST/Redirect/GET) is a separate server
        // observation. Never use HTML from the original creation response.
        if (target.payload) return none;
        return {
          ok: true,
          samples: [],
          doc: { target, markup: body.toString('utf8'), partial, headers: h, stale },
        };
      }
      if (ct && !/(?:^|[+/])json(?:;|\s|$)|text\/plain/i.test(ct)) return none;
      const data = parseBody(body);
      if (!data) return none;
      const info = { key: target.key, headers: h, partial };
      const samples = target.query
        ? graphSamples(data, info, target.query, target.operations ?? [])
        : bindRest(extractJson(data, { source: 'rest', linked: target.linked, ...info }), url);
      if (stale) for (const sample of samples) sample.stale = true;
      const part =
        target.channel === 'rest' && !target.payload
          ? pagePart(data, h, target.url, samples, response.status() === 206 || stale)
          : undefined;
      if (
        part &&
        (part.limited ||
          part.invalid ||
          part.next ||
          (part.pages && part.pages > 1) ||
          (part.number && part.number > 1) ||
          (part.total !== undefined && part.total !== part.rows.records.length))
      )
        part.rows.partial = true;
      else if (part?.complete) part.rows.partial = false;
      // Distinguish a server-declared complete single page from a response
      // that has stopped publishing pagination information.
      if (
        part &&
        !part.rows.partial &&
        !part.invalid &&
        !part.limited &&
        !part.next &&
        part.total === part.rows.records.length
      )
        part.rows.pages = 1;
      if (target.channel === 'rest' && target.linked && !stale && !target.partial && !target.rowLink)
        rememberRowLinks(data, samples, url);
      return {
        ok: samples.length > 0,
        samples: samples.map((sample) => ({ sample, origin: target.origin, target })),
        part,
      };
    } finally {
      await response.dispose().catch(() => {});
    }
  }
  private async fetch(target: ReadTarget, ms: number): Promise<Read> {
    const end = Date.now() + ms;
    const first = await this.fetchOne(target, ms);
    if (!first.part?.next) return first;
    const parts = [first.part];
    const seen = new Set([target.url]);
    let count = first.part.rows.records.length;
    while (parts.length < PAGE_LIMIT && count < 1000) {
      const prev = parts.at(-1)!;
      const next = prev.next,
        remaining = end - Date.now();
      if (!next || prev.invalid || seen.has(next) || remaining < 55) break;
      seen.add(next);
      const read = await this.fetchOne({ ...target, url: next, partial: true }, remaining).catch(() => null);
      if (!read?.part) break;
      parts.push(read.part);
      count += read.part.rows.records.length;
    }
    const combined = mergePages(parts);
    for (const sample of first.samples) if (sample.sample.key === combined.key) sample.sample = combined;
    return first;
  }
  async before() {
    const values = await readBrowserStore(this.page).catch(() => []);
    this.journal.remember(values);
    // Initial HTML is only a prior, never a post-write proof.
    const target = this.journal
      .targets()
      .find((t) => t.channel === 'html' && t.url === this.page.url().split('#')[0]);
    if (target) {
      const html = await readHtml(this.page).catch(() => []);
      this.journal.remember(html.map((s) => ({ ...s, key: target.key + '|' + s.key })));
    }
  }
  /** Repeat an already established collection read without submitting anything. */
  async independent(target: ReadTarget, ms: number, jsonOnly = false) {
    if ((this.retryAt.get(target.key) ?? 0) > Date.now()) return [];
    try {
      const result = await (jsonOnly ? this.fetchOne(target, ms) : this.fetch(target, ms));
      if (result.retryAt) this.retryAt.set(target.key, result.retryAt);
      if (!result.ok) return [];
      // Detail requests may overlap. Never let a content-type change start
      // concurrent navigations in the shared, script-disabled HTML reader.
      if (result.doc && jsonOnly) return [];
      return result.doc ? await this.htmlView(result.doc) : result.samples;
    } catch {
      return [];
    }
  }
  private async storage(full: boolean): Promise<Reading[]> {
    const snapshots: ReadSample[] = [];
    const current = await readBrowserStore(this.page);
    snapshots.push(...current.filter((s) => s.source === 'session-storage'));
    if (full || current.some((s) => s.source !== 'session-storage')) {
      const neutral = await this.storagePage();
      const stable = await readBrowserStore(neutral);
      snapshots.push(...stable.filter((s) => s.source !== 'session-storage'));
    }
    return snapshots.map((sample) => ({ sample, origin: 'browser-store' }));
  }
  /** Leave and close the form while the inert, same-origin reader stays open.
   * No application script is loaded into the remaining document. */
  async leaveForm(): Promise<boolean> {
    const neutral = this.store;
    if (!neutral || neutral.isClosed() || this.page.isClosed()) return false;
    try {
      await this.page.goto('about:blank', { waitUntil: 'domcontentloaded', timeout: 1500 });
      if (this.page.url() !== 'about:blank') return false;
      await this.page.close();
      return !neutral.isClosed();
    } catch {
      return false;
    }
  }
  async storedAfterExit(key: string): Promise<Reading[]> {
    const neutral = this.store;
    if (!neutral || neutral.isClosed() || !this.page.isClosed()) return [];
    const all = await readBrowserStore(neutral);
    return all
      .filter((sample) => sample.key === key && ['local-storage', 'indexed-db'].includes(sample.source))
      .map((sample) => ({ sample, origin: 'browser-store' }));
  }
  async snapshot(remainingMs: number, round: number, requestLimit = 1150): Promise<Reading[]> {
    const begin = Date.now();
    const reads = this.journal.targets();
    const structured = reads.some((t) => t.channel !== 'html' && t.priority >= 80);
    const pending = reads.filter((t) => {
      if ((this.retryAt.get(t.key) ?? 0) > Date.now()) return false;
      if (this.skipEmpty.has(t.key) && round % 4 !== 0) return false;
      if (
        t.channel === 'html' &&
        !t.linked &&
        t.origin !== 'linked-list' &&
        structured &&
        (round < 2 || round % 4 !== 0)
      )
        return false;
      if (
        !this.journal.hasRelatedWrite &&
        t.channel === 'html' &&
        !t.linked &&
        round % 3 !== 0 &&
        this.visited.has(t.key)
      )
        return false;
      return true;
    });
    const result: Reading[] = [];
    const store = this.storage(round === 0).catch(() => []);
    // Bound per-round network concurrency even for very chatty applications.
    const docs: Doc[] = [];
    for (let i = 0; i < pending.length; i += 3) {
      const ms = Math.min(requestLimit, Math.floor(remainingMs - (Date.now() - begin)));
      if (ms < 55) break;
      await Promise.all(
        pending.slice(i, i + 3).map(async (t) => {
          this.visited.add(t.key);
          const read = await this.fetch(t, ms).catch(() => null);
          if (read?.ok) {
            this.errors.delete(t.key);
            this.retryAt.delete(t.key);
            if (read.doc) docs.push(read.doc);
            result.push(...read.samples);
          } else {
            const failures = 1 + (this.errors.get(t.key) || 0);
            this.errors.set(t.key, failures);
            this.retryAt.set(
              t.key,
              read?.retryAt ?? (failures >= 3 ? Date.now() + Math.min(1400, 125 * failures) : 0),
            );
            if (t.linked) this.unavailable = true;
          }
        }),
      );
    }
    const detail = linkedDetail(result, reads, this.journal);
    const msLeft = Math.min(requestLimit, remainingMs - (Date.now() - begin));
    if (detail && msLeft > 70) {
      const related = await this.independent(detail, msLeft, true);
      result.push(...related.filter((r) => r.sample.source === 'rest' && r.sample.shape === 'detail'));
    }
    // Sequential access keeps navigation in the isolated HTML view deterministic.
    for (const doc of docs.sort((a, b) => b.target.priority - a.target.priority).slice(0, 2)) {
      if (Date.now() - begin > remainingMs) break;
      const html = await this.htmlView(doc).catch(() => []);
      if (!html.length && !doc.target.linked) this.skipEmpty.add(doc.target.key);
      else result.push(...html);
    }
    result.push(...(await store));
    return result;
  }
  async close() {
    this.acceptMarkup = undefined;
    if (this.htmlContext) await this.htmlContext.close().catch(() => {});
    // The primary context owns the inert storage page.
  }
}
