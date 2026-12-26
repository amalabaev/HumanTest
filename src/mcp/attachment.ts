import {
  MAX_EVIDENCE_BYTES,
  parseEvidence,
  parseJson,
  ReviewInputError,
  type EvidenceReport,
} from '../review/codec';

/** OpenAI _meta["openai/fileParams"]. The download URL is a temporary credential. */
export interface Attachment {
  download_url: string;
  file_id: string;
  mime_type?: string;
  file_name?: string;
}
export interface AttachmentOptions {
  fetch?: typeof fetch;
  signal?: AbortSignal;
  /** Trusted, bundled public examples. Exact URL to JSON content. Never fetched. */
  samples?: ReadonlyMap<string, string>;
}

export type AttachmentErrorCode =
  | 'invalid-attachment'
  | 'unsupported-type'
  | 'untrusted-source'
  | 'too-large'
  | 'timeout'
  | 'cancelled'
  | 'download-failed'
  | 'invalid-evidence'
  | 'private-data'
  | 'invalid-json';

/** Do not echo links, names, identifiers, upstream errors or file contents. */
export class AttachmentError extends Error {
  constructor(readonly code: AttachmentErrorCode) {
    super(code);
    this.name = 'AttachmentError';
  }
}

const deadlineMs = 8000;
// files.* is documented for Actions. Native ChatGPT fileParams also delivers
// temporary links through regional sdmntpr* hosts. Permit just this single
// provider-controlled DNS label, with canonical HTTPS and no explicit port.
const deliveryOrigin = /^https:\/\/(?:files|sdmntpr[a-z0-9]{2,24})\.oaiusercontent\.com$/;
const fields = new Set(['file_id', 'download_url', 'mime_type', 'file_name']);

function checkMime(type: unknown) {
  // A .json file can arrive as an untyped blob. The bytes must still pass the
  // same fatal UTF-8 decoder, JSON parser and closed evidence schema.
  if (
    typeof type !== 'string' ||
    type.length > 128 ||
    /[\x00-\x08\x0a-\x1f\x7f]/.test(type) ||
    !/^(?:application\/(?:json|octet-stream)|text\/plain)(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
      type.trim(),
    )
  )
    throw new AttachmentError('unsupported-type');
}

function checkMetadata(file: Attachment) {
  if (
    !file ||
    typeof file !== 'object' ||
    Array.isArray(file) ||
    !Object.hasOwn(file, 'file_id') ||
    !Object.hasOwn(file, 'download_url') ||
    Object.keys(file).some((key) => !fields.has(key)) ||
    typeof file.file_id !== 'string' ||
    !/^[a-z0-9._-]{1,256}$/i.test(file.file_id) ||
    typeof file.download_url !== 'string' ||
    !file.download_url.length ||
    file.download_url.length > 8192
  )
    throw new AttachmentError('invalid-attachment');
  if (file.mime_type !== undefined) checkMime(file.mime_type);
  if (file.file_name !== undefined) {
    const name = file.file_name;
    if (typeof name !== 'string' || !name.length || name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(name))
      throw new AttachmentError('invalid-attachment');
    if (/\.private\.json$/i.test(name)) throw new AttachmentError('private-data');
    if (!/\.json$/i.test(name)) throw new AttachmentError('unsupported-type');
  }
}

function fileUrl(raw: string): string {
  const slash = raw.indexOf('/', 'https://'.length);
  if (slash < 0) throw new AttachmentError('untrusted-source');
  const origin = raw.slice(0, slash);
  if (!deliveryOrigin.test(origin) || /[\\#\x00-\x20\x7f]/.test(raw))
    throw new AttachmentError('untrusted-source');
  const url = new URL(raw);
  if (url.origin !== origin || url.username || url.password || url.pathname === '/')
    throw new AttachmentError('untrusted-source');
  return url.href;
}

function decode(text: string) {
  try {
    return parseEvidence(parseJson(text, MAX_EVIDENCE_BYTES));
  } catch (err) {
    if (
      err instanceof ReviewInputError &&
      (err.code === 'too-large' || err.code === 'private-data' || err.code === 'invalid-json')
    )
      throw new AttachmentError(err.code);
    throw new AttachmentError('invalid-evidence');
  }
}

async function readBody(response: Response, url: string, signal: AbortSignal) {
  const stream = response.body;
  if (!stream) throw new AttachmentError('download-failed');
  const reader = stream.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', cancel, { once: true });
  let complete = false;
  try {
    if (
      signal.aborted ||
      response.status !== 200 ||
      response.redirected ||
      (response.url && response.url !== url)
    )
      throw new AttachmentError('download-failed');
    checkMime(response.headers.get('content-type'));
    const length = response.headers.get('content-length');
    if (length !== null) {
      if (!/^\d+$/.test(length)) throw new AttachmentError('download-failed');
      if (Number(length) > MAX_EVIDENCE_BYTES) throw new AttachmentError('too-large');
    }
    // A missing or compressed Content-Length cannot constrain the decoded stream.
    const bytes = new Uint8Array(MAX_EVIDENCE_BYTES);
    let used = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (chunk.value.byteLength > bytes.length - used) throw new AttachmentError('too-large');
      bytes.set(chunk.value, used);
      used += chunk.value.byteLength;
    }
    complete = true;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
    } catch {
      throw new AttachmentError('invalid-json');
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

async function download(url: string, options: AttachmentOptions) {
  const ctl = new AbortController();
  const { signal } = options;
  // Bound the caller's wait even if an HTTP adapter ignores cancellation.
  const stopped = new Promise<never>((_, reject) => {
    ctl.signal.addEventListener('abort', () => reject(new AttachmentError('cancelled')), { once: true });
  });
  const cancel = () => ctl.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, deadlineMs);
  try {
    const request = (options.fetch ?? fetch)(url, {
      method: 'GET',
      // Reject all non-200 responses ourselves. 'manual' also works on Workers
      // without the fetch_redirect_error compatibility flag.
      redirect: 'manual',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      headers: { Accept: 'application/json, application/octet-stream, text/plain' },
      signal: ctl.signal,
    });
    const transfer = request.then((response) => readBody(response, url, ctl.signal));
    return await Promise.race([transfer, stopped]);
  } catch (err) {
    if (ctl.signal.aborted) throw new AttachmentError(signal?.aborted ? 'cancelled' : 'timeout');
    if (err instanceof AttachmentError) throw err;
    throw new AttachmentError('download-failed');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** Accept exactly one export a user selected, never a report or checkpoint. */
export async function readAttachment(
  file: Attachment,
  options: AttachmentOptions = {},
): Promise<EvidenceReport> {
  if (options.signal?.aborted) throw new AttachmentError('cancelled');
  checkMetadata(file);
  const sample = options.samples?.get(file.download_url);
  if (sample !== undefined) return decode(sample);
  return decode(await download(fileUrl(file.download_url), options));
}
