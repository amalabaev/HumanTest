import type { Control } from './describe';
import { consentField, filterField, kindOf, unsafeChoice, words } from './intent';
import type { FieldKind, FormFailure } from './types';

export interface Trial {
  value: string;
  distinctive: boolean;
  displayValues?: string[];
}
export interface Proposal {
  field: Control;
  kind: FieldKind;
  trials: Trial[];
  confirmationOf?: number;
}
type Proposals = { ok: true; items: Proposal[] } | FormFailure;

// Derive repeatable fictitious digits without calculating from user data.
function numericToken(seed: string): string {
  let n = 17;
  for (const ch of seed) n = (n * 37 + ch.charCodeAt(0)) % 1_000_000_000;
  return String(n).padStart(9, '0');
}

// A bounded subset for references such as SKU-[A-Z]{2}-\d{6}. Never compile
// site-provided regular expressions in Node or echo a literal-only pattern.
function fixedReference(pattern: string, token: string, position: number): Trial | undefined {
  const source = pattern.replace(/^\^/, '').replace(/\$$/, '');
  const letters = token.replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]);
  const digits = numericToken(token + position);
  let value = '',
    variable = 0;
  for (let i = 0; i < source.length; ) {
    const part = /^(\\d|\[(?:0-9|a-z|A-Z|a-zA-Z|A-Za-z)\])(?:\{(\d{1,3})\})?/.exec(source.slice(i));
    if (part) {
      const count = Number(part[2] || 1);
      if (count < 1 || value.length + count > 128) return;
      const bank =
        part[1] === '\\d' || part[1] === '[0-9]'
          ? digits
          : part[1] === '[A-Z]'
            ? letters.toUpperCase()
            : letters;
      for (let j = 0; j < count; j++) value += bank[variable++ % bank.length];
      i += part[0].length;
    } else if (/^[a-z0-9_ /-]$/i.test(source[i])) value += source[i++];
    else if (source[i] === '\\' && /^[- ./+]$/.test(source[i + 1])) {
      value += source[i + 1];
      i += 2;
    } else return;
  }
  return variable ? { value, distinctive: variable >= 8 } : undefined;
}

function alternatives(
  f: Control,
  kind: FieldKind,
  token: string,
  position: number,
  occurrence: number,
): Trial[] {
  const num = numericToken(token + position);
  const letters = token.replace(/[0-9]/g, (d) => 'abcdefghij'[Number(d)]);
  const ordinal = String.fromCharCode(65 + (position % 26));
  const extra = occurrence ? ' ' + ordinal : '';
  const low = f.minLength > 0 ? f.minLength : 1;
  const high = f.maxLength >= 0 ? Math.min(f.maxLength, 128) : 128;
  const list: Trial[] = [];
  const add = (value: string, distinctive = value.includes(token)) => {
    if (value.length < low || value.length > high || list.some((v) => v.value === value)) return;
    list.push({ value, distinctive });
  };
  if (kind === 'email') {
    for (const prefix of [
      occurrence ? 'sam' + occurrence + '.' : 'lou.',
      occurrence ? ordinal.toLowerCase() : '',
      '',
    ]) {
      for (const domain of ['@example.com', '@example.test', '@example.org', '@x.test']) {
        const suffix = token.slice(0, Math.max(0, high - prefix.length - domain.length));
        if (!suffix) continue;
        add(prefix + suffix + domain, suffix.length >= 8);
      }
    }
    return list.sort(
      (a, b) =>
        Number(b.value.includes(token)) - Number(a.value.includes(token)) ||
        Number(b.distinctive) - Number(a.distinctive),
    );
  }
  if (kind === 'url') {
    add('https://example.com/' + (occurrence ? ordinal + '/' : '') + token);
    add('https://' + token + '.example.com');
    return list;
  }
  if (kind === 'phone') {
    // Use short literal prefixes from unambiguous phone templates. Never
    // copy a complete number shown in a placeholder or treat a short random
    // suffix as sufficiently unique to identify a record on its own.
    const pattern = f.placeholder.trim().replace(/[\s().-]/g, '');
    const mask = /^(\+?\d{0,5})([Xx_#]{6,15})$/.exec(pattern);
    if (
      mask &&
      (mask[1] + mask[2]).replace(/^\+/, '').length >= 8 &&
      (mask[1] + mask[2]).replace(/^\+/, '').length <= 15
    ) {
      add(mask[1] + (num + num).slice(0, mask[2].length), mask[2].length >= 8);
    }
    const digits = '06' + num.slice(-8);
    add(digits, true);
    add(digits.match(/../g)!.join(' '), true);
    add('+33' + digits.slice(1), true);
    add('+1' + digits, true);
    add('0' + num, true);
    const limit = Math.min(15, Math.max(low, Math.min(high, 10)));
    const short = ('06' + num + num).slice(0, limit);
    add(short, short.length >= 10);
    for (const n of [8, 9, 10, 11, 12]) add((num + num).slice(0, n), true);
    return list;
  }
  if (kind === 'postal') {
    for (const code of ['69003', '02139', '1000', '100001', 'H2X 1Y4']) add(code, false);
    return list;
  }
  if (kind === 'number') {
    if (f.type !== 'number') {
      for (const n of [Math.max(low, Math.min(high, 8)), 4, 5, 6, 8, 10, 11, 12]) {
        const digits = (num + num).slice(0, n);
        add(digits, digits.length >= 8);
      }
    }
    const min = Number(f.min || 0);
    const step = f.step === 'any' ? 1 : Number(f.step || 1);
    for (const value of [min + step, min, Number(f.max || 2), 1, 2, 10]) {
      if (Number.isFinite(value) && Math.abs(value) < 1_000_000_000)
        add(String(Number(value.toFixed(8))), false);
    }
    return list;
  }
  if (kind === 'date') {
    const suffix = f.type === 'datetime-local' ? 'T10:00' : '';
    const dates =
      f.type === 'time'
        ? ['10:00', f.min, f.max, '12:30']
        : ['2026-05-14' + suffix, f.min, f.max, '2000-06-20' + suffix];
    for (const value of dates) if (value) add(value, false);
    return list;
  }
  if (kind === 'city') {
    const cities = ['Lyon', 'Paris', 'Montpellier'];
    for (let i = 0; i < cities.length; i++) add(cities[(occurrence + i) % cities.length], false);
    return list;
  }
  const prefix: Partial<Record<FieldKind, string>> = {
    first: 'Lou',
    last: 'Martin',
    name: 'Lou Martin',
    title: 'Dossier',
    author: 'Lou Martin',
    publisher: 'Éditions du Parc',
    company: 'Atelier',
    address: '7 rue des Lilas',
    note: 'Note de test',
    text: 'Essai ' + ordinal,
  };
  const word = (prefix[kind] || 'Essai') + (kind === 'text' ? '' : extra);
  for (const s of [word + ' ' + token, word + ' ' + letters, word.replaceAll(' ', '') + letters]) {
    add(s, true);
  }
  add(letters, true);
  add(token, true);
  add(token.toUpperCase(), true);
  add(letters.toUpperCase(), true);
  const size = Math.max(low, Math.min(high, token.length));
  if (size >= 1 && size <= 128) {
    for (const candidate of [token, letters, letters.toUpperCase(), num]) {
      add(candidate.repeat(Math.ceil(size / candidate.length)).slice(0, size), size >= 8);
    }
  }
  if (f.pattern) {
    // Common fixed-width identifiers. The browser remains the source of validity.
    for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 12]) {
      for (const s of [letters.toUpperCase(), letters, num]) {
        add((s + s).slice(0, n), n >= 8);
      }
    }
  }
  return list;
}

/** Count successful named controls which supply data without a planned value.
 * Never instantiate FormData here: doing so would fire the page's formdata
 * event, and could read files, secrets and hidden form state. */
export function countUnchecked(controls: Control[], planned: Set<number>): number {
  return controls.filter((field, index) => {
    if (
      planned.has(index) ||
      !field.name ||
      (field.nativeDisabled ?? field.disabled) ||
      filterField(field) ||
      !['input', 'textarea', 'select'].includes(field.tag) ||
      ['file', 'hidden', 'password', 'submit', 'button', 'reset', 'image'].includes(field.type) ||
      /^(?:_?method|_?action|_?csrf(?:token)?|authenticity_token|intent|operation|command|record_id|id|pk)$/i.test(
        field.name,
      )
    )
      return false;
    if (field.type === 'checkbox' || field.type === 'radio') return field.checked;
    return field.existing;
  }).length;
}

export function propose(controls: Control[], token: string): Proposals {
  const items: Proposal[] = [];
  const occurrences = new Map<FieldKind, number>();
  const seenRadio = new Set<string>();
  for (let i = 0; i < controls.length; i++) {
    const f = controls[i];
    if (f.disabled || f.readonly) continue;
    if (filterField(f) || (f.existing && ['number', 'date', 'datetime-local', 'time'].includes(f.type))) {
      if (f.required && !f.existing) return { ok: false, reason: 'required-input' };
      continue;
    }
    if (f.type === 'file' || f.type === 'checkbox' || consentField(f)) {
      if (f.required && !f.checked)
        return consentField(f)
          ? { ok: false, reason: 'sensitive-action', detail: 'consent' }
          : { ok: false, reason: 'unsupported-control' };
      continue;
    }
    if (f.type === 'select-one' || f.type === 'select-multiple' || f.type === 'radio') {
      if (
        f.type === 'select-multiple' &&
        f.existing &&
        f.options.filter((option) => option.selected).length !== 1
      )
        return { ok: false, reason: 'unsupported-control' };
      let group = [f];
      if (f.type === 'radio') {
        if (!f.name || seenRadio.has(f.name)) continue;
        seenRadio.add(f.name);
        group = controls.filter((x) => x.name === f.name && x.type === 'radio' && !x.disabled);
        group.sort((a, b) => Number(b.checked) - Number(a.checked));
      }
      const choices = group.flatMap((field) => field.options.map((option) => ({ field, ...option })));
      choices.sort((a, b) => Number(!!b.selected) - Number(!!a.selected));
      const choice = choices.find((c) => !unsafeChoice(c.label) && !unsafeChoice(c.value));
      if (!choice) {
        if (group.some((c) => c.required)) return { ok: false, reason: 'required-input' };
        continue;
      }
      if (choice.field.options.filter((option) => option.value === choice.value).length !== 1)
        return { ok: false, reason: 'unsupported-control' };
      const trial: Trial = { value: choice.value, distinctive: false };
      if (choice.label && choice.label !== trial.value) trial.displayValues = [choice.label];
      items.push({ field: choice.field, kind: 'choice', trials: [trial] });
      continue;
    }
    if (
      !['input', 'textarea'].includes(f.tag) ||
      ![
        'text',
        'email',
        'url',
        'tel',
        'search',
        'number',
        'date',
        'datetime-local',
        'time',
        'textarea',
      ].includes(f.type)
    ) {
      if (f.required) return { ok: false, reason: 'unsupported-control' };
      continue;
    }
    const kind = kindOf(f);
    const occurrence = occurrences.get(kind) || 0;
    const trials = alternatives(f, kind, token, i, occurrence);
    const label = words([f.name, f.id, f.label, f.placeholder].join(' '));
    if (
      occurrence &&
      ['email', 'phone', 'url'].includes(kind) &&
      /\b(confirm|confirmation|confirmer|confirmez|repeter|repeat|re enter|reenter|retapez|retaper|ressaisir|ressaisissez|erneut|bestatigen|confirmar)\b/.test(
        label,
      )
    ) {
      let source = items.length - 1;
      while (source >= 0 && (items[source].kind !== kind || items[source].confirmationOf !== undefined))
        source--;
      if (source >= 0) {
        const shared = items[source].trials;
        for (const option of trials) if (!shared.some((v) => v.value === option.value)) shared.push(option);
        items.push({ field: f, kind, trials: shared, confirmationOf: source });
        continue;
      }
    }
    if (
      f.pattern &&
      (kind === 'text' ||
        kind === 'title' ||
        kind === 'author' ||
        kind === 'publisher' ||
        kind === 'phone' ||
        (kind === 'number' && f.type !== 'number'))
    ) {
      const ref = fixedReference(f.pattern, token, i);
      if (
        ref &&
        ref.value.length >= f.minLength &&
        ref.value.length <= Math.min(128, f.maxLength < 0 ? 128 : f.maxLength)
      )
        trials.push(ref);
    }
    if (!trials.length && f.required) return { ok: false, reason: 'required-input' };
    if (trials.length) {
      items.push({ field: f, kind, trials });
      occurrences.set(kind, occurrence + 1);
    }
  }
  return items.length ? { ok: true, items } : { ok: false, reason: 'unsupported-control' };
}

/** Runs in the browser. Detached inputs test native patterns, bounds and steps
 * without editing the actual page or dispatching its validation handlers. */
export function validCandidates(items: Proposal[]): (Trial | null)[] {
  const inputs = items.map(({ field: f }) => {
    const el = document.createElement('input');
    el.type = f.type;
    if (f.pattern) el.pattern = f.pattern;
    if (f.min) el.min = f.min;
    if (f.max) el.max = f.max;
    if (f.step) el.step = f.step;
    el.required = true;
    return el;
  });
  return items.map(({ kind, trials, confirmationOf }, index) => {
    if (kind === 'choice') return trials[0];
    const source = confirmationOf ?? index;
    // A confirmation must pass its own constraints and repeat the exact value
    // of its source, even if one field has a stricter length or pattern.
    const accepted = trials.find((t) =>
      items.every(({ field: f, confirmationOf: other }, i) => {
        if (i !== source && other !== source) return true;
        if (t.value.length < f.minLength || (f.maxLength >= 0 && t.value.length > f.maxLength)) return false;
        const el = inputs[i];
        el.value = t.value;
        // datetime-local shortens 09:00:00 to 09:00. Only accept native
        // normalization of a valid, nonempty date/time, never arbitrary loss.
        const normalized = (f.type === 'datetime-local' || f.type === 'time') && !!el.value;
        return (el.value === t.value || normalized) && el.validity.valid;
      }),
    );
    return accepted ? { ...accepted, value: inputs[index].value } : null;
  });
}
