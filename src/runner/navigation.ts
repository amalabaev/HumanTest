import type { Page } from 'playwright';
import { setTimeout as rest } from 'node:timers/promises';
import type { RunOptions } from '../core/types';
import { readAllowed, writeAllowed, Scope } from '../core/rules';
import { candidatePage, collectionPath, formPath } from '../discovery/paths';
import { readHtml } from '../evidence/html';
import { Guard } from './guard';
import { Journal } from './journal';

type Anchor = { url: string; label: string; rel: string };
type Opener = { kind: 'dialog'; index: number; label: string } | { kind: 'new-link'; url: string };
const create =
  /\b(?:new|create|add|nouveau|nouvelle|creation|ajouter|ajout|creer|nuevo|nueva|crear|anadir|novo|nova|criar|neu|erstellen)\b/;
const danger =
  /\b(?:edit|update|change|modifier|delete|remove|supprimer|send|invite|inviter|mail|message|share|campaign|register|subscribe|signup|account|user|utilisateur|compte|log|sign|payment|pay|payer|order|achat|purchase|checkout|invoice|facture|book now|donate|abonn\w*|alert|newsletter|notifications?|export|print|download|upload)\b/;
const list =
  /\b(?:back|return|view all|all|directory|browse|list|index|archive|tout|tous|toutes|retour|revenir|liste|repertoire|annuaire|catalogue|catalog|volver|lista|regresar)\b/;
const dialogSelector =
  'button[aria-haspopup="dialog"],button[command="show-modal"][commandfor],button[data-bs-toggle="modal"],button[data-toggle="modal"]';

function normalized(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}
function route(url: URL) {
  return url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname;
}
function eligible(anchor: Anchor, scope: Scope) {
  const url = scope.resolve(anchor.url);
  if (
    !url ||
    !readAllowed(url) ||
    !writeAllowed(url) ||
    url.origin !== scope.page ||
    url.search ||
    (url.hash && !url.hash.startsWith('#/')) ||
    !candidatePage(route(url)) ||
    danger.test(normalized(route(url) + ' ' + anchor.label))
  )
    return;
  return url;
}
async function anchors(page: Page): Promise<Anchor[]> {
  return page.evaluate(() => {
    const elements = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href]'));
    if (elements.length > 300) return [];
    const links = [];
    for (const a of elements) {
      if (
        !a.getClientRects().length ||
        a.closest('[hidden],[inert],[aria-hidden="true"]') ||
        getComputedStyle(a).visibility !== 'visible' ||
        a.hasAttribute('download') ||
        a.hasAttribute('ping') ||
        (a.target && a.target !== '_self')
      )
        continue;
      const label = (a.getAttribute('aria-label') || a.innerText || a.title || '').trim();
      if (label.length <= 130 && a.href.length <= 1024) links.push({ url: a.href, label, rel: a.rel });
    }
    return links;
  });
}
async function dialogs(page: Page) {
  return page.locator(dialogSelector).evaluateAll((nodes) => {
    if (nodes.length > 10) return [];
    const items = [];
    for (const [index, n] of nodes.entries()) {
      const b = n as HTMLButtonElement;
      if (
        b.form ||
        b.disabled ||
        b.closest('form,[inert],[hidden],[aria-hidden="true"]') ||
        !b.getClientRects().length ||
        getComputedStyle(b).visibility !== 'visible' ||
        b.hasAttribute('formaction')
      )
        continue;
      const label = (b.getAttribute('aria-label') || b.innerText || b.title || '').trim();
      if (label.length <= 90) items.push({ index, label });
    }
    return items;
  });
}

/** Follow one explicit create link or reveal an explicitly labelled dialog.
 * Avoid generic button clicks, menu exploration and guessed routes. */
export async function findOpener(page: Page, scope: Scope): Promise<Opener | 'ambiguous' | undefined> {
  const links = new Set<string>();
  for (const a of await anchors(page)) {
    const url = eligible(a, scope);
    if (!url || url.href === page.url()) continue;
    const path = normalized(route(url));
    if (create.test(path) && create.test(normalized(a.label))) links.add(url.href);
  }
  const buttons = (await dialogs(page)).filter(
    (b) => create.test(normalized(b.label)) && !danger.test(normalized(b.label)),
  );
  if (links.size + buttons.length > 1) return 'ambiguous';
  if (links.size) return { kind: 'new-link', url: [...links][0] };
  if (buttons.length) return { kind: 'dialog', ...buttons[0] };
}
export async function openEntry(page: Page, scope: Scope, opener: Opener, timeout: number) {
  if (opener.kind === 'new-link') {
    const response = await page.goto(opener.url, { waitUntil: 'domcontentloaded', timeout });
    if (response && !response.ok()) return false;
  } else {
    const same = (await dialogs(page)).some((b) => b.index === opener.index && b.label === opener.label);
    if (!same) return false;
    await page.locator(dialogSelector).nth(opener.index).click({ timeout });
  }
  const pageUrl = scope.resolve(page.url());
  return !!pageUrl && pageUrl.origin === scope.page && writeAllowed(pageUrl);
}
function resource(path: string) {
  return path
    .replace(/\.html?$/i, '')
    .replace(/\/$/, '')
    .split('/')
    .filter(Boolean)
    .filter((p) => !create.test(normalized(p)) && !/^(?:all|list|index|liste|form|formulaire)$/i.test(p))
    .join('/');
}
/** A backlink on a create page often leads to the only list query in an SPA.
 * It must either identify the same resource or declare rel=collection. */
export async function relatedLink(page: Page, scope: Scope) {
  const here = scope.resolve(page.url());
  if (!here) return;
  const base = resource(route(here));
  const candidates = new Set<string>();
  for (const a of await anchors(page)) {
    const url = eligible(a, scope);
    if (!url || url.href === here.href || create.test(normalized(route(url)))) continue;
    const other = resource(route(url));
    const label = normalized(a.label);
    // A breadcrumb named "Contacts" on "/contacts/new" is as useful
    // as a link marked "Back to all contacts". Require both the exact same
    // collection path and its name. Ignore an action with a similar label.
    const breadcrumb =
      !!base &&
      base === other &&
      formPath(route(here)) &&
      collectionPath(route(url)) &&
      label === normalized(other.split('/').at(-1) || '');
    if (
      !a.rel.toLowerCase().split(/\s+/).includes('collection') &&
      !breadcrumb &&
      !(list.test(label) && base && base === other)
    )
      continue;
    candidates.add(url.href);
  }
  return candidates.size === 1 ? [...candidates][0] : undefined;
}

/** A declared JSON collection may be the only read path a dedicated
 * creation page exposes. Stage it until a real write binds the resource.
 * Never navigate to the API as an HTML page or execute its response. */
async function declaredList(page: Page, scope: Scope) {
  const links = await page.evaluate(() => {
    const nodes = document.querySelectorAll<HTMLLinkElement | HTMLAnchorElement>(
      'link[rel][href],a[rel][href]',
    );
    if (nodes.length > 160) return [];
    const result: string[] = [];
    for (const item of nodes) {
      if (
        item.rel.trim().toLowerCase() !== 'collection' ||
        item.hasAttribute('download') ||
        item.hasAttribute('ping') ||
        item.hasAttribute('disabled') ||
        item.hasAttribute('target')
      )
        continue;
      const value = item.getAttribute('href') || '';
      if (!/^\/(?!\/)/.test(value) || value.length > 190 || /[\s?%#\\]|\.\./.test(value)) continue;
      if (item.href === location.origin + value) result.push(value);
    }
    return result;
  });
  const choices = new Set(
    links.filter(
      (path) =>
        /^\/(?:api(?:-v\d+)?|rest|v\d+)\//.test(path) &&
        collectionPath(path) &&
        scope.resolve(path, page.url())?.origin === scope.page,
    ),
  );
  return choices.size === 1 ? [...choices][0] : undefined;
}

/** Read in a separate profile before filling the form. No app data is copied.
 * Only actual reads, fresh collection baselines and server HTML are retained. */
export async function learnList(page: Page, main: Journal, gate: Guard, options: RunOptions) {
  if (options.signal?.aborted) return;
  const api = await declaredList(page, gate.scope);
  if (api) main.declareList(api);
  // Startup traffic frequently contains other collections (countries,
  // categories). Its existence alone cannot rule out a related list page.
  const url = await relatedLink(page, gate.scope);
  if (!url || main.visited(url)) return;
  const browser = page.context().browser();
  if (!browser) return;
  const scope = new Guard(url, options.apiOrigin);
  const journal = new Journal(scope);
  const ctx = await browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: false,
    permissions: [],
    reducedMotion: 'reduce',
  });
  const abort = () => {
    scope.stop();
    void ctx.close().catch(() => {});
  };
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    const p = await ctx.newPage();
    await scope.install(ctx, p);
    await journal.install(p);
    const response = await p.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(2200, options.actionMs),
    });
    if (!response?.ok() || scope.scope.resolve(p.url())?.origin !== main.primary) return;
    const until = Date.now() + 450;
    let data = await readHtml(p);
    while (!journal.hasList && !data.length && Date.now() < until) {
      await rest(80);
      await journal.drain(80);
      if (!journal.hasList) data = await readHtml(p);
    }
    await journal.drain();
    main.combineList(journal, data);
  } finally {
    options.signal?.removeEventListener('abort', abort);
    gate.blocked += scope.blocked;
    scope.stop();
    await ctx.close().catch(() => {});
  }
}
