import { createHash } from 'node:crypto';
import type { Page } from 'playwright';
import type { ReadSample, RecordData } from './types';

/**
 * Read visible records in an independent document. The caller supplies the page
 * and determines whether this read is related to the write. No navigation,
 * click, script injection, DOM edits or extraction of form values here.
 */
export async function readHtml(page: Page): Promise<ReadSample[]> {
  if (page.isClosed()) return [];
  const groups = await page.evaluate(collectHtml);
  // Stable between reads, including redirects with a new query or fragment.
  // Keep both the route and DOM container names out of the snapshot keys.
  for (const group of groups) {
    group.key = 'html:' + createHash('sha256').update(group.key).digest('hex').slice(0, 24);
  }
  return groups;
}

// This function runs inside the page. Object methods keep Playwright's function
// serialization independent of TS/esbuild name helpers, including minified builds.
function collectHtml(): ReadSample[] {
  type Item = {
    node: Element;
    tag: string;
    role: string;
    marker: string;
    parent?: Item;
    parts: (string | Item)[];
    spaces?: Set<number>;
    block?: boolean;
    omitted?: boolean;
    hidden?: boolean;
    textHidden?: boolean;
    private?: boolean;
  };
  type Group = {
    kind: 'table' | 'list' | 'cards';
    root: Item;
    rows: Item[];
    partial: boolean;
    collection: boolean;
  };

  const limits = {
    nodes: 14000,
    depth: 44,
    groups: 24,
    rows: 250,
    columns: 64,
    text: 1024,
    field: 64,
    record: 4096,
    chars: 192000,
  };
  const nodes: Item[] = [];
  const groups: Group[] = [];
  const known = new Map<Item, Group>();
  const ids = new Map<string, Item>();
  const markers = new Set<Item>();
  const opaqueHeaders = new Set<Item>();
  let visited = 0;
  let clipped = false;
  let chars = 0;

  const excludedTags = new Set([
    'form',
    'input',
    'textarea',
    'button',
    'select',
    'option',
    'output',
    'datalist',
    'label',
    'fieldset',
    'legend',
    'script',
    'noscript',
    'template',
    'style',
    'iframe',
    'canvas',
    'svg',
    'object',
    'embed',
    'code',
    'pre',
    'kbd',
    'samp',
    'dialog',
    'nav',
    'footer',
    'menu',
    'aside',
    'progress',
  ]);
  const excludedRoles = new Set([
    'button',
    'navigation',
    'banner',
    'menu',
    'menubar',
    'menuitem',
    'toolbar',
    'tablist',
    'tab',
    'alert',
    'alertdialog',
    'dialog',
    'status',
    'log',
    'tooltip',
    'contentinfo',
    'progressbar',
    'combobox',
    'listbox',
    'option',
    'search',
    'textbox',
    'searchbox',
    'form',
    'checkbox',
    'switch',
    'radio',
    'radiogroup',
    'spinbutton',
    'slider',
  ]);
  const excludedMarker =
    /(?:^|[\s_-])(?:alerts?|message-box|toasts?|toastify|flash|snack-?bar|notifications?|notices?|confirmation|success|skeleton|preview|unsaved|echo|submitted[-_]?(?:data|values)|breadcrumbs?|dropdown|menu|pagination|pager|sidebar|navbar|toolbar|tabs|actions?|sr-only|visually-hidden)(?:$|[\s_-])/i;
  const privateName =
    /password|passphrase|passwd|passcode|mot de passe|secret|api[ _-]?(?:key|token)|clé (?:api|privée)|private[ _-]?key|(?:access|session|auth|refresh|id)[ _-]?token|(?:^|[\s_-])(?:token|jwt|pin|csrf|xsrf|otp|totp|cvv|cvc|password|credentials?|cookie|authorization|session|iban|ssn|cardnumber|creditcard|pwd|security-code)(?:$|[\s_:=.-])|(?:credit|debit|bank)[ _-]?card|card[ _-]?number|carte bancaire|numéro de carte/i;
  const privateValue =
    /(?:^|\s)(?:bearer|basic)\s+[a-z\d+./_-]{8,}|-----BEGIN [\w ]*PRIVATE KEY-----|(?:^|\s)eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]+|(?:^|\s)(?:sk[-_]|gh[pousr]_)[\w-]{12,}|(?:password|api[_-]?key|secret|(?:access|refresh)[_-]?token)\s*[=:]/i;
  const pageMarker =
    /(?:^|[\s_-])(?:pagination|paginator|paging|pager|load-more|show-more|virtual(?:izer|i[sz]ed?|[ -]?scroll(?:er)?|[ -]?list)?|infinite(?:[ -]?scroll)?|react-window|windowed|filtered)(?:$|[\s_-])/i;
  const queryLimit =
    /^(?:page|p|offset|after|before|cursor|size|limit|skip|take|per[_-]?page|page[_-]?(?:size|index|number|token)|start|q|s|query|search|where|filters?|term|keyword|category|status|filtre|recherche)(?:$|[\[.])/i;
  const hashQuery = location.hash.includes('?') ? location.hash.slice(location.hash.indexOf('?')) : '';
  const inactive = '[disabled],[aria-disabled="true" i],.disabled,.is-disabled,[hidden],[aria-hidden="true" i]';
  const pageRelation = '[rel~="next" i],[rel~="prev" i]';
  const queryPartial =
    !!document.head?.querySelector('link:is(' + pageRelation + '):not(' + inactive + ')') ||
    /\/(?:page|offset)[/-]\d+(?:\/|$)/i.test(location.pathname) ||
    [location.search, hashQuery].some(
      (query) =>
        query.length > 8192 ||
        [...new URLSearchParams(query)].some(([key, value]) => value.trim() && queryLimit.test(key)),
    );
  const emptyMessage =
    /^(?:no (?:results|items|records|entries|data|contacts|rows|matches)(?: (?:found|available|yet|to (?:show|display)))?|nothing (?:here|to (?:show|display))|aucun(?:e)? [\p{L}-]+(?: (?:disponible|trouvée?))?|pas (?:encore )?de [\p{L}-]+|liste vide|empty|0 (?:résultats?|results?|records?|items?))[.!…\s]*$/iu;
  const transient = [
    /^(?:loading|saving|pending|processing|please wait|success|saved|added|created|updated|deleted|thank you)(?:[\s!:.…]|$)/iu,
    /^(?:merci|bienvenue|chargement|succès|création réussie|modifications? enregistrées?|(?:enregistré|ajouté|créé|supprimé|envoyé|mis à jour)e?s?)(?:[\s!:.…]|$)/iu,
    / (?:a bien été|a été|successfully) (?:enregistr|cré|ajout|envoy|sav|creat|add|updat)/iu,
    /^.{1,48} (?:créé|ajouté|enregistré|envoyé|updated|created|added|saved)e?s?(?:[\s!:.…]|$)/iu,
  ];
  const actions =
    /^(?:edit|open|show|view|details?|modifier|éditer|ouvrir|voir|supprimer|delete|remove|archive|archiver|détails?|more|plus|voir le détail|view details|voir la fiche|en savoir plus|\.\.\.|…)$/i;
  const recordMarker =
    /(?:^|[\s_-])(?:card|record|item|entry|contact|customer|product|post|result|entity|tile|ticket|task|client|fiche|commande|tache|tâche)(?:$|\s)/i;
  const listMarker =
    /(?:^|[\s_-])(?:list|liste|feed|collection|cards|entries|records|items|rows|contacts|customers|products|results|résultats|resultats|annuaire|directory|clients|tasks|tickets|orders|fiches|catalogue|people|members|projects|todos|reservations|réservations|bookings|appointments|users)(?:$|\s)/i;
  const fields =
    /^(?:name|first[-_]?name|last[-_]?name|full[-_]?name|nom|prénom|prenom|title|titre|company|société|societe|entreprise|email|e-mail|courriel|phone|telephone|téléphone|mobile|address|adresse|city|ville|zip|postal|description|note|notes|comment|date)$/i;
  const pending =
    /(?:^|[\s_-])(?:optimistic|pending|saving|chargement|loading|uploading|draft-preview|deleting)(?:$|[\s_-])/i;

  const dom = {
    tidy(value: string) {
      return value.replace(/\s+/gu, ' ').trim();
    },
    children(item: Item): Item[] {
      return item.parts.filter((part): part is Item => typeof part !== 'string');
    },
    // Preserve actual spaces through inline formatting. A <wbr> is only a
    // wrapping opportunity, while <br> and block boundaries separate words.
    rendered(item: Item): string {
      if (item.hidden || item.private || item.omitted || dom.list(item) || dom.table(item)) return '';
      let text = '';
      for (const [i, part] of item.parts.entries()) {
        if (item.spaces?.has(i)) text += ' ';
        text += typeof part === 'string' ? part : dom.rendered(part);
        if (text.length > limits.record) return text.slice(0, limits.record + 1);
      }
      if (item.spaces?.has(item.parts.length)) text += ' ';
      return item.block ? ' ' + text + ' ' : text;
    },
    text(item: Item, standalone = false): string {
      if (standalone) return dom.tidy(dom.rendered(item));
      if (item.hidden || item.private) return '';
      // Keep a tokenized view for filtering labels split across UI elements.
      let text = '';
      for (const part of item.parts) {
        const word = typeof part === 'string' ? part : dom.text(part);
        if (!word) continue;
        text += (text ? ' ' : '') + word;
        if (text.length > limits.record) return text.slice(0, limits.record + 1);
      }
      return text;
    },
    transient(text: string) {
      return transient.some((pattern) => pattern.test(text));
    },
    nearest(start: Item | undefined, test: (item: Item) => boolean): Item | undefined {
      for (let item = start; item; item = item.parent) if (test(item)) return item;
      return undefined;
    },
    hidden(item: Item) {
      const node = item.node;
      if (
        node.hasAttribute('hidden') ||
        node.hasAttribute('inert') ||
        node.getAttribute('aria-hidden')?.toLowerCase() === 'true'
      )
        return true;
      const style = getComputedStyle(node);
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        style.contentVisibility === 'hidden' ||
        Number(style.opacity) <= 0.01 ||
        style.clipPath === 'inset(50%)' ||
        style.clip === 'rect(0px, 0px, 0px, 0px)'
      )
        return true;
      if (
        style.display !== 'contents' &&
        style.overflow === 'hidden' &&
        (parseFloat(style.width) <= 1 || parseFloat(style.height) <= 1)
      )
        return true;
      if (style.position === 'absolute' || style.position === 'fixed' || style.transform !== 'none') {
        const box = node.getBoundingClientRect();
        if (box.right < 0 || box.bottom < 0 || (style.transform !== 'none' && (!box.width || !box.height)))
          return true;
      }
      // These styles can be reset on a descendant, so only omit direct text.
      item.block = item.tag === 'br' || !/^(?:inline(?:-.+)?|contents)$/.test(style.display);
      const transparent = /^(?:rgba\(.+,\s*0|[^)]*\/\s*0)\)$/i;
      item.textHidden =
        parseFloat(style.fontSize) === 0 ||
        parseFloat(style.textIndent) < -1024 ||
        transparent.test(style.color) ||
        transparent.test(style.webkitTextFillColor);
      return false;
    },
    isPager(item: Item) {
      const node = item.node;
      const label = node.getAttribute('aria-label') || '';
      if ((item.tag === 'a' || item.tag === 'button' || item.role === 'button') && node.closest(inactive))
        return false;
      if (
        pageMarker.test(item.marker.replace(/([a-z])([A-Z])/g, '$1-$2')) ||
        /paginat|page suivante|next page|page précédente|previous page/i.test(label) ||
        node.getAttribute('aria-busy') === 'true' ||
        (node.hasAttribute('data-virtualized') && node.getAttribute('data-virtualized') !== 'false') ||
        (node.hasAttribute('data-infinite-scroll') && node.getAttribute('data-infinite-scroll') !== 'false') ||
        Number(node.getAttribute('data-offset')) > 0 ||
        Number(node.getAttribute('data-page')) > 1 ||
        node.getAttribute('aria-current') === 'page' ||
        node.getAttribute('data-filtered') === 'true' ||
        node.getAttribute('data-has-next-page') === 'true' ||
        node.getAttribute('data-has-more') === 'true'
      )
        return true;
      if (item.tag === 'nav' || item.role === 'navigation' || item.tag === 'footer') {
        const selectors =
          'a:is(' + pageRelation + '),a[href*="?page="],a[href*="&page="],[class~="pagination"]';
        for (const link of node.querySelectorAll(selectors)) if (!link.closest(inactive)) return true;
      }
      if (item.tag === 'form' || item.role === 'search') {
        // A non-empty search only affects completeness. Never copy its value.
        const search = node.querySelector(
          'input[type=search],input[name=q],input[name=search],input[role=searchbox]',
        );
        if (
          search instanceof HTMLInputElement &&
          ['text', 'search'].includes(search.type) &&
          search.value.trim()
        )
          return true;
      }
      if (
        node instanceof HTMLInputElement &&
        (node.type === 'search' || (node.type === 'text' && item.role === 'searchbox')) &&
        node.value.trim()
      )
        return true;
      if (
        item.tag === 'a' &&
        (node.matches(pageRelation) ||
          /[?&](?:page|cursor|offset|after|before)=/i.test(node.getAttribute('href') || ''))
      )
        return true;
      if (item.tag !== 'a' && item.tag !== 'button' && item.role !== 'button') return false;
      const caption = dom.tidy(label || (node.firstChild?.textContent ?? '').slice(0, 120));
      return /^(?:next|previous|suivant[e]?|précédent[e]?|voir plus|charger (?:plus|la suite)|afficher plus|show more|load more)(?:\s|$|[.›…→])/i.test(
        caption,
      );
    },
    mark(item: Item) {
      // Limit each marker to its local region.
      for (let p: Item | undefined = item; p; p = p.parent) {
        markers.add(p);
        if (['section', 'main', 'article', 'body', 'table'].includes(p.tag) || p.role === 'region') break;
      }
    },
    obscured(item: Item) {
      const parent = item.parent;
      if (!parent) return;
      if (
        ['tr', 'li', 'article', 'tbody', 'thead'].includes(item.tag) ||
        ['row', 'rowgroup', 'listitem'].includes(item.role) ||
        (['div', 'section', 'p'].includes(item.tag) && (dom.card(item) || dom.list(parent)))
      )
        dom.mark(parent);
      // Missing headers could expose sensitive cells as anonymous values.
      const table = dom.nearest(parent, dom.table);
      if (
        table &&
        (item.tag === 'thead' || item.node.querySelector('th:not([scope=row]),[role="columnheader"]'))
      )
        opaqueHeaders.add(table);
    },
    hasPrivate(item: Item): boolean {
      if (item.private) return true;
      const references = item.node.getAttribute('aria-labelledby');
      if (references) {
        for (const ref of references.trim().split(/\s+/).slice(0, limits.columns)) {
          const label = ids.get(ref);
          if (
            privateName.test(ref) ||
            (label && (label.private || label.hidden || label.omitted || privateName.test(dom.text(label))))
          )
            return true;
        }
      }
      return dom.children(item).some(dom.hasPrivate);
    },
    hasPageLimit(item: Item): boolean {
      // A pager can be outside the region it controls. Local markers stop at
      // their own section in mark(), so distant sibling sections stay separate.
      for (let p: Item | undefined = item; p; p = p.parent) {
        if (markers.has(p)) return true;
      }
      return false;
    },
    scan(node: Element, parent: Item | undefined, depth: number): Item {
      const item: Item = {
        node,
        parent,
        tag: node.localName,
        role: node.getAttribute('role')?.toLowerCase() ?? '',
        parts: [],
        marker: [node.id, node.getAttribute('class'), node.getAttribute('data-testid')].join(' ').slice(0, 300),
      };
      if (++visited > limits.nodes || depth > limits.depth) {
        clipped = true;
        item.omitted = true;
        return item;
      }
      if (node.id && node.id.length < 128) ids.set(node.id, item);
      // Metadata links can occur in the body and have no rendered box.
      if (item.tag === 'link' && node.matches(pageRelation) && !node.closest(inactive)) dom.mark(item);
      if (dom.hidden(item)) {
        dom.obscured(item);
        item.hidden = true;
        return item;
      }
      if (dom.isPager(item)) dom.mark(item);
      const sortableLabel =
        (item.tag === 'button' || item.role === 'button') &&
        dom.nearest(parent, (p) => p.tag === 'th' || p.role === 'columnheader');
      if (
        (!sortableLabel && (excludedTags.has(item.tag) || excludedRoles.has(item.role))) ||
        excludedMarker.test(item.marker) ||
        node.getAttribute('aria-live') === 'assertive' ||
        (item.tag === 'header' && !dom.nearest(parent, (p) => p.tag === 'article')) ||
        (node instanceof HTMLElement && node.isContentEditable) ||
        node.hasAttribute('popover')
      ) {
        dom.obscured(item);
        item.omitted = true;
        return item;
      }
      if (
        pending.test(item.marker) ||
        pending.test(node.getAttribute('data-state') || '') ||
        pending.test(node.getAttribute('data-status') || '') ||
        ['data-pending', 'data-optimistic'].some(
          (k) => node.hasAttribute(k) && !/^(?:false|0)$/.test(node.getAttribute(k)!),
        ) ||
        (node.getAttribute('aria-busy') === 'true' &&
          (dom.card(item) || item.tag === 'tr' || item.role === 'row'))
      ) {
        dom.mark(item);
        dom.obscured(item);
        item.omitted = true;
        return item;
      }
      if (
        ['data-private', 'data-sensitive', 'data-secret'].some(
          (k) => node.hasAttribute(k) && node.getAttribute(k) !== 'false',
        ) ||
        privateName.test(
          [
            item.marker,
            node.getAttribute('aria-label'),
            node.getAttribute('data-field'),
            node.getAttribute('data-label'),
            node.getAttribute('data-column'),
            node.getAttribute('data-key'),
            node.getAttribute('title'),
            node.getAttribute('itemprop'),
            node.getAttribute('name'),
          ].join(' '),
        )
      ) {
        dom.obscured(item);
        item.private = true;
        return item;
      }
      nodes.push(item);
      // Include the rendered content of open shadows and flattened slots.
      const children =
        node instanceof HTMLSlotElement && node.assignedNodes().length
          ? node.assignedNodes()
          : (node.shadowRoot ?? node).childNodes;
      for (const child of children) {
        if (visited >= limits.nodes) {
          clipped = true;
          break;
        }
        if (
          item.tag === 'details' &&
          !node.hasAttribute('open') &&
          (!(child instanceof Element) || child.localName !== 'summary')
        )
          continue;
        if (child instanceof Element) {
          item.parts.push(dom.scan(child, item, depth + 1));
        } else if (child.nodeType === Node.TEXT_NODE) {
          visited++;
          const value = child.nodeValue || '';
          if (value.length > limits.text) {
            item.omitted = true;
            clipped = true;
            continue;
          }
          const text = dom.tidy(value);
          if (!item.textHidden && /^\s/u.test(value)) (item.spaces ??= new Set()).add(item.parts.length);
          if (!text) continue;
          if (item.textHidden) {
            dom.mark(item);
            continue;
          }
          if (privateValue.test(text)) {
            item.private = true;
            continue;
          }
          if (
            /^(?:(?:showing|displaying|affichage|page|résultats)\s+)?\d+\s*(?:[-–—]\s*\d+\s*)?(?:of|sur|\/)\s*\d+(?:\s+[\p{L}-]+)?$/iu.test(
              text,
            )
          )
            dom.mark(item);
          item.parts.push(text);
          if (/\s$/u.test(value)) (item.spaces ??= new Set()).add(item.parts.length);
        }
      }
      return item;
    },
    table(item: Item) {
      return item.tag === 'table' || ['table', 'grid', 'treegrid'].includes(item.role);
    },
    list(item: Item) {
      return (
        ['ul', 'ol'].includes(item.tag) ||
        ['list', 'feed'].includes(item.role) ||
        (item.tag !== 'li' && item.role !== 'listitem' && listMarker.test(item.marker))
      );
    },
    hasIdentity(item: Item) {
      return ['data-id', 'data-record-id', 'data-item-id', 'data-row-id'].some((k) =>
        item.node.hasAttribute(k),
      );
    },
    card(item: Item) {
      return (
        !['body', 'main'].includes(item.tag) &&
        (['article', 'li', 'dl'].includes(item.tag) ||
          ['article', 'listitem'].includes(item.role) ||
          dom.hasIdentity(item) ||
          recordMarker.test(item.marker))
      );
    },
    container(root: Item): string {
      const parts: string[] = [];
      for (let p: Item | undefined = root; p && parts.length < 5; p = p.parent) {
        const fixed = p.node.getAttribute('data-testid') || p.node.id;
        parts.push(p.tag + ':' + p.role.slice(0, 32));
        if (fixed) {
          parts.push(fixed.slice(0, 100));
          break;
        }
      }
      return parts.join('/');
    },
    region(root: Item, kind: Group['kind']): Group | undefined {
      const existing = known.get(root);
      if (existing) return existing;
      if (groups.length >= limits.groups) {
        clipped = true;
        return;
      }
      const group: Group = { root, kind, rows: [], partial: false, collection: kind !== 'cards' };
      known.set(root, group);
      groups.push(group);
      return group;
    },
    add(group: Group | undefined, item: Item) {
      if (!group) return;
      if (group.rows.length >= limits.rows) group.partial = true;
      else group.rows.push(item);
    },
  };

  const record = {
    label(raw: string | null): string {
      if (!raw || raw.length > limits.field + 12) return '';
      const key = dom.tidy(raw).replace(/[\s:*↑↓]+$/gu, '');
      if (
        !key ||
        key.length > limits.field ||
        /^(?:__.*|prototype|constructor)$/i.test(key) ||
        !/^[\p{L}\p{N}][\p{L}\p{N}'’_ ().+-]*$/u.test(key) ||
        privateName.test(key) ||
        privateValue.test(key)
      )
        return '';
      return /^(?:id|identifier|identifiant)$/i.test(key) ? 'id' : key;
    },
    named(item: Item): string {
      const node = item.node;
      for (const name of ['data-field', 'data-label', 'data-column', 'itemprop']) {
        const value = record.label(node.getAttribute(name));
        if (value) return value;
      }
      if (item.tag === 'a') {
        const href = node.getAttribute('href') || '';
        if (/^mailto:/i.test(href)) return 'email';
        if (/^tel:/i.test(href)) return 'phone';
      }
      const aria = node.getAttribute('aria-label');
      if (aria && fields.test(aria)) return record.label(aria);
      const ref = ids.get(node.getAttribute('aria-labelledby') || '');
      const text = ref && !ref.omitted ? dom.text(ref) : '';
      if (text && fields.test(text)) return record.label(text);
      for (const marker of item.marker.split(/\s+/)) {
        const name = marker.replace(
          /^(?:record|result|entry|item|card|contact|client|user|customer|task|todo)[_-]+/i,
          '',
        );
        if (fields.test(name)) return record.label(name);
      }
      return '';
    },
    put(dest: RecordData, key: string, value: string) {
      if (
        !key ||
        value.length > limits.text ||
        privateValue.test(value) ||
        Object.keys(dest).length >= limits.columns
      )
        return;
      if (key === 'id' && !record.safeId(value)) return;
      if (Object.hasOwn(dest, key)) {
        if (dest[key] === value) return;
        if (key === 'id') {
          delete dest.id;
          return;
        }
        let index = 2;
        while (Object.hasOwn(dest, key + ' ' + index)) index++;
        key += ' ' + index;
      }
      dest[key] = value;
    },
    safeId(id: string) {
      return (
        /^[\w][\w.:-]{0,79}$/.test(id) &&
        !/^(?:null|undefined|true|false|new|create|edit|status|all)$/i.test(id) &&
        !privateName.test(id) &&
        !privateValue.test(id)
      );
    },
    linkId(link: HTMLAnchorElement): string | undefined {
      if (!link.hasAttribute('href') || link.hasAttribute('download')) return;
      let url: URL;
      try {
        url = new URL(link.href);
      } catch {
        return;
      }
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol) || url.username || url.password)
        return;
      const parts = url.pathname.split('/').filter(Boolean);
      if (
        parts.some((part) =>
          /^(?:delete|remove|logout|archive|supprimer|télécharger|download|page|offset|cursor)$/i.test(part),
        )
      )
        return;
      if (/^(?:view|edit|details?|modifier|voir|fiche)$/i.test(parts.at(-1) || '')) parts.pop();
      const id = url.searchParams.get('id') || (parts.length > 1 && parts.at(-1));
      if (!id || !record.safeId(id)) return;
      return /^(?:\d+|[a-z]{1,12}[-_]\d+|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/i.test(id) ? id : undefined;
    },
    identity(dest: RecordData, row: Item) {
      const candidates = new Set<string>();
      for (const key of ['data-id', 'data-record-id', 'data-row-id', 'data-item-id']) {
        const value = row.node.getAttribute(key);
        if (value && record.safeId(value)) candidates.add(value);
      }
      if (candidates.size === 0 && !dest.id) {
        const queue = [row];
        while (queue.length) {
          const part = queue.pop()!;
          if (
            part.hidden ||
            part.private ||
            part.omitted ||
            (part !== row && (dom.list(part) || dom.table(part)))
          )
            continue;
          if (part.node instanceof HTMLAnchorElement && !dom.isPager(part)) {
            const id = record.linkId(part.node);
            if (id) candidates.add(id);
          }
          queue.push(...dom.children(part));
        }
      }
      if (candidates.size === 1) record.put(dest, 'id', candidates.values().next().value!);
      else if (candidates.size > 1) delete dest.id;
    },
    emit(dest: RecordData, words: string[], group: Group, records: RecordData[]) {
      const text = dom.tidy(words.join(' '));
      if (text && text.length <= limits.record && !privateValue.test(text) && !privateName.test(text))
        dest.__text = text;
      else if (text) group.partial = true;
      if (!Object.keys(dest).some((k) => k !== 'id' && (dest[k] || dest.id))) {
        group.partial = true;
        return;
      }
      const size = Object.entries(dest).reduce((n, [key, value]) => n + key.length + String(value).length, 0);
      if (size > limits.record || chars + size > limits.chars) {
        group.partial = true;
        return;
      }
      chars += size;
      records.push(dest);
    },
    pair(text: string): [string, string] | null {
      const pair = /^([^:]{1,48})\s*:(\s*)(.+)$/.exec(text);
      const key = record.label(pair?.[1] ?? null);
      if (!key || !pair || (!pair[2] && !fields.test(key)) || pair[3].includes(': ')) return null;
      return [key, pair[3]];
    },
    linksOnly(item: Item): boolean {
      if (item.hidden || item.private || item.omitted || dom.list(item) || dom.table(item)) return true;
      if (item.tag === 'a') return !record.named(item);
      return item.parts.every((part) => typeof part !== 'string' && record.linksOnly(part));
    },
    inline(item: Item): boolean {
      return dom
        .children(item)
        .every(
          (child) =>
            child.hidden ||
            child.omitted ||
            (!child.block &&
              child.tag !== 'a' &&
              !record.named(child) &&
              !dom.card(child) &&
              !dom.list(child) &&
              !dom.table(child) &&
              !actions.test(dom.text(child, true)) &&
              record.inline(child)),
        );
    },
    cardPart(item: Item, dest: RecordData, words: string[]): void {
      if (item.hidden || item.private || item.omitted || dom.table(item) || dom.list(item)) return;
      const text = dom.text(item, true);
      if (!text || actions.test(text)) return;
      const children = dom.children(item);
      const named = children.length > 1 && dom.card(item) ? '' : record.named(item);
      const inline = children.length > 0 && !named && record.inline(item);
      const first = item.parts[0];
      const caption =
        inline &&
        text.indexOf(':') === text.lastIndexOf(':') &&
        (typeof first === 'string' ? first : dom.text(first, true)).includes(':');
      // A class such as "email" often encloses both the label and its value.
      if ((item.parts.length === 1 || named || caption) && text.length <= limits.text) {
        const pair = record.pair(text);
        if (pair && (!named || named.toLowerCase() === pair[0].toLowerCase())) {
          record.put(dest, pair[0], pair[1]);
          return;
        }
      }
      if (named && text.length <= limits.text) {
        record.put(dest, named, text);
        return;
      }
      if (!children.length || (inline && !text.includes(':'))) {
        words.push(text);
        return;
      }
      let term: string | undefined;
      let label: string | undefined;
      for (const part of item.parts) {
        const value = typeof part === 'string' ? part : dom.text(part, true);
        if (label && value && !value.endsWith(':') && !record.pair(value) && !actions.test(value)) {
          record.put(dest, label, value);
          label = undefined;
          continue;
        }
        label = undefined;
        if (value.endsWith(':') && record.label(value)) {
          label = record.label(value);
          continue;
        }
        if (typeof part === 'string') {
          const pair = record.pair(part);
          if (pair) record.put(dest, pair[0], pair[1]);
          else words.push(part);
          continue;
        }
        if (part.tag === 'dt') {
          term = record.label(value);
          continue;
        }
        if (part.tag === 'dd' && term !== undefined) {
          if (term && !part.omitted && !part.private && !part.hidden) record.put(dest, term, value);
          continue;
        }
        term = undefined;
        record.cardPart(part, dest, words);
      }
    },
    cards(group: Group): RecordData[] {
      const records: RecordData[] = [];
      for (const item of group.rows) {
        const text = dom.text(item, true);
        const tokens = dom.text(item);
        if (emptyMessage.test(text) || emptyMessage.test(tokens)) continue;
        if (
          !text ||
          text.length > limits.record ||
          dom.hasPrivate(item) ||
          [text, tokens].some(
            (value) => privateName.test(value) || privateValue.test(value) || dom.transient(value),
          )
        ) {
          group.partial = true;
          continue;
        }
        const dest: RecordData = {};
        const words: string[] = [];
        record.identity(dest, item);
        // Bare links in a menu do not form a list of records. A link to an
        // identifiable item may be the only visible data in a compact list.
        if (!dest.id && record.linksOnly(item)) {
          group.partial = true;
          continue;
        }
        record.cardPart(item, dest, words);
        record.emit(dest, words, group, records);
      }
      return records;
    },
  };

  type Placed = { cell: Item; start: number; span: number };
  const tables = {
    header(cell: Item) {
      return cell.role === 'columnheader' || (cell.tag === 'th' && cell.node.getAttribute('scope') !== 'row');
    },
    opaque(cell: Item): boolean {
      if (dom.hasPrivate(cell) || cell.hidden || cell.omitted) return true;
      const text = dom.text(cell, true);
      return (
        privateName.test(text) ||
        privateName.test(dom.text(cell)) ||
        (!text &&
          (cell.textHidden || cell.node.childElementCount > 0) &&
          !cell.node.hasAttribute('aria-label') &&
          !record.named(cell))
      );
    },
    label(cell: Item): string {
      if (tables.opaque(cell)) return '';
      const text = dom.text(cell, true);
      return record.label(text) || record.label(cell.node.getAttribute('aria-label')) || record.named(cell);
    },
    cells(row: Item): Item[] {
      const cells: Item[] = [];
      const stack = dom.children(row).reverse();
      while (stack.length && cells.length <= limits.columns) {
        const cell = stack.pop()!;
        if (
          ['th', 'td'].includes(cell.tag) ||
          ['cell', 'gridcell', 'rowheader', 'columnheader'].includes(cell.role)
        )
          cells.push(cell);
        else if (row.role === 'row' && cell.role !== 'row' && !dom.table(cell))
          stack.push(...dom.children(cell).reverse());
      }
      return cells;
    },
    vertical(rows: Item[][], group: Group): RecordData[] {
      const result: RecordData = {};
      const records: RecordData[] = [];
      for (const [term, def] of rows) {
        const key = tables.label(term);
        const value = dom.text(def, true);
        if (
          key &&
          !def.hidden &&
          !dom.hasPrivate(def) &&
          !def.omitted &&
          !privateName.test(value) &&
          !privateValue.test(dom.text(def)) &&
          !dom.transient(value) &&
          (value || !def.node.childElementCount)
        )
          record.put(result, key, value);
      }
      group.collection = false;
      record.identity(result, group.root);
      record.emit(result, [], group, records);
      return records;
    },
    read(group: Group): RecordData[] {
      const records: RecordData[] = [];
      const rows = group.rows
        .map((row) => ({ row, cells: tables.cells(row) }))
        .filter(({ cells }) => cells.length);
      if (
        rows.length &&
        rows.every(
          ({ cells, row }) =>
            cells.length === 2 &&
            !dom.hasIdentity(row) &&
            (cells[0].tag === 'th' ||
              cells[0].role === 'rowheader' ||
              (rows.length > 1 && fields.test(tables.label(cells[0])))) &&
            !tables.header(cells[1]) &&
            cells[0].node.getAttribute('scope') !== 'col' &&
            !dom.nearest(row.parent, (j) => j.tag === 'thead'),
        )
      ) {
        return tables.vertical(
          rows.map((r) => r.cells),
          group,
        );
      }

      // Keep one path per physical column. Rowspans reserve positions across
      // header levels, and parent labels qualify ambiguous leaf names.
      const labels: string[][] = [];
      const ignored = new Set<number>();
      const filledUntil: number[] = [];
      let body = false;
      for (const [i, { row, cells }] of rows.entries()) {
        if (dom.nearest(row.parent, (j) => j.tag === 'tfoot')) continue;
        const inferred =
          i === 0 &&
          rows.length > 1 &&
          !dom.hasIdentity(row) &&
          cells.length >= 2 &&
          rows[1].cells.length === cells.length &&
          cells.every((c) => c.tag === 'td' && (fields.test(tables.label(c)) || tables.label(c) === 'id'));
        const heading =
          inferred ||
          !!dom.nearest(row.parent, (j) => j.tag === 'thead') ||
          cells.every((c) => tables.header(c)) ||
          cells.some((c) => c.role === 'columnheader');
        // A row of plain cells may be an unmarked header. Without a visible
        // schema we cannot tell which later values belong to a secret label.
        if (
          !heading &&
          !body &&
          !labels.length &&
          cells.some((c) => dom.hasPrivate(c) || privateName.test(dom.text(c)))
        ) {
          group.partial = true;
          return [];
        }
        if (!heading && !body) {
          body = true;
          filledUntil.length = 0;
        }
        const placed: Placed[] = [];
        let cursor = 0;
        for (const cell of cells) {
          while ((filledUntil[cursor] || 0) > i) cursor++;
          const n = cell.node;
          const offset = Number(n.getAttribute('aria-colindex'));
          if (Number.isSafeInteger(offset) && offset > 0) cursor = Math.max(cursor, offset - 1);
          const span = Number(n.getAttribute('colspan') || n.getAttribute('aria-colspan') || '1');
          const height = Number(n.getAttribute('rowspan') || n.getAttribute('aria-rowspan') || '1');
          if (
            !Number.isSafeInteger(span) ||
            span < 1 ||
            cursor + span > limits.columns ||
            !Number.isSafeInteger(height) ||
            height < 1
          ) {
            group.partial = true;
            if (heading) return [];
            break;
          }
          for (let j = cursor; j < cursor + span; j++) {
            if ((filledUntil[j] || 0) > i) group.partial = true;
            filledUntil[j] = i + height;
          }
          if (!heading && height > 1) group.partial = true;
          placed.push({ cell, start: cursor, span });
          cursor += span;
        }
        if (heading) {
          for (const { cell, start, span } of placed) {
            const name = tables.label(cell);
            for (let col = start; col < start + span; col++) {
              if (tables.opaque(cell)) ignored.add(col);
              if (name) (labels[col] ??= []).push(name);
            }
          }
          continue;
        }
        const dest: RecordData = {};
        const words: string[] = [];
        if (cells.length === 1 && emptyMessage.test(dom.text(cells[0]))) continue;
        if (
          (cells.length === 1 && dom.transient(dom.text(cells[0]))) ||
          placed.some(
            ({ cell: c, start }) =>
              !ignored.has(start) &&
              (dom.hasPrivate(c) || (!labels.length && c.hidden) || privateName.test(dom.text(c))),
          )
        ) {
          group.partial = true;
          continue;
        }
        for (const { cell, start, span } of placed) {
          if (cell.private || cell.hidden || cell.omitted || ignored.has(start)) continue;
          const value = dom.text(cell, true);
          if (!value && (cell.textHidden || cell.node.childElementCount)) continue;
          if (
            value.length > limits.text ||
            privateValue.test(value) ||
            privateValue.test(dom.text(cell)) ||
            privateName.test(value)
          )
            continue;
          if (value.includes(' ') && dom.transient(value)) {
            group.partial = true;
            continue;
          }
          if (span > 1) {
            group.partial = true;
            continue;
          }
          const refIds = cell.node.getAttribute('headers');
          let reference: string | undefined;
          if (refIds) {
            const keys = refIds
              .trim()
              .split(/\s+/)
              .slice(0, limits.columns)
              .map((id) => ids.get(id));
            if (keys.some((key) => !key || tables.opaque(key))) continue;
            reference = tables.label(keys.at(-1)!);
          }
          const path = labels[start];
          let header = path?.at(-1);
          if (header && path && path.length > 1 && labels.some((p, j) => j !== start && p?.at(-1) === header))
            header = record.label(path.join(' ')) || header;
          const key = reference || record.named(cell) || header;
          if (key) record.put(dest, key, value);
          else if (value && !actions.test(value)) words.push(value);
        }
        record.identity(dest, row);
        record.emit(dest, words, group, records);
      }
      return records;
    },
  };

  if (!document.body) return [];
  dom.scan(document.body, undefined, 0);
  // Count nested records bottom-up (0, 1, many). A layout wrapper can have
  // any number of intermediary divs. Never join two entities into one match.
  const nested = new Map<Item, number>();
  const freeCards = new Map<Item, number>();
  for (let i = nodes.length - 1; i > 0; i--) {
    const item = nodes[i];
    const parent = item.parent;
    if (!parent) continue;
    const region = dom.table(item) || dom.list(item);
    const card = dom.card(item) && item.tag !== 'dl';
    const count = region ? 2 : Math.max(nested.get(item) || 0, card ? 1 : 0);
    if (count) nested.set(parent, Math.min(2, (nested.get(parent) || 0) + count));
    // A nested list is a separate source. Repeated bare cards share the
    // nearest wrapper as their collection boundary.
    const free = region ? 0 : card ? 1 : freeCards.get(item) || 0;
    if (free) freeCards.set(parent, Math.min(2, (freeCards.get(parent) || 0) + free));
  }
  const selected = new Set<Item>();
  for (const item of nodes) {
    if (dom.table(item)) {
      dom.region(item, 'table');
      continue;
    }
    const table = dom.nearest(item.parent, dom.table);
    if (table) {
      if (item.tag === 'tr' || item.role === 'row') dom.add(known.get(table), item);
      continue;
    }
    if (dom.list(item)) {
      dom.region(item, 'list');
      continue;
    }
    if (
      freeCards.get(item) === 2 ||
      (nested.get(item) === 2 && item.tag !== 'li' && item.role !== 'listitem' && !dom.hasIdentity(item))
    )
      continue;
    const list = dom.nearest(item.parent, (p) => selected.has(p) || dom.list(p));
    if (list && selected.has(list)) continue;
    if (
      list &&
      (dom.card(item) ||
        (item.parent === list &&
          (/^(?:div|p|section)$/.test(item.tag) || /(?:^|[-_\s])row(?:$|\s)/i.test(item.marker)) &&
          !nested.has(item)))
    ) {
      selected.add(item);
      dom.add(known.get(list), item);
    } else if (dom.card(item) && item.parent && item.tag !== 'li') {
      selected.add(item);
      const boundary = dom.nearest(
        item.parent,
        (p) =>
          freeCards.get(p) === 2 ||
          !!p.node.id ||
          p.role === 'region' ||
          ['main', 'section', 'article', 'body'].includes(p.tag),
      );
      const root = boundary && freeCards.get(boundary) === 2 ? boundary : item.parent;
      dom.add(dom.region(root, 'cards'), item);
    }
  }

  const results: ReadSample[] = [];
  const ordinals = new Map<string, number>();
  for (const group of groups) {
    const { root, kind, rows } = group;
    if (opaqueHeaders.has(root)) continue;
    if (kind === 'cards') group.collection = rows.length > 1;
    const prefix = kind + '|' + dom.container(root);
    const index = (ordinals.get(prefix) || 0) + 1;
    ordinals.set(prefix, index);
    const key = location.pathname.slice(0, 512) + '|' + prefix + '|' + index;
    const records = kind === 'table' ? tables.read(group) : record.cards(group);
    if (
      !records.length &&
      (kind === 'cards' || group.partial || (kind === 'list' && !rows.length && dom.text(root)))
    )
      continue;
    if (root.role === 'treegrid' || queryPartial || clipped || dom.hasPageLimit(root)) group.partial = true;
    for (const row of [root, ...rows]) {
      const node = row.node;
      for (const key of [
        'aria-setsize',
        'aria-posinset',
        'data-total-count',
        'data-total',
        'data-row-count',
        'aria-rowcount',
        'aria-rowindex',
      ]) {
        const raw = node.getAttribute(key);
        if (raw === null) continue;
        const total = Number(raw);
        if (total < 0 || total > (key.startsWith('aria-row') ? rows.length : records.length))
          group.partial = true;
      }
    }
    results.push({
      source: 'html',
      key,
      records,
      partial: group.partial,
      shape: group.collection ? 'collection' : 'detail',
      linked: false,
    });
  }
  return results;
}
