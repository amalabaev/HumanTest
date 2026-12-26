import type { Locator, Page } from 'playwright';
import { describe, type Control, type NodeRef } from './describe';
import { aliasesFor, chooseSurface, readyToCreate, words, type Selection, type Target } from './intent';
import type { FormIssue, FormOptions, FormPlan, FormResult, Gesture, Performed, PlannedField } from './types';
import { countUnchecked, propose, validCandidates } from './values';

export type * from './types';

const TIMEOUT = 2_500;
interface State {
  page: Page;
  options: FormOptions;
  target: Target;
  controls: Control[];
  planned: Set<number>;
  origin: string;
  phase: 'initial' | 'filling' | 'ready' | 'consumed';
  gesture?: Gesture;
}

// Plans are short lived, private to one page and never reusable after submission.
const states = new WeakMap<FormPlan, State>();
const fail = (reason: FormIssue) => ({ ok: false as const, reason });
const ok = { ok: true } as const;
const editing = { ok: false, reason: 'sensitive-action', detail: 'editing' } as const;

async function inspect(page: Page, options: FormOptions): Promise<Selection> {
  const explicitForm = options.form ? page.locator(options.form) : undefined;
  const explicitButton = options.submit ? page.locator(options.submit) : undefined;
  if (explicitForm) {
    const n = await explicitForm.count();
    if (n !== 1) return fail(n ? 'multiple-forms' : 'no-form');
  }
  if (explicitButton && (await explicitButton.count()) !== 1) return fail('ambiguous-submit');
  const el = await explicitForm?.elementHandle({ timeout: TIMEOUT });
  try {
    const btn = await explicitButton?.elementHandle({ timeout: TIMEOUT });
    try {
      const { surfaces, truncated } = await page.evaluate(describe, { explicitForm: el, explicitButton: btn });
      if (truncated) return fail('unsupported-control');
      const selected =
        options.index === undefined ? surfaces : surfaces.filter((s) => s.index === options.index);
      return chooseSurface(selected);
    } finally {
      await btn?.dispose();
    }
  } finally {
    await el?.dispose();
  }
}

async function locate(page: Page, ref: NodeRef, button = false): Promise<Locator> {
  const anchor = page.locator(ref.selector);
  // Accessible labels survive most re-renders. Confirm they locate the exact
  // inspected control, including on pages containing similarly named fields.
  const candidates: Locator[] = [];
  if (ref.label)
    candidates.push(
      button
        ? page.getByRole('button', { name: ref.label, exact: true })
        : page.getByLabel(ref.label, { exact: true }),
    );
  if (ref.testId) candidates.push(page.getByTestId(ref.testId));
  if (/^[\w:.-]+$/.test(ref.id)) candidates.push(page.locator('[id="' + ref.id + '"]'));
  if (/^[\w:.-]+$/.test(ref.name)) candidates.push(page.locator(ref.tag + '[name="' + ref.name + '"]'));
  for (const candidate of candidates) {
    if ((await candidate.count()) === 1 && (await anchor.and(candidate).count()) === 1) return candidate;
  }
  return anchor;
}

export async function discoverForm(page: Page, options: FormOptions): Promise<FormResult> {
  if (typeof options?.token !== 'string' || !/^[a-z0-9]{6,32}$/.test(options.token))
    return fail('required-input');
  try {
    const result = await inspect(page, options);
    if (!result.ok) return result;
    const { target } = result;
    const prepared = propose(target.surface.controls, options.token);
    if (!prepared.ok) return prepared;
    if (prepared.items.length > 30) return fail('unsupported-control');
    const acceptable = await page.evaluate(validCandidates, prepared.items);
    const fields: PlannedField[] = [];
    const controls: Control[] = [];
    for (const [i, item] of prepared.items.entries()) {
      const chosen = acceptable[i];
      if (!chosen) {
        if (item.field.required) return fail('required-input');
        continue;
      }
      const field = item.field;
      const simple = field.tag === 'input' && ['text', 'email', 'tel', 'url', 'search'].includes(field.type);
      const canPressEnter = simple && !field.suggestion && target.fieldEnter;
      fields.push({
        key: 'f' + (fields.length + 1),
        aliases: aliasesFor(field, item.kind),
        controlLabel: field.label || undefined,
        kind: item.kind,
        ...chosen,
        ...(item.confirmationOf !== undefined ? { confirmation: true as const } : {}),
        locator: await locate(page, field),
        canPressEnter,
        canType: (simple || field.tag === 'textarea') && !field.existing,
      });
      controls.push(field);
    }
    if (!fields.length) return fail('unsupported-control');
    let enterIndex: number | null = null;
    let typeIndex: number | null = null;
    let weight = -1;
    for (const [i, f] of fields.entries()) {
      if (f.canPressEnter) enterIndex = i;
      const rank = f.kind === 'phone' ? 3 : f.kind === 'email' ? 2 : f.distinctive ? 1 : 0;
      if (f.canType && rank > weight) {
        typeIndex = i;
        weight = rank;
      }
    }
    const planned = new Set(controls.map((control) => target.surface.controls.indexOf(control)));
    const plan: FormPlan = {
      fields,
      unchecked: countUnchecked(target.surface.controls, planned),
      scope: page.locator(target.surface.selector),
      // A disabled submitter may change its accessible label when it becomes
      // ready. Pin its position and recheck the action before any activation.
      button: target.button.disabled
        ? page.locator(target.button.selector)
        : await locate(page, target.button, true),
      enterIndex,
      typeIndex,
      buttonEnter: target.buttonEnter,
      editing: target.editing,
    };
    states.set(plan, {
      page,
      options: { ...options },
      target,
      controls,
      planned,
      origin: new URL(page.url()).origin,
      phase: 'initial',
    });
    return { ok: true, plan };
  } catch {
    return fail(page.isClosed() ? 'changed-form' : 'unsupported-control');
  }
}

/** Compare the initial submit command across fresh browser contexts. The DOM
 * inventory already resolves formaction/formmethod and filters route arguments.
 * Do not include element IDs, selectors, field values, headings or hidden
 * session tokens. The stronger per-page identity below still guards activation. */
export async function commandTag(plan: FormPlan) {
  const state = states.get(plan);
  if (!state || state.phase !== 'initial') throw new Error('Missing form plan');
  const { surface, button } = state.target;
  const caption = (text: string) =>
    words(text)
      .replace(/\b\d+\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const command = JSON.stringify([
    surface.native,
    surface.pagePath,
    surface.overrideMethod,
    surface.operationHints,
    button.native,
    button.tag,
    button.type,
    button.path,
    button.method,
    button.name,
    caption(button.label),
    caption(button.signals[0]),
    button.tag === 'input' && !button.name ? null : button.signals[1],
    plan.buttonEnter,
    plan.enterIndex,
    plan.typeIndex,
    state.controls.map((c) => [c.tag, c.type, c.required]),
    plan.fields.map((f) => [f.kind, f.distinctive, !!f.confirmation, f.canType, f.canPressEnter]),
  ]);
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(command));
  return Buffer.from(bytes).toString('hex');
}

function identity(target: Target, readyLabel: boolean): string {
  const { surface, button } = target;
  const shown = readyLabel ? null : [button.label, button.signals[0]];
  const payload = readyLabel && button.tag === 'input' && !button.name ? null : button.signals[1];
  return JSON.stringify([
    surface.selector,
    surface.native,
    surface.pagePath,
    surface.hints,
    surface.overrideMethod,
    surface.recordId,
    button.selector,
    button.id,
    button.name,
    button.tag,
    button.type,
    button.path,
    button.method,
    button.testId,
    shown,
    payload,
    surface.controls.map((c) => [
      c.id || c.name || c.testId || c.label ? null : c.selector,
      c.id,
      c.name,
      c.label,
      c.testId,
      c.tag,
      c.type,
      c.autocomplete,
      c.readonly,
      c.disabled,
    ]),
  ]);
}

async function validatePlan(state: State, plan: FormPlan, writing: boolean): Promise<Performed> {
  if (state.page.isClosed() || new URL(state.page.url()).origin !== state.origin) return fail('changed-form');
  if (!writing && !(await plan.button.isEnabled({ timeout: TIMEOUT }))) {
    // Permit a short asynchronous validation, never a forced submission.
    const handle = await plan.button.elementHandle({ timeout: TIMEOUT });
    try {
      const ready = await state.page.waitForFunction(
        (btn) => !btn.isConnected || (!btn.matches(':disabled') && !btn.closest('[aria-disabled=true]')),
        handle,
        { timeout: 1_200 },
      );
      await ready.dispose();
    } catch {
      return fail('validation-failed');
    } finally {
      await handle.dispose();
    }
  }
  if (
    !writing &&
    (await plan.scope.evaluate((el) => el.matches(':invalid,[aria-busy=true]'), undefined, {
      timeout: TIMEOUT,
    }))
  ) {
    // :invalid checks every associated native control, including invisible
    // required fields. checkValidity() would itself emit invalid events.
    const scope = await plan.scope.elementHandle({ timeout: TIMEOUT });
    try {
      const ready = await state.page.waitForFunction(
        (el) => !el.isConnected || !el.matches(':invalid,[aria-busy=true]'),
        scope,
        { timeout: 600 },
      );
      await ready.dispose();
    } catch {
      return fail('validation-failed');
    } finally {
      await scope.dispose();
    }
  }
  // Pin the selected scope after filling. Fields are now populated, so
  // ranking it as an edit again would make unrelated forms indistinguishable.
  const current = await inspect(state.page, {
    ...state.options,
    form: state.target.surface.selector,
    index: undefined,
  });
  if (!current.ok) return current.reason === 'sensitive-action' ? current : fail('changed-form');
  if (writing && current.target.editing) return editing;
  const readyLabel = !writing && state.target.button.disabled && readyToCreate(current.target.button);
  if (identity(current.target, readyLabel) !== identity(state.target, readyLabel)) return fail('changed-form');
  // An inline hint may shift :nth-of-type even though the accessible control
  // is unchanged. Its locator still has to point to the newly inspected node.
  for (const [i, before] of state.controls.entries()) {
    const after = current.target.surface.controls[state.target.surface.controls.indexOf(before)];
    if (
      before.selector !== after.selector &&
      (await plan.fields[i].locator.and(state.page.locator(after.selector)).count()) !== 1
    )
      return fail('changed-form');
  }
  if (!writing) {
    plan.unchecked = countUnchecked(current.target.surface.controls, state.planned);
    if (current.target.button.disabled) return fail('validation-failed');
    if (state.gesture === 'enter-field' && !current.target.fieldEnter) return fail('ambiguous-gesture');
    for (const f of plan.fields) {
      const valid = await f.locator.evaluate(
        (el) => {
          const field = el as HTMLInputElement;
          return el.getAttribute('aria-invalid') !== 'true' && (!field.willValidate || field.validity.valid);
        },
        undefined,
        { timeout: TIMEOUT },
      );
      if (!valid) return fail('validation-failed');
    }
  }
  return ok;
}

export async function fillForm(plan: FormPlan, gesture: Gesture): Promise<Performed> {
  const state = states.get(plan);
  if (!state || state.phase !== 'initial') return fail('changed-form');
  if (plan.editing || state.target.editing) return editing;
  if (
    !['click', 'type', 'enter-field', 'enter-button'].includes(gesture) ||
    (gesture === 'type' && plan.typeIndex === null) ||
    (gesture === 'enter-field' && plan.enterIndex === null) ||
    (gesture === 'enter-button' && !plan.buttonEnter)
  )
    return fail('ambiguous-gesture');
  state.phase = 'filling';
  try {
    const eligible = await validatePlan(state, plan, true);
    if (!eligible.ok) return eligible;
    for (const [i, field] of plan.fields.entries()) {
      const el = field.locator;
      if (!(await el.isVisible()) || (await el.count()) !== 1) return fail('changed-form');
      const c = state.controls[i];
      // A selector must not silently resolve to another field after a re-render.
      if (
        !(await el.evaluate(
          (node, ref) => {
            const input = node as HTMLInputElement;
            const host = (node.getRootNode() as ShadowRoot).host;
            const name = node.getAttribute('name')?.trim() || host?.getAttribute('name')?.trim() || '';
            if (node instanceof HTMLSelectElement) {
              const options = Array.from(node.options).filter((option) => option.value === ref.value);
              if (options.length !== 1 || options[0].hidden || options[0].matches(':disabled')) return false;
              if (
                node.multiple &&
                Array.from(node.selectedOptions).some((option) => option.value && option.value !== ref.value)
              )
                return false;
            }
            return (
              node.localName === ref.tag &&
              input.type === ref.type &&
              node.id === ref.id &&
              name === ref.name &&
              (['radio', 'select-one', 'select-multiple'].includes(ref.type) || !input.value?.trim()) &&
              !input.readOnly &&
              !node.matches(':disabled') &&
              !node.closest('[aria-hidden=true],[aria-disabled=true],[aria-readonly=true],[hidden],[inert]') &&
              (!node.checkVisibility || node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
            );
          },
          { tag: c.tag, id: c.id, type: c.type, name: c.name, value: field.value },
          { timeout: TIMEOUT },
        ))
      )
        return fail('changed-form');
      if (c.type === 'select-one' || c.type === 'select-multiple')
        await el.selectOption({ value: field.value }, { timeout: TIMEOUT });
      else if (c.type === 'radio') await el.check({ timeout: TIMEOUT });
      else {
        if (field.canType) await el.focus({ timeout: TIMEOUT });
        if (gesture === 'type' && field.canType) {
          await el.pressSequentially(field.value, { timeout: TIMEOUT });
        } else await el.fill(field.value, { timeout: TIMEOUT });
      }
    }
    // Hold the same final focus for every variant, including the reference click.
    if (plan.enterIndex !== null) await plan.fields[plan.enterIndex].locator.focus({ timeout: TIMEOUT });
    state.gesture = gesture;
    state.phase = 'ready';
    return ok;
  } catch {
    return fail('changed-form');
  }
}

export async function submitForm(plan: FormPlan, gesture: Gesture): Promise<Performed> {
  const state = states.get(plan);
  if (!state || state.phase !== 'ready') return fail('changed-form');
  if (state.gesture !== gesture) return fail('ambiguous-gesture');
  // A timeout after activation does not mean the action is safe to repeat.
  state.phase = 'consumed';
  try {
    const check = await validatePlan(state, plan, false);
    if (!check.ok) return check;
    if (gesture === 'enter-field') {
      if (plan.enterIndex === null) return fail('ambiguous-gesture');
      const field = plan.fields[plan.enterIndex];
      const safe = await field.locator.evaluate(
        (el) => {
          if (
            (el.getRootNode() as Document | ShadowRoot).activeElement !== el ||
            document.activeElement === document.body
          )
            return false;
          if ((el as HTMLInputElement).list) return false;
          const selector = '[aria-expanded=true],[aria-autocomplete],[role=combobox],[aria-activedescendant]';
          let current: Element | undefined = el;
          while (current) {
            if (current.closest(selector)) return false;
            const root = current.getRootNode() as ShadowRoot | Document;
            for (const menu of root.querySelectorAll('[role=listbox],[role=menu]')) {
              if (
                !menu.closest('[aria-hidden=true],[hidden],[inert]') &&
                menu.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
                menu.getClientRects().length
              )
                return false;
            }
            current = (root as ShadowRoot).host;
          }
          return true;
        },
        undefined,
        { timeout: TIMEOUT },
      );
      if (!safe) return fail('ambiguous-gesture');
      await state.page.keyboard.press('Enter');
    } else if (gesture === 'enter-button') {
      if (!plan.buttonEnter) return fail('ambiguous-gesture');
      await plan.button.press('Enter', { timeout: TIMEOUT });
    } else await plan.button.click({ timeout: TIMEOUT });
    return ok;
  } catch {
    return fail('changed-form');
  }
}
