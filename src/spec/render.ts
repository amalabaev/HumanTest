import { SpecError } from './shared';
import type { Gesture, Replacement } from './shared';

/**
 * Emit native Playwright calls. No HumanTest helper is needed to run the copy.
 * Every guard skips an inapplicable gesture, never falls back to the original click.
 */
function typing(r: Replacement, field: string): string[] {
  return [
    'const ' + field + ' = ' + r.field + ';',
    'await ' + field + '.waitFor({ state: "visible" });',
    r.test + '.skip(!(await ' + field + '.evaluate(el => {',
    '  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;',
    '  if (el instanceof HTMLInputElement && (!["text","tel","url","email","search"].includes(el.type) || el.list)) return false;',
    '  const root = el.getRootNode();',
    '  const host = root instanceof ShadowRoot ? root.host : null;',
    '  const blocked = \'[role="combobox"],[aria-autocomplete],[aria-expanded="true"],[aria-activedescendant],[aria-disabled="true"]\';',
    '  return !el.matches(":disabled") && !el.readOnly && el.value === "" &&',
    '    !/(?:password|one-time-code|cc-)/i.test(el.autocomplete) &&',
    '    !el.closest(blocked) && !host?.closest(blocked);',
    '})), "HumanTest: type only into an empty text control without suggestions");',
    'await ' + field + '.pressSequentially(' + r.value + ');',
  ];
}

function byButton(r: Replacement, button: string): string[] {
  return [
    'const ' + button + ' = ' + r.button + ';',
    'await ' + button + '.waitFor({ state: "visible" });',
    r.test + '.skip(!(await ' + button + '.evaluate(el =>',
    '  (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) &&',
    '  ["button","submit"].includes(el.type) && !el.matches(":disabled") && !el.closest(\'[aria-disabled="true"]\')',
    ')), "HumanTest: an enabled native button is required");',
    'await ' + button + '.press("Enter");',
  ];
}

function byField(r: Replacement, prefix: string): string[] {
  const field = prefix + 'Field',
    button = prefix + 'Button',
    handle = prefix + 'Handle',
    valid = prefix + 'Valid';
  return [
    'const ' + field + ' = ' + r.field + ';',
    'const ' + button + ' = ' + r.button + ';',
    'await ' + button + '.waitFor({ state: "visible" });',
    'const ' + handle + ' = await ' + button + '.elementHandle();',
    'try {',
    '  const ' + valid + ' = await ' + field + '.evaluate((el, submit) => {',
    '    if (!(el instanceof HTMLInputElement) || !["text","tel","url","email","search"].includes(el.type)) return false;',
    '    if (!(submit instanceof HTMLButtonElement || submit instanceof HTMLInputElement)) return false;',
    '    if (submit.type !== "submit" || submit.matches(":disabled") || submit.closest(\'[aria-disabled="true"]\')) return false;',
    '    const root = el.getRootNode();',
    '    if (!(root instanceof Document || root instanceof ShadowRoot) || root.activeElement !== el) return false;',
    '    const host = root instanceof ShadowRoot ? root.host : null;',
    '    const blocked = \'[role="combobox"],[aria-autocomplete],[aria-expanded="true"],[aria-activedescendant],[aria-disabled="true"]\';',
    '    if (el.readOnly || el.matches(":disabled") || el.list || el.closest(blocked) || host?.closest(blocked)) return false;',
    '    if (/(?:password|one-time-code|cc-)/i.test(el.autocomplete)) return false;',
    '    const form = el.form;',
    '    if (!form || submit.form !== form) return false;',
    '    const buttons = Array.from(form.elements).filter(x =>',
    '      (x instanceof HTMLButtonElement || x instanceof HTMLInputElement) && x.type === "submit");',
    '    const images = Array.from(root.querySelectorAll(\'input[type="image"]\'));',
    '    return buttons.length === 1 && buttons[0] === submit &&',
    '      !images.some(x => x instanceof HTMLInputElement && x.form === form);',
    '  }, ' + handle + ');',
    '  ' +
      r.test +
      '.skip(!' +
      valid +
      ', "HumanTest: the field must retain focus and have one unambiguous default submitter");',
    '  await ' + r.page + '.keyboard.press("Enter");',
    '} finally {',
    '  await ' + handle + '.dispose();',
    '}',
  ];
}

export function render(source: string, r: Replacement, gesture: Gesture): string {
  let prefix = '__ht';
  for (let index = 0; source.includes(prefix); index++) {
    if (index > 100) throw new SpecError('dynamic-scenario');
    prefix = '__ht' + index + '_';
  }
  const statement = gesture === 'type' ? r.fill : r.click;
  if (statement.start == null || statement.end == null) throw new SpecError('invalid-syntax');
  const lines =
    gesture === 'type'
      ? typing(r, prefix + 'Field')
      : gesture === 'enter-field'
        ? byField(r, prefix)
        : byButton(r, prefix + 'Button');
  const offset = source.lastIndexOf('\n', statement.start - 1) + 1;
  const indent = source.slice(offset, statement.start).match(/^[\t ]*/)?.[0] ?? '';
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const block = ['{', ...lines.map((line) => '  ' + line), '}'].join(newline + indent);
  return source.slice(0, statement.start) + block + source.slice(statement.end);
}
