import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  isJsonContentType,
  isLegacyRequest,
  type McpServer,
  PROTOCOL_VERSION_META_KEY,
  readRequestBody,
  SERVER_INFO_META_KEY,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import { MAX_EVIDENCE_BYTES, parseJson } from '../review/validation-json';
import type { AttachmentErrorCode } from './attachment';

// Only the tool arguments (file references) arrive here. Evidence files have a
// separate limit at download time. No request, payload, URL or error is logged.
const limit = 64 * 1024;
const modern = '2026-07-28';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
type Id = number | string;
function object(item: unknown): item is Record<string, unknown> {
  return !!item && typeof item === 'object' && !Array.isArray(item);
}
function validId(id: unknown): id is Id {
  return Number.isSafeInteger(id) || (typeof id === 'string' && id.length <= 256 && !/[\x00-\x1f]/.test(id));
}
// A specific exclusion of JSON takes precedence over broader wildcards.
function acceptsJson(accept: string | null) {
  const ranges = (accept ?? '*/*')
    .toLowerCase()
    .split(',')
    .map((part) => part.trim().split(/\s*;\s*/));
  for (const type of ['application/json', 'application/*', '*/*']) {
    const matching = ranges.filter((parts) => parts[0] === type);
    if (matching.length)
      return matching.some(([, ...params]) => {
        const quality = params.find((param) => /^q\s*=/.test(param));
        return (
          !quality ||
          (/^q\s*=\s*(?:1(?:\.0{0,3})?|0\.\d{1,3})$/.test(quality) && Number(quality.split('=')[1]) > 0)
        );
      });
  }
  return false;
}
function error(status: number, code: number, message: string, id: Id | null = null, data?: unknown) {
  return Response.json(
    { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } },
    { status, headers: status === 405 ? { ...headers, Allow: 'POST' } : headers },
  );
}
function disconnected() {
  return new Response(null, { status: 499, headers });
}

const toolErrors = {
  'invalid-attachment': 'Choose an exported HumanTest JSON file.',
  'unsupported-type': 'Only HumanTest evidence JSON files are supported.',
  'untrusted-source': 'Choose a file attached in this conversation.',
  'too-large': `Choose a HumanTest evidence export of at most ${MAX_EVIDENCE_BYTES / 1024} KiB.`,
  timeout: 'The attachment download timed out.',
  cancelled: 'The attachment download was cancelled.',
  'download-failed': 'The attachment could not be downloaded. Attach the export again.',
  'invalid-evidence': 'Export the report with HumanTest and attach the resulting evidence JSON file.',
  'private-data': 'Keep private checkpoints local. Attach only a HumanTest evidence export.',
  'invalid-json': 'The attachment is not a valid JSON document.',
  'invalid-input': 'Check the tool parameters and attach the requested evidence exports.',
  'service-error': 'The analysis could not be completed.',
} satisfies Record<AttachmentErrorCode | 'invalid-input' | 'service-error', string>;
const rpcErrors = new Map([
  [-32700, 'Parse error'],
  [-32600, 'Invalid request'],
  [-32601, 'Method not found'],
  [-32602, 'Invalid parameters'],
  [-32603, 'Internal error'],
  [-32000, 'Request rejected'],
  [-32020, 'Header mismatch'],
  [-32021, 'Missing client capability'],
  [-32022, 'Unsupported protocol version'],
]);

// A schema error from the SDK can otherwise echo an unknown argument name
// or a tool exception verbatim. Keep the protocol codes clients depend on.
async function reply(response: Response): Promise<Response> {
  const { status } = response;
  if (!response.body) return new Response(null, { status, headers });
  const payload: unknown = await response.json();
  if (!object(payload)) return error(500, -32603, 'Internal error');
  const id = validId(payload.id) ? payload.id : null;
  if (object(payload.error)) {
    const n = payload.error.code;
    const code = typeof n === 'number' && rpcErrors.has(n) ? n : -32603;
    const requested = object(payload.error.data) ? payload.error.data.requested : undefined;
    const data =
      code === -32022
        ? {
            supported: [modern],
            requested:
              typeof requested === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : 'unknown',
          }
        : undefined;
    return error(status, code, rpcErrors.get(code)!, id, data);
  }
  const result = payload.result;
  if (object(result) && result.isError) {
    const input = object(result.structuredContent) ? result.structuredContent.code : undefined;
    // Only use the SDK's fixed validation prefix to classify the failure.
    // Unexpected exceptions are service errors, not bad user input.
    const first = Array.isArray(result.content) ? result.content[0] : undefined;
    const invalid =
      object(first) &&
      typeof first.text === 'string' &&
      /^(?:Input validation error: )?Invalid arguments for tool /.test(first.text);
    const code =
      typeof input === 'string' && Object.hasOwn(toolErrors, input)
        ? (input as keyof typeof toolErrors)
        : invalid
          ? 'invalid-input'
          : 'service-error';
    const info = object(result._meta) ? result._meta[SERVER_INFO_META_KEY] : undefined;
    payload.result = {
      isError: true,
      content: [{ type: 'text', text: toolErrors[code] }],
      structuredContent: { code },
      ...(result.resultType === 'complete' ? { resultType: 'complete' } : {}),
      ...(info ? { _meta: { [SERVER_INFO_META_KEY]: info } } : {}),
    };
  }
  return Response.json(payload, { status, headers });
}

// A catalogue gateway may issue just a bare JSON-RPC discovery probe. Normalize
// *only* the empty, unversioned probe. Explicit protocol metadata and mismatches
// always go to the SDK, including its required HTTP header checks.
function adaptProbe(body: Record<string, unknown>, h: Headers) {
  const params = body.params;
  if (
    body.method === 'server/discover' &&
    (params === undefined || (object(params) && Object.keys(params).length === 0)) &&
    !h.has('mcp-protocol-version') &&
    !h.has('mcp-method') &&
    !h.has('mcp-name')
  ) {
    h.set('MCP-Protocol-Version', modern);
    h.set('MCP-Method', 'server/discover');
    body.params = {
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: modern,
        [CLIENT_INFO_META_KEY]: { name: 'humantest-discovery-adapter', version: '1' },
        [CLIENT_CAPABILITIES_META_KEY]: {},
      },
    };
  }
}

// Use the SDK's era classifier and explicitly request JSON for *both* eras.
// The stock stateless fallback uses SSE in 2025 even in JSON response mode.
async function dispatch(req: Request, body: object, factory: () => McpServer): Promise<Response> {
  if (await isLegacyRequest(req, body)) {
    const server = factory();
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
      maxRequestBodySize: limit,
    });
    // The legacy JSON transport does not observe the HTTP signal or settle
    // its pending response on close. End the exchange and let server.close()
    // cancel any in-flight tool (including its attachment downloads).
    let stop!: () => void;
    const stopped = new Promise<Response>((resolve) => {
      stop = () => resolve(disconnected());
    });
    req.signal?.addEventListener('abort', stop, { once: true });
    try {
      await server.connect(transport);
      if (req.signal?.aborted) return disconnected();
      return await Promise.race([transport.handleRequest(req, { parsedBody: body }), stopped]);
    } finally {
      req.signal?.removeEventListener('abort', stop);
      await server.close();
    }
  }
  const handler = createMcpHandler(factory, {
    legacy: 'reject',
    responseMode: 'json',
    logger: {},
    maxRequestBodySize: limit,
  });
  try {
    return await handler.fetch(req, { parsedBody: body });
  } finally {
    await handler.close();
  }
}

/** A single, stateless exchange. The HTTP adapter must supply a trusted URL. */
export async function handleMcp(request: Request, factory: () => McpServer): Promise<Response> {
  const url = new URL(request.url);
  const h = request.headers;
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    (h.has('origin') && h.get('origin') !== url.origin) ||
    (h.has('host') && h.get('host')?.toLowerCase() !== url.host)
  )
    return error(403, -32000, 'Forbidden');
  if (request.method !== 'POST') return error(405, -32000, 'Method not allowed');
  if (
    !isJsonContentType(h.get('content-type')) ||
    (h.has('content-encoding') && h.get('content-encoding') !== 'identity')
  )
    return error(415, -32000, 'Expected application/json');
  if (!acceptsJson(h.get('accept'))) return error(406, -32000, 'Expected an application/json client');
  if (request.signal?.aborted) return disconnected();
  let body: unknown;
  try {
    const raw = await readRequestBody(request, limit);
    if (request.signal?.aborted) return disconnected();
    if (raw.tooLarge) {
      void request.body?.cancel().catch(() => {});
      return error(413, -32000, 'Request body too large');
    }
    body = parseJson(raw.text, limit);
  } catch {
    if (request.signal?.aborted) return disconnected();
    return error(400, -32700, 'Parse error');
  }
  if (
    !object(body) ||
    body.jsonrpc !== '2.0' ||
    typeof body.method !== 'string' ||
    ('id' in body && !validId(body.id)) ||
    'result' in body ||
    'error' in body
  )
    return error(400, -32600, 'Expected one JSON-RPC request or notification');
  const id = validId(body.id) ? body.id : null;
  if (body.method === 'subscriptions/listen' || body.method === 'events/stream')
    return error(404, -32601, 'Method not found', id);
  try {
    const forwarded = new Headers({ 'Content-Type': 'application/json' });
    h.forEach((value, name) => {
      if (name.startsWith('mcp-')) forwarded.set(name, value);
    });
    adaptProbe(body, forwarded);
    // The SDK accepts both response types. This endpoint emits only JSON,
    // also for simple gateways accepting application/json alone.
    forwarded.set('Accept', 'application/json, text/event-stream');
    // Keep the sanitized request reachable while dispatch is waiting. The
    // automatic signal link in Node is weak and can disappear during GC.
    const relay = new AbortController();
    const req = new Request(url.origin + url.pathname, {
      method: 'POST',
      headers: forwarded,
      signal: relay.signal,
    });
    const stop = () => {
      if (!req.signal?.aborted) relay.abort();
    };
    request.signal?.addEventListener('abort', stop, { once: true });
    try {
      return await reply(await dispatch(req, body, factory));
    } finally {
      request.signal?.removeEventListener('abort', stop);
    }
  } catch {
    if (request.signal?.aborted) return disconnected();
    return error(500, -32603, 'Internal error', id);
  }
}
