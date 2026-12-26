import type { Gesture } from '../form/types';
import type { RunOptions } from './types';
import { GESTURES } from './types';

export class HumanTestError extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message || code);
    this.name = 'HumanTestError';
  }
}

/** Only the exact loopback host formats are accepted, never hostnames resolved by DNS. */
export function localUrl(value: string, base?: string): URL {
  if (!value || value.length > 2048 || /[\u0000-\u0020\\]/.test(value)) throw new HumanTestError('local-only');
  // Avoid WHATWG URL's normalization of integer/octal/IP shorthand literals.
  const authority = /^(?:[a-z][a-z+.-]*:)?\/\/([^/?#]+)/i.exec(value)?.[1];
  if (authority && !/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(authority))
    throw new HumanTestError('local-only');
  if ((!base && !authority) || /^\/\/\//.test(value) || (/^[a-z][a-z+.-]*:/i.test(value) && !authority))
    throw new HumanTestError('local-only');
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    throw new HumanTestError('local-only');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw new HumanTestError('local-only');
  return url;
}

export function validTarget(value: string) {
  const url = localUrl(value);
  if (sensitiveUrl(url)) throw new HumanTestError('sensitive-url');
  return url;
}

export class Scope {
  readonly page: string;
  readonly allowed: Set<string>;
  constructor(target: string, apiOrigin?: string) {
    this.page = validTarget(target).origin;
    this.allowed = new Set([this.page]);
    if (apiOrigin) {
      const api = localUrl(apiOrigin);
      if (api.pathname !== '/' || api.search || api.hash) throw new HumanTestError('api-origin');
      this.allowed.add(api.origin);
    }
  }
  resolve(value: string, base?: string): URL | null {
    try {
      const url = localUrl(value, base);
      return this.allowed.has(url.origin) ? url : null;
    } catch {
      return null;
    }
  }
}

const privateKey =
  /(?:token|secret|pass(?:word|code)?|otp|api[_-]?key|auth|session|signature|credential|csrf|jwt|^code$|^key$)/i;
const risk =
  /(?:^|[/:?&=_#.\s-])(?:delete|destroy|remove|purge|wipe|truncate|reset|clear|drop|ban|log-?out|sign-?out|invalidate|unsubscribe|revoke|pay|payment|checkout|refund|charge|billing|invite|send|notify|subscribe|purchase|share|publish|transfer|confirm-account|register|sign-?up|log-?in|sign-?in|auth|credential|oauth|password|passwd|graphql-playground|supprimer|effacer|payer|envoyer|inviter|deconnexion)(?=$|[/:?&=_#.\s-])/i;

function decoded(value: string): string {
  try {
    for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(value); i++) value = decodeURIComponent(value);
    if (/%[0-9a-f]{2}|\\|\p{Control}/iu.test(value)) return '/delete/';
    return value
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .replace(/([a-z])([A-Z])/g, '$1-$2');
  } catch {
    return '/delete/';
  }
}

export function sensitiveUrl(url: URL): boolean {
  if (risk.test(decoded(url.pathname + url.hash))) return true;
  if (
    url.hash &&
    /[?&#](?:token|access_token|session|secret|password|key|code|signature|jwt)=/i.test(decoded(url.hash))
  )
    return true;
  for (const [key, value] of url.searchParams) {
    if (
      privateKey.test(decoded(key)) ||
      risk.test(decoded(key)) ||
      (['action', 'intent', 'operation', 'method', '_method', 'cmd', 'mode', 'do'].includes(
        key.toLowerCase(),
      ) &&
        risk.test(decoded(value)))
    )
      return true;
  }
  return false;
}

const noise =
  /(?:^|[/:_.-])(?:health|favicon|telemetry|analytics|track|metrics|stats|events?|socket|logs?|assets?|static|scripts?|images?|fonts?|beacon|__vite|__nextjs|sentry|hot-update|debug|ping|pulse|status|heartbeat|captcha|settings|tokens?|secret|keys|me|whoami)(?=$|[/:_.-])/i;
export function readAllowed(url: URL): boolean {
  if (sensitiveUrl(url) || noise.test(decoded(url.pathname))) return false;
  if (/[.](?:png|jpg|webp|svg|css|js|ts|mjs|map|woff\d?|ico|pdf|zip)$/i.test(url.pathname)) return false;
  return true;
}
export function writeAllowed(url: URL): boolean {
  return (
    !sensitiveUrl(url) &&
    !noise.test(decoded(url.pathname)) &&
    !/(?:^|[/:_.-])(?:edit|update|overwrite|replace|patch|merge|modifier|ecraser)(?=$|[/:_.-])/i.test(
      decoded(url.pathname),
    )
  );
}
export function bare(url: URL): string {
  const copy = new URL(url.href);
  copy.hash = '';
  return copy.href;
}
export function hasFilters(url: URL): boolean {
  return Array.from(url.searchParams.keys()).some(
    (k) =>
      !/^(_|t|ts|v|cache|nocache|cachebust|format|lang|locale|sort|direction|order|_sort|_order|orderBy)$/i.test(
        k,
      ),
  );
}
/** Compare resource names, preserving case. This never constructs a URL. */
export function resourcePath(path: string) {
  return path
    .replace(/\/$/, '')
    .replace(/\.json$/i, '')
    .replace(/\/(?:list|all|index|new|add|create|store|save|submit|insert)$/i, '');
}
export function stem(url: URL): string {
  return url.origin + resourcePath(url.pathname);
}
/** An inferred collection is always tied to a real creation request. No probing by wordlists. */
export function collectionOf(url: URL, method: string): string | null {
  if (method !== 'POST' || !readAllowed(url) || url.search || url.pathname === '/' || url.pathname.length > 340)
    return null;
  const last = url.pathname.split('/').filter(Boolean).at(-1) || '';
  if (
    !/^[a-z][a-z0-9_-]{1,60}$/i.test(last) ||
    /(?:create|submit|new|save|send|write|upload|edit|update|process|apply|action|add|run|graphql|rpc|webhook|validate|account|signin|guest|command|queue|enqueue|track|notify|sync|echo|insert)$/i.test(
      last,
    )
  )
    return null;
  return bare(url);
}

export const DEFAULTS = { actionMs: 5_000, observationMs: 3_200, settleMs: 640 };
export function optionsFor(target: string, options: Partial<Omit<RunOptions, 'target'>> = {}): RunOptions {
  const opts: RunOptions = {
    ...options,
    target: validTarget(target).href,
    fullWindow: options.fullWindow ?? true,
    gestures: options.gestures ?? [...GESTURES],
    repetitions: options.repetitions ?? 2,
    observationMs: options.observationMs ?? DEFAULTS.observationMs,
    settleMs: options.settleMs ?? DEFAULTS.settleMs,
    actionMs: options.actionMs ?? DEFAULTS.actionMs,
  };
  new Scope(target, opts.apiOrigin);
  if (
    !opts.gestures?.length ||
    opts.gestures.some((g) => !GESTURES.includes(g as Gesture)) ||
    opts.gestures[0] !== 'click' ||
    new Set(opts.gestures).size !== opts.gestures.length
  )
    throw new HumanTestError('gestures');
  for (const [n, min, max] of [
    [opts.repetitions, 1, 6],
    [opts.actionMs, 800, 60_000],
    [opts.observationMs, 400, 60_000],
    [opts.settleMs, 120, 59_000],
  ]) {
    if (!Number.isSafeInteger(n) || n < min || n > max) throw new HumanTestError('limits');
  }
  if (opts.observationMs < opts.settleMs + 100) throw new HumanTestError('settle-limit');
  return opts;
}
