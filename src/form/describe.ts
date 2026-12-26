/**
 * DOM inventory in one browser round trip. No values of existing text fields
 * leave the page. Helpers must stay inside this function for Playwright.
 */
export interface NodeRef {
  selector: string;
  tag: string;
  name: string;
  id: string;
  type: string;
  label: string;
  title: string;
  testId: string;
}
export interface Choice {
  value: string;
  label: string;
  selected?: boolean;
}
export interface Control extends NodeRef {
  groupLabel: string;
  required: boolean;
  disabled: boolean;
  /** aria-disabled blocks interaction but does not exclude a native form value. */
  nativeDisabled?: boolean;
  readonly: boolean;
  autocomplete: string;
  placeholder: string;
  inputMode: string;
  existing: boolean;
  min: string;
  max: string;
  minLength: number;
  maxLength: number;
  step: string;
  pattern: string;
  options: Choice[];
  checked: boolean;
  suggestion: boolean;
}
export interface Submitter extends NodeRef {
  disabled: boolean;
  native: boolean;
  unsafe: boolean;
  path: string;
  method: string;
  signals: string[];
  explicit: boolean;
}
export interface Surface {
  selector: string;
  native: boolean;
  hints: string[];
  /** Only the hidden routing commands already present in the private hints. */
  operationHints?: string[];
  pagePath: string;
  secretControl: 'credentials' | 'payment' | null;
  controls: Control[];
  submitters: Submitter[];
  defaultSubmitter: string | null;
  overrideMethod: string;
  recordId: boolean;
  index: number;
}
export type Inventory = { surfaces: Surface[]; truncated: boolean };

export function describe({
  explicitForm,
  explicitButton,
}: {
  explicitForm?: Element | null;
  explicitButton?: Element | null;
}): Inventory {
  const controls: Element[] = [];
  const forms: Element[] = [];
  const methods = new Map<Element, string>();
  const ids = new Set<Element>();
  const operations = new Map<Element, string[]>();
  const groups = new Map<Element, { fields: Element[]; buttons: Element[] }>();
  let truncated = false;
  let visited = 0;
  const util = {
    attr(el: Element | null, name: string) {
      return el?.getAttribute(name)?.trim().slice(0, 180) || '';
    },
    clean(text: string | undefined | null) {
      return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
    },
    // Keep only routing signals, not arbitrary parameters or page fragments.
    // Hash routers and query-based CRUD screens often omit <form action>.
    route(url: URL): string {
      const paths = [url.pathname];
      const params = [url.searchParams];
      if (/^#!?\//.test(url.hash)) {
        const [path, query] = url.hash.replace(/^#!/, '#').slice(1).split('?', 2);
        paths.push(path);
        if (query) params.push(new URLSearchParams(query));
      }
      const parts = paths.map((path) => {
        try {
          return decodeURIComponent(path).slice(0, 240);
        } catch {
          return path.slice(0, 240);
        }
      });
      for (const query of params)
        for (const [key, value] of query) {
          if (/^(?:_?action|_?method|intent|operation|mode|command)$/i.test(key))
            parts.push(value.slice(0, 80));
        }
      return parts.join(' ');
    },
    // Traversal order includes open shadows, but never enters a frame.
    collect(root: Document | ShadowRoot): void {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      while (walk.nextNode() && !truncated) {
        const el = walk.currentNode as Element;
        if (el.matches('form, [role=form]')) forms.push(el);
        if (
          el.matches(
            'input,select,textarea,button,[role=button],[contenteditable=true],[contenteditable=""],[role=textbox]',
          )
        )
          controls.push(el);
        if (++visited > 100_000 || controls.length > 16_384 || forms.length > 8_192) {
          truncated = true;
          return;
        }
        if (el.shadowRoot) util.collect(el.shadowRoot);
      }
    },
    parent(el: Element): Element | null {
      return el.parentElement ?? ((el.getRootNode() as ShadowRoot).host || null);
    },
    closest(el: Element, selector: string): Element | null {
      let node: Element | null = el;
      while (node) {
        const match: Element | null = node.closest(selector);
        if (match) return match;
        node = (node.getRootNode() as ShadowRoot).host || null;
      }
      return null;
    },
    visible(el: Element) {
      if (util.closest(el, '[hidden],[inert],[aria-hidden="true"]')) return false;
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (
        style.display === 'none' ||
        style.visibility !== 'visible' ||
        (style.pointerEvents === 'none' && !util.disabled(el)) ||
        style.clip === 'rect(0px, 0px, 0px, 0px)' ||
        /^inset\(50%/.test(style.clipPath) ||
        rect.width < 2 ||
        rect.height < 2 ||
        rect.right + scrollX <= 0 ||
        rect.bottom + scrollY <= 0
      )
        return false;
      if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        return false;
      return true;
    },
    nativeOwner(el: Element): HTMLFormElement | null {
      const owner = (el as HTMLInputElement).form;
      if (owner instanceof HTMLFormElement) return owner;
      if (el.hasAttribute('form')) return null;
      return util.closest(el, 'form') as HTMLFormElement | null;
    },
    selector(el: Element): string {
      const parts: string[] = [];
      let node: Element | null = el;
      while (node) {
        let i = 1;
        let sib = node.previousElementSibling;
        while (sib) {
          if (sib.localName === node.localName) i++;
          sib = sib.previousElementSibling;
        }
        // Keep application text and arbitrary attributes out of CSS selectors.
        parts.unshift(CSS.escape(node.localName) + ':nth-of-type(' + i + ')');
        if (node.parentElement) parts.unshift(' > ');
        else if ((node.getRootNode() as ShadowRoot).host) parts.unshift(' ');
        node = util.parent(node);
      }
      return 'css=' + parts.join('');
    },
    nearestLabel(el: Element) {
      const labelledBy = util.attr(el, 'aria-labelledby');
      const root = el.getRootNode() as Document | ShadowRoot;
      const refs = labelledBy
        .split(/\s+/)
        .filter(Boolean)
        .map((id) => root.getElementById(id)?.textContent || '');
      const native = (el as HTMLInputElement).labels;
      // Exclude option text and current field values from wrapping labels.
      const labels = Array.from(native || []).map((label) => {
        const walk = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
        const text: string[] = [];
        while (walk.nextNode()) {
          const parent = walk.currentNode.parentElement;
          if (parent && !parent.closest('select,textarea,button,script,style,[aria-hidden=true]'))
            text.push(walk.currentNode.textContent || '');
        }
        return text.join(' ');
      });
      return (
        util.clean(refs.join(' ')) || util.clean(util.attr(el, 'aria-label')) || util.clean(labels.join(' '))
      );
    },
    ref(el: Element): NodeRef {
      const host = (el.getRootNode() as ShadowRoot).host;
      const tag = el.localName;
      const type = (el as HTMLInputElement).type || util.attr(el, 'role') || tag;
      return {
        tag,
        type,
        selector: util.selector(el),
        name: util.attr(el, 'name') || util.attr(host, 'name'),
        id: util.attr(el, 'id'),
        label: util.nearestLabel(el) || (host ? util.nearestLabel(host) : ''),
        title: util.attr(el, 'title'),
        testId: util.attr(el, 'data-testid'),
      };
    },
    disabled(el: Element) {
      return el.matches(':disabled') || !!util.closest(el, '[aria-disabled=true]');
    },
    button(el: Element): boolean {
      return el.matches('button,input[type=submit],input[type=button],input[type=image],[role=button]');
    },
    field(el: Element): Control {
      const f = el as HTMLInputElement;
      const ref = util.ref(el);
      const type = ref.type;
      const group = util.closest(el, 'fieldset,[role=radiogroup],[role=group]');
      const groupLabel = group
        ? util.nearestLabel(group) || util.clean(group.querySelector(':scope > legend')?.textContent)
        : '';
      const disabled = util.disabled(el);
      const readonly = f.readOnly || util.attr(el, 'aria-readonly') === 'true';
      const options: Choice[] = [];
      let existing = false;
      if (el instanceof HTMLSelectElement) {
        const selected = Array.from(el.selectedOptions).filter(
          (opt) => !opt.matches(':disabled') && opt.value.trim(),
        );
        existing = selected.length > 0;
        for (const opt of Array.from(el.options)) {
          // A scalar comparison cannot represent several submitted values.
          // Do not clear a pre-existing multiselection to manufacture one.
          if (el.multiple && selected.length > 1) break;
          if (!opt.value.trim() || opt.matches(':disabled') || opt.hidden) continue;
          if (opt.value.length > 180) continue;
          options.push({ value: opt.value, label: util.clean(opt.label), selected: opt.selected });
          if (options.length >= 60) break;
        }
      } else if (type === 'radio') {
        if (f.value.length <= 180) options.push({ value: f.value, label: ref.label, selected: f.checked });
      } else if (type === 'file') {
        existing = (f.files?.length || 0) > 0;
      } else if (type !== 'password' && type !== 'checkbox') {
        existing = !!(f.value || el.textContent || '').trim();
      }
      return {
        ...ref,
        groupLabel,
        required: f.required || util.attr(el, 'aria-required') === 'true',
        disabled,
        nativeDisabled: el.matches(':disabled'),
        readonly,
        options,
        existing,
        checked: !!f.checked,
        autocomplete: util.attr(el, 'autocomplete'),
        placeholder: util.attr(el, 'placeholder'),
        inputMode: util.attr(el, 'inputmode'),
        min: util.attr(el, 'min'),
        max: util.attr(el, 'max'),
        minLength: f.minLength ?? -1,
        maxLength: f.maxLength ?? -1,
        step: util.attr(el, 'step'),
        pattern: util.attr(el, 'pattern'),
        suggestion: !!(
          f.list ||
          util.closest(el, '[role=combobox],[aria-autocomplete],[aria-expanded=true],[aria-activedescendant]')
        ),
      };
    },
    submitter(el: Element, owner: Element): Submitter {
      const ref = util.ref(el);
      const action = el.hasAttribute('formaction')
        ? el.getAttribute('formaction')
        : owner.getAttribute('action');
      const target = (
        el.getAttribute('formtarget') ??
        owner.getAttribute('target') ??
        document.querySelector('base[target]')?.getAttribute('target') ??
        ''
      )
        .trim()
        .toLowerCase();
      const method = (el.getAttribute('formmethod') || owner.getAttribute('method') || '').toLowerCase();
      let unsafe = !!target && target !== '_self';
      let path = '';
      const signals: string[] = [];
      if (action && action.trim()) {
        try {
          const url = new URL(action, document.baseURI);
          unsafe ||=
            !['http:', 'https:'].includes(url.protocol) ||
            url.origin !== location.origin ||
            !!(url.username || url.password);
          path = util.route(url);
        } catch {
          unsafe = true;
        }
      }
      const buttonText = el instanceof HTMLInputElement ? el.value : (el as HTMLElement).innerText;
      signals.push(util.clean(buttonText), util.attr(el, 'value'));
      return {
        ...ref,
        label: ref.label || util.clean(buttonText),
        disabled: util.disabled(el),
        native: ref.type === 'submit' && util.nativeOwner(el) === owner,
        path,
        method,
        signals,
        unsafe:
          unsafe ||
          ref.type === 'image' ||
          ref.type === 'reset' ||
          method === 'dialog' ||
          method === 'delete' ||
          el.localName === 'a',
        explicit: el === explicitButton,
      };
    },
  };
  util.collect(document);
  if (truncated) return { surfaces: [], truncated: true };

  const fields = new Set<Element>();
  const fieldOwners = new Set<Element>();
  const looseParents = new Set<Element>();
  for (const el of controls) {
    if (el instanceof HTMLInputElement && el.type === 'hidden') {
      const owner = util.nativeOwner(el);
      if (owner && el.name.toLowerCase() === '_method' && /^(put|patch|delete)$/i.test(el.value))
        methods.set(owner, el.value.toLowerCase());
      if (owner && /^(?:id|record_?id|pk)$/i.test(el.name) && !/^(?:|0|new|null)$/i.test(el.value.trim()))
        ids.add(owner);
      if (owner && /^(?:_?action|intent|operation|mode|command)$/i.test(el.name)) {
        if (!operations.has(owner)) operations.set(owner, []);
        operations.get(owner)!.push(el.value.slice(0, 80));
      }
      if (
        owner &&
        /^(?:send|notify|invite|subscribe|newsletter|broadcast)(?:_?(?:email|sms|notification|confirmation|invite))?$/i.test(
          el.name,
        ) &&
        !/^(?:|0|false|off|no)$/i.test(el.value.trim())
      ) {
        if (!operations.has(owner)) operations.set(owner, []);
        operations.get(owner)!.push('send');
      }
      continue;
    }
    if (util.button(el) || el.matches('input[type=reset]') || !util.visible(el)) continue;
    fields.add(el);
    const owner = util.nativeOwner(el) || util.closest(el, '[role=form]');
    if (owner) fieldOwners.add(owner);
    else if (!el.hasAttribute('form')) {
      let parent = util.parent(el);
      while (parent && parent !== document.documentElement) {
        looseParents.add(parent);
        parent = util.parent(parent);
      }
    }
  }

  // Ignore unrelated row actions, even on long tables with a form per row.
  // An SPA without form elements uses the nearest shared, visible panel.
  const buttons = new Set<Element>();
  const looseButtons = new Map<Element, Element[]>();
  for (const el of controls) {
    if (!util.button(el)) continue;
    const owner = util.nativeOwner(el) || util.closest(el, '[role=form]');
    if (owner && !fieldOwners.has(owner)) continue;
    if (!owner && !looseParents.size) continue;
    if (!util.visible(el)) continue;
    if (owner || explicitForm?.contains(el)) buttons.add(el);
    else if (!el.hasAttribute('form')) {
      if (explicitButton && el !== explicitButton) continue;
      const desc =
        util.attr(el, 'aria-label') || util.clean((el as HTMLElement).innerText) || util.attr(el, 'title');
      if (el !== explicitButton && /^(?:×|✕|clear|reset|cancel|annuler|effacer|fermer|close)$/i.test(desc))
        continue;
      let parent = util.parent(el);
      while (parent && parent !== document.documentElement) {
        if (looseParents.has(parent)) {
          if (!looseButtons.has(parent)) looseButtons.set(parent, []);
          looseButtons.get(parent)!.push(el);
        }
        parent = util.parent(parent);
      }
    }
  }

  for (const el of [...fields, ...buttons]) {
    const owner = util.nativeOwner(el);
    let container: Element | null = owner || util.closest(el, '[role=form]');
    if (explicitForm && container !== explicitForm && !container && explicitForm.contains(el))
      container = explicitForm;
    if (!container && !el.hasAttribute('form')) {
      let cursor = util.parent(el);
      while (cursor && cursor !== document.documentElement) {
        if (looseButtons.has(cursor)) {
          container = cursor;
          break;
        }
        cursor = util.parent(cursor);
      }
    }
    if (!container || (explicitForm && container !== explicitForm)) continue;
    if (!groups.has(container))
      groups.set(container, { fields: [], buttons: looseButtons.get(container) || [] });
    const group = groups.get(container)!;
    if (fields.has(el)) group.fields.push(el);
    else group.buttons.push(el);
  }

  const surfaces: Surface[] = [];
  const pagePath = util.route(new URL(location.href));
  for (const [el, g] of groups) {
    if (!g.fields.length || (explicitButton && !g.buttons.includes(explicitButton))) continue;
    if (g.buttons.length > 128 || g.fields.length > 256 || surfaces.length >= 128)
      return { surfaces: [], truncated: true };
    const native = el instanceof HTMLFormElement;
    const defaults = native
      ? controls.filter(
          (btn) =>
            btn.matches('button,input[type=submit],input[type=image]') &&
            ['submit', 'image'].includes((btn as HTMLInputElement).type) &&
            util.nativeOwner(btn) === el,
        )
      : [];
    const defaultSubmitter = defaults.length === 1 ? util.selector(defaults[0]) : null;
    const heading = el.querySelector('legend,h1,h2,h3,[role=heading]');
    const preceding = el.previousElementSibling;
    const hints = [
      util.attr(el, 'id'),
      util.attr(el, 'name'),
      util.attr(el, 'aria-label'),
      ...(operations.get(el) || []),
      util.clean(heading?.textContent),
      preceding?.matches('h1,h2,h3,[role=heading]') ? util.clean(preceding.textContent) : '',
    ];
    if (!forms.includes(el)) forms.push(el);
    const secret = controls.find(
      (control) =>
        control.matches('input[type=password],input[autocomplete^="cc-"]') &&
        ((native && util.nativeOwner(control) === el) || (!native && el.contains(control))),
    );
    surfaces.push({
      selector: util.selector(el),
      native,
      hints,
      operationHints: operations.get(el),
      defaultSubmitter,
      pagePath,
      secretControl: secret ? (secret.matches('input[type=password]') ? 'credentials' : 'payment') : null,
      controls: g.fields.map((x) => util.field(x)),
      submitters: g.buttons.map((x) => util.submitter(x, el)),
      overrideMethod: methods.get(el) || '',
      recordId: ids.has(el),
      index: forms.indexOf(el) + 1,
    });
  }
  return { surfaces, truncated: false };
}
