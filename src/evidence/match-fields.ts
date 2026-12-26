import type { ExpectedField, FieldKind } from '../form/types';

/** Column labels may be translated or spelled differently. Values are not labels:
 * stripping punctuation or accents from payloads can hide a broken write. */
export function columnName(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim()
    .replace(/ (?:obligatoire|requis|requise|required|optional|optionnel|facultatif|facultative)$/, '');
}

const synonyms: Partial<Record<FieldKind, string[]>> = {
  address: [
    'address',
    'adresse',
    'street',
    'rue',
    'street address',
    'adresse postale',
    'address line 1',
    'direccion',
    'endereco',
  ],
  city: [
    'city',
    'ville',
    'town',
    'locality',
    'localite',
    'city name',
    'commune',
    'address level 2',
    'address level2',
    'ciudad',
    'stadt',
    'citta',
    'cidade',
    'stad',
    '城市',
    '都市',
  ],
  company: [
    'company',
    'company name',
    'societe',
    'organisation',
    'organization',
    'entreprise',
    'raison sociale',
    'empresa',
    'firma',
    'azienda',
    'employer',
  ],
  email: [
    'email',
    'e mail',
    'mail',
    'courriel',
    'email address',
    'e mail address',
    'adresse email',
    'adresse e mail',
    'adresse mail',
    'adresse electronique',
    'correo electronico',
    'correo',
    '邮箱',
    'メール',
    '電子郵件',
  ],
  first: [
    'first name',
    'firstname',
    'first',
    'given name',
    'givenname',
    'prenom',
    'forename',
    'vorname',
    'nombre de pila',
    'nome proprio',
  ],
  last: [
    'last name',
    'lastname',
    'last',
    'surname',
    'family name',
    'familyname',
    'nom de famille',
    'nachname',
    'apellido',
    'cognome',
  ],
  name: [
    'name',
    'nom',
    'full name',
    'fullname',
    'display name',
    'contact name',
    'nom complet',
    'nombre',
    'nome',
    'naam',
    'nombre completo',
    '姓名',
    '名前',
  ],
  title: [
    'title',
    'titre',
    'subject',
    'sujet',
    'objet',
    'intitule',
    'titre du projet',
    'titulo',
    'titel',
    'libelle',
    'headline',
    '标题',
  ],
  note: [
    'note',
    'notes',
    'comment',
    'comments',
    'commentaire',
    'commentaires',
    'description',
    'remarques',
    'remarque',
    'details',
    'memo',
  ],
  phone: [
    'phone',
    'telephone',
    'mobile',
    'mobile phone',
    'tel',
    'phone number',
    'phonenumber',
    'numero de telephone',
    'telephone mobile',
    'portable',
    'cellphone',
    'telefono',
    'telefon',
    '電話',
    '手机',
  ],
  postal: [
    'postal',
    'postal code',
    'code postal',
    'zip',
    'zip code',
    'zipcode',
    'postcode',
    'codigo postal',
    'plz',
    'cep',
  ],
  date: ['date', 'jour'],
  url: ['url', 'website', 'site web', 'web site'],
};
const concepts = new Map<string, FieldKind>();
for (const [kind, names] of Object.entries(synonyms)) {
  for (const name of names) concepts.set(name, kind as FieldKind);
}

/** Deliberately narrow. We don't equate e.g. "surname" and "company name". */
export function concept(name: string): FieldKind | undefined {
  const direct = concepts.get(name);
  if (direct) return direct;
  const parts = name.split(' ');
  for (let size = Math.min(parts.length - 1, 4); size > 0; --size) {
    const candidate = concepts.get(parts.slice(-size).join(' '));
    if (candidate && (size > 1 || !['last', 'first', 'name', 'date'].includes(candidate))) return candidate;
  }
  return undefined;
}

export function compact(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

function canonicalPhone(v: string): string {
  if (!/^\+?[\d ()\-./]+$/.test(v)) return v;
  return v.replace(/[ ()\-./]/g, '').replace(/^00(?=\d{8,})/, '+');
}

function decimal(text: string): string {
  // Never round-trip a long identifier through Number.
  if (!/^[+-]?\d+(?:[.,]\d+)?$/.test(text)) return text;
  const [whole, fraction = ''] = text.replace(/^[+-]/, '').split(/[.,]/);
  const main = whole.replace(/^0+(?=\d)/, '');
  let end = fraction.length;
  while (end && fraction[end - 1] === '0') --end;
  const remainder = fraction.slice(0, end);
  const sign = text.startsWith('-') && (main !== '0' || remainder) ? '-' : '';
  return sign + main + (remainder ? '.' + remainder : '');
}

function canonical(field: ExpectedField, text: string): string {
  const v = compact(text);
  switch (field.kind) {
    case 'phone':
      return canonicalPhone(v);
    case 'email':
      return v.toLowerCase();
    case 'postal':
      return v.replace(/\s/g, '').toUpperCase();
    // Distinctive digit strings can be fixed-width business codes.
    case 'number':
      return field.distinctive ? v : decimal(v);
    case 'date':
      return field.value.includes('T')
        ? v.replace(/(T\d\d:\d\d):00(?:\.0+)?$/, '$1')
        : v.replace(/T00:00(?::00(?:\.0+)?)?(?:Z|[+-]00:?00)?$/, '');
    case 'boolean': {
      if (/^(?:1|true|on|yes|oui|vrai)$/i.test(v)) return 'true';
      if (/^(?:0|false|off|no|non|faux)$/i.test(v)) return 'false';
      return v;
    }
    case 'url': {
      // URL only normalizes text locally; never dereference a value from a form.
      if (/^https?:\/\//i.test(v)) {
        try {
          return new URL(v).href;
        } catch {
          /* literal comparison */
        }
      }
      return v;
    }
    default:
      return v;
  }
}

export interface FieldRule {
  field: ExpectedField;
  aliases: Set<string>;
  paths: Set<string>;
  /** A stable value may associate a row when format constraints remove the run's token. */
  distinctive: boolean;
  canonical: string;
  display: string[];
}

export function ruleFor(field: ExpectedField): FieldRule {
  const value = canonical(field, field.value);
  const length = value.replace(/[^\p{L}\p{N}]/gu, '').length;
  const distinctive =
    field.distinctive &&
    !['choice', 'boolean', 'date', 'postal', 'city'].includes(field.kind) &&
    length >= (['phone', 'number'].includes(field.kind) ? 8 : 6);
  const aliases = field.aliases.slice(0, 32).map((a) => a.slice(0, 256));
  return {
    field,
    canonical: value,
    distinctive,
    aliases: new Set(aliases.map(columnName).filter(Boolean)),
    paths: new Set(aliases.filter((a) => /\.|\[/.test(a)).map(columnName)),
    display: [...new Set([field.value, ...(field.displayValues ?? [])].map(compact).filter(Boolean))],
  };
}

/** Most rows are unrelated. For many constrained fields normalize each value
 * once per relevant kind, instead of once for every field on the form. */
export function markerProbe(rules: FieldRule[], html: boolean): (actual: string | null) => boolean {
  const types = new Map<FieldKind, { field: ExpectedField; values: Set<string> }>();
  const labels = new Set<string>();
  for (const rule of rules) {
    const group = types.get(rule.field.kind) ?? { field: rule.field, values: new Set<string>() };
    group.values.add(rule.canonical);
    types.set(rule.field.kind, group);
    if (html) for (const value of rule.field.displayValues ?? []) labels.add(compact(value));
  }
  const groups = [...types.values()];
  return (actual) =>
    actual !== null &&
    (groups.some((g) => g.values.has(canonical(g.field, actual))) ||
      (labels.size > 0 && labels.has(compact(actual))));
}

export type Check = 'equal' | 'different' | 'unobserved';

/** Grouped quantities are common in tables. Keep fixed-width codes separate
 * and abstain when a single separator could mark either thousands or decimals. */
function displayedNumber(rule: FieldRule, actual: string): Check {
  const v = compact(actual)
    .replace(/^(?:[$€£]|(?:EUR|USD|GBP) )|(?:[$€£]| (?:EUR|USD|GBP))$/i, '')
    .trim();
  if (v === rule.field.value) return 'equal';
  if (
    /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(v) &&
    [decimal(v), decimal(v.replace(/[.,]/, ''))].includes(rule.canonical)
  )
    return 'unobserved';
  let n = v;
  if (/^[+-]?[1-9]\d{0,2}(?: \d{3})+(?:[.,]\d+)?$/.test(v)) n = v.replaceAll(' ', '');
  if (/^[+-]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(v)) n = v.replaceAll(',', '');
  if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(v)) n = v.replaceAll('.', '');
  if (n && !/^[+-]?\d+(?:[.,]\d+)?$/.test(n)) return 'unobserved';
  return decimal(n) === rule.canonical ? 'equal' : 'different';
}

export function compareValue(rule: FieldRule, actual: string | null, html: boolean): Check {
  if (actual === null) return 'different';
  const kind = rule.field.kind;
  if (html && kind === 'number' && !rule.field.distinctive) return displayedNumber(rule, actual);
  if (canonical(rule.field, actual) === rule.canonical) return 'equal';
  if (
    kind === 'date' &&
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d)?)?$/.test(rule.field.value) &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(actual)
  ) {
    // The form expressed local wall time. An offset may explain the apparent
    // difference, but the application timezone is not part of the contract.
    const local = rule.field.value + (rule.field.value.includes('T') ? 'Z' : 'T00:00:00Z');
    if (Math.abs(Date.parse(local) - Date.parse(actual)) <= 14 * 3600_000) return 'unobserved';
  }
  if (kind === 'phone') {
    // A country-specific trunk prefix may be replaced by an international
    // calling code. Without a country contract this is unverified, not equal.
    const left = canonicalPhone(rule.canonical);
    const right = canonicalPhone(compact(actual));
    const [intl, local] = left.startsWith('+') ? [left, right] : [right, left];
    if (/^\+\d+$/.test(intl) && /^\d{8,}$/.test(local) && intl.endsWith(local.replace(/^0/, '')))
      return 'unobserved';
  }
  if (html && rule.display.includes(compact(actual))) return 'equal';
  // APIs can redact or truncate projections too. A masked email does not
  // establish the value persisted behind that mask.
  if (/…|\.\.\.|\*{2,}|•{2,}|^\[?(?:redacted|masked|hidden|masqué(?:e)?)\]?$/iu.test(actual))
    return 'unobserved';
  if (html) {
    if (kind === 'date') {
      // Do not guess whether 03/04 means March 4 or April 3.
      const match = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(compact(actual));
      if (match && (+match[1] > 12 || +match[2] > 12 || +match[1] === +match[2])) {
        const [day, month] = +match[2] > 12 ? [match[2], match[1]] : [match[1], match[2]];
        const date = [match[3], month.padStart(2, '0'), day.padStart(2, '0')].join('-');
        if (date === rule.canonical) return 'equal';
      }
    }
    // A localized choice or calendar is not a contrary storage value.
    if (['choice', 'date'].includes(kind)) return 'unobserved';
  }
  return 'different';
}

const edge = /[\p{N}\p{L}_@+\-]/u;

/** Only delimited, complete values are usable on an unlabelled card. Return the
 * actual fragment so a single occurrence cannot prove two fields. */
export function displayedValue(rule: FieldRule, body: string): string | undefined {
  const kind = rule.field.kind;
  const text = kind === 'email' ? body.toLowerCase() : body;
  if (kind === 'phone') {
    for (const hit of text.matchAll(/\+?\d(?:[\d ()./-]*\d)?/g)) {
      if (edge.test(text[hit.index - 1] ?? '') || edge.test(text[hit.index + hit[0].length] ?? '')) continue;
      if (canonicalPhone(hit[0]) === rule.canonical) return hit[0];
    }
    return undefined;
  }
  for (const rendered of rule.display) {
    const value = kind === 'email' ? rendered.toLowerCase() : rendered;
    if (text === value) return body;
    if (value.length < 3 || kind === 'boolean' || (kind === 'number' && !rule.distinctive)) continue;
    let i = -1;
    while ((i = text.indexOf(value, i + 1)) >= 0) {
      const before = text[i - 1] ?? '';
      const after = text[i + value.length] ?? '';
      // "Marie" must not match "Jean-Marie", nor "Paris" a fragment of an email.
      if (edge.test(before) || edge.test(after)) continue;
      if (
        (after === '.' && /[\p{N}\p{L}]/u.test(text[i + value.length + 1] ?? '')) ||
        (before === '.' && /[\p{N}\p{L}]/u.test(text[i - 2] ?? ''))
      )
        continue;
      if (kind === 'url' && /[/?#%&=]/.test(after)) continue;
      if (
        kind === 'number' &&
        ((after === ',' && /\d/.test(text[i + value.length + 1] ?? '')) ||
          (before === ',' && /\d/.test(text[i - 2] ?? '')))
      )
        continue;
      return body.slice(i, i + value.length);
    }
  }
  return undefined;
}
