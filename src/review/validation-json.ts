export const MAX_REPORT_BYTES = 2 * 1024 * 1024;
export const MAX_EVIDENCE_BYTES = 512 * 1024;

type InputCode =
  | 'invalid-json'
  | 'too-large'
  | 'invalid-report'
  | 'invalid-evidence'
  | 'private-data'
  | 'multiple-runs';

/** Never include a property name, payload fragment, filename or parser exception. */
export class ReviewInputError extends Error {
  constructor(readonly code: InputCode) {
    super(code);
    this.name = 'ReviewInputError';
  }
}

const malformed = /[\u0000\uD800-\uDFFF\uFFFD]/u;
function invalid(): never {
  throw new ReviewInputError('invalid-json');
}

/**
 * A duplicate member could hide a private value or replace a failed check.
 * Count unquoted colons and compare to the number of surviving properties.
 * Works even when the second spelling uses JSON escapes. Check the depth
 * before allocating a parsed tree. JSON.parse remains the grammar authority.
 */
export function parseJson(text: string, maxBytes: number = MAX_REPORT_BYTES): unknown {
  if (typeof text !== 'string' || !Number.isSafeInteger(maxBytes) || maxBytes < 1) invalid();
  const cap = Math.min(maxBytes, MAX_REPORT_BYTES);
  if (text.length > cap || new TextEncoder().encode(text).length > cap) throw new ReviewInputError('too-large');
  if (malformed.test(text)) invalid();
  let keys = 0;
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString && c === '\\') i++;
    else if (c === '"') inString = !inString;
    else if (!inString) {
      if (c === '{' || c === '[') {
        if (++depth > 24) invalid();
      } else if (c === '}' || c === ']') depth--;
      else if (c === ':' && ++keys > 32_768) invalid();
    }
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    invalid();
  }
  let nodes = 0;
  function visit(value: unknown) {
    if (++nodes > 65_536) invalid();
    if (typeof value === 'string' && malformed.test(value)) invalid();
    if (typeof value === 'number' && !Number.isFinite(value)) invalid();
    if (Array.isArray(value)) {
      if (value.length > 32_768) invalid();
      for (const entry of value) visit(entry);
    } else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        if (malformed.test(key) || --keys < 0) invalid();
        visit(entry);
      }
    }
  }
  visit(data);
  if (keys !== 0) invalid();
  return data;
}
