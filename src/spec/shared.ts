import type * as t from '@babel/types';

export type Gesture = 'type' | 'enter-field' | 'enter-button';

export interface Seed {
  title: string;
  /** Zero-based position among recognized Playwright tests. */
  index: number;
  /** One-based source line. */
  line: number;
  /** Static local URL or route. No credentials, queries or fragments. */
  url?: string;
  /** Number of supported, explicit fill operations in this test. */
  fields: number;
  variants: Gesture[];
  reason?: SpecIssue;
  inputName?: string;
  buttonName?: string;
}

export type SpecIssue =
  | 'source-too-large'
  | 'invalid-syntax'
  | 'too-many-tests'
  | 'test-not-found'
  | 'unsupported-test'
  | 'unsupported-hook'
  | 'unsupported-locator'
  | 'dynamic-scenario'
  | 'dynamic-input'
  | 'unsafe-url'
  | 'sensitive-action'
  | 'multiple-actions'
  | 'missing-fill'
  | 'missing-click'
  | 'missing-assertion'
  | 'ambiguous-gesture'
  | 'unsupported-gesture';

/** Parse errors must not disclose source text or fixture data. */
export class SpecError extends Error {
  constructor(public readonly code: SpecIssue) {
    super('HumanTest: ' + code);
    this.name = 'SpecError';
  }
}

export interface Replacement {
  field: string;
  button: string;
  value: string;
  page: string;
  test: string;
  fill: t.ExpressionStatement;
  click: t.ExpressionStatement;
}

export interface Candidate {
  seed: Seed;
  replacement?: Replacement;
}

type Primitive = string | number;
export type Constant = Primitive | ReadonlyMap<string, Primitive>;
export type Constants = ReadonlyMap<string, Constant>;

/** Inspect the expression under TS annotations. Never evaluate project code. */
export function unwrap(value: t.Node | null | undefined): t.Node | undefined {
  let node = value ?? undefined;
  while (node) {
    switch (node.type) {
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSTypeAssertion':
      case 'TSNonNullExpression':
      case 'ParenthesizedExpression':
        node = node.expression;
        break;
      default:
        return node;
    }
  }
  return undefined;
}

export function primitive(
  value: t.Node | null | undefined,
  constants?: Constants,
  depth = 0,
): Primitive | undefined {
  if (depth > 12) return;
  const n = unwrap(value);
  if (n?.type === 'StringLiteral') return n.value;
  if (n?.type === 'NumericLiteral' && Number.isFinite(n.value)) return n.value;
  if (n?.type === 'Identifier') {
    const entry = constants?.get(n.name);
    if (typeof entry === 'string' || typeof entry === 'number') return entry;
  }
  if (n && member(n) && n.object.type === 'Identifier') {
    const entry = constants?.get(n.object.name);
    if (typeof entry === 'object') return entry.get(n.property.name);
  }
  // Limit expansion of concatenations, including chains of const a = b + b.
  if (n?.type === 'BinaryExpression' && n.operator === '+') {
    const a = primitive(n.left, constants, depth + 1);
    const b = primitive(n.right, constants, depth + 1);
    if (a == null || b == null || (typeof a === 'number' && typeof b === 'number')) return;
    if (String(a).length + String(b).length <= 2048) return String(a) + String(b);
  }
  if (n?.type === 'TemplateLiteral') {
    let result = '';
    for (let i = 0; i < n.quasis.length; i++) {
      const chunk = n.quasis[i].value.cooked;
      const term = i < n.expressions.length ? primitive(n.expressions[i], constants, depth + 1) : '';
      if (chunk == null || term == null || result.length + chunk.length + String(term).length > 2048) return;
      result += chunk + term;
    }
    return result;
  }
  return undefined;
}

/** A numeric port may be interpolated, but fill() itself must receive a string. */
export function literal(value: t.Node | null | undefined, constants?: Constants): string | undefined {
  const result = primitive(value, constants);
  if (typeof result === 'string') return result;
}

/** Support literal fixture objects without invoking code, getters or prototype lookup. */
export function constant(value: t.Node | null | undefined, constants: Constants): Constant | undefined {
  const n = unwrap(value);
  if (n?.type !== 'ObjectExpression') return primitive(n, constants);
  const fields = new Map<string, Primitive>();
  for (const p of n.properties) {
    if (p.type !== 'ObjectProperty' || p.computed) return;
    const name = nameOf(p.key);
    const field = primitive(p.value, constants);
    if (!name || name === '__proto__' || fields.has(name) || field == null) return;
    fields.set(name, field);
  }
  return fields;
}

export function member(node: t.Node | undefined): node is t.MemberExpression & { property: t.Identifier } {
  return (
    node?.type === 'MemberExpression' && !node.computed && !node.optional && node.property.type === 'Identifier'
  );
}

export function nameOf(n: t.Node | null | undefined): string | undefined {
  const value = unwrap(n);
  if (value?.type === 'Identifier') return value.name;
  if (value?.type === 'StringLiteral') return value.value;
  return undefined;
}

export function staticRef(n: t.Node | undefined, limit = 3): string | undefined {
  if (n?.type === 'Identifier') return n.name;
  if (!member(n) || !limit) return;
  const base = staticRef(n.object, limit - 1);
  if (base) return base + '.' + n.property.name;
}

export function property(n: t.ObjectPattern | t.ObjectExpression, key: string): t.Node | undefined {
  for (const p of n.properties) {
    if (p.type === 'ObjectProperty' && !p.computed && nameOf(p.key) === key) return p.value;
  }
  return undefined;
}

export function original(source: string, n: t.Node): string {
  if (n.start == null || n.end == null) throw new SpecError('invalid-syntax');
  return source.slice(n.start, n.end);
}

function words(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ');
}

const guardedTerms = [
  /\b(password|passwd|pwd|passcode|pin|mot de passe|passphrase|secret|token|otp|one time code|2fa|mfa|two factor)\b/,
  /\b(api key|authtoken|verification code|code de verification|credentials?|session id|access key|security code)\b/,
  /\b(login|log in|logout|log out|sign in|signin|signup|sign up|auth|authentication|connexion|inscription)\b/,
  /\b(account|compte|se connecter|deconnexion|reset|recover password|reinitialiser)\b/,
  /\b(credit card|card number|carte bancaire|carte de credit|numero de carte|cc number|cvv|cvc|bank|iban)\b/,
  /\b(checkout|payment|paiement|payer|pay|purchase|acheter|buy|virement|transfer|place order|commander|rembourser|refund)\b/,
  /\b(delete|supprimer|destroy|erase|effacer|remove all|wipe|purge|vider|revoquer|revoke)\b/,
  /\b(send|envoyer|invite|inviter|publish|publier|mailing|subscribe|abonner|unsubscribe|desabonner)\b/,
];

export function sensitive(value: string): boolean {
  const text = words(value);
  return guardedTerms.some((pattern) => pattern.test(text));
}

function echoesInput(raw: string, values: string[]): boolean {
  const text = raw.normalize('NFC').toLowerCase();
  const labels = new Set(text.split(/[^\p{L}\p{N}]+/u));
  return values.some((v) => {
    const value = v.trim().normalize('NFC').toLowerCase();
    return value.length > 2 ? text.includes(value) : !!value && (value === text || labels.has(value));
  });
}

const opaqueId = /[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|[a-f\d]{16,}|[a-z0-9_]{24,}/i;

/** Names are hints, never required. Omit anything resembling user data. */
export function safeLabel(raw: string | undefined, values: string[]): string | undefined {
  if (!raw || raw.length > 100 || !raw.trim()) return;
  if (!/^[\p{L}\p{M}\p{N} ._'’()\-,:*–—!?]{1,100}$/u.test(raw)) return;
  if (/\d{4}|(?:\d[ .-]?){5}/.test(raw) || opaqueId.test(raw) || sensitive(raw)) return;
  if (echoesInput(raw, values)) return;
  return raw.trim();
}

/** Deliberately narrower than URL parsing. URL fragments can contain bearer tokens. */
export function safeUrl(raw: string, values: string[] = []): string | undefined {
  if (!raw || raw.length > 320 || /[\s\\@?#%]/.test(raw)) return;
  let path = raw;
  if (/^https?:\/\//i.test(raw)) {
    if (!/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/|$)/i.test(raw)) return;
    try {
      const url = new URL(raw);
      if (url.username || url.password || url.port === '0') return;
      path = url.pathname;
    } catch {
      return;
    }
  }
  if (path.includes('//') || !/^[a-zA-Z0-9_/.-]*$/.test(path)) return;
  if (path.split('/').some((part) => /^\d+$/.test(part))) return;
  if (raw.split('/').includes('..')) return;
  if (sensitive(path) || /(?:\d[.-]?){5}/.test(path) || opaqueId.test(path)) return;
  if (echoesInput(path, values)) return;
  return raw;
}
