import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';

type Handler = (request: Request) => Promise<Response>;
const maxBytes = 64 * 1024;
const maxConcurrent = 32;
const passthrough = new Set([
  'accept',
  'accept-language',
  'content-type',
  'content-encoding',
  'host',
  'origin',
  'if-none-match',
  'if-modified-since',
  'range',
  'if-range',
]);
const hopByHop = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function settings(env: NodeJS.ProcessEnv) {
  const host = env.HOST ?? '127.0.0.1';
  const port = env.PORT ?? '8787';
  if (!/^(?:0|[1-9]\d{0,4})$/.test(port) || Number(port) > 65535)
    throw new Error('PORT must be an integer between 0 and 65535.');
  if (host !== 'localhost' && (!isIP(host) || host.includes('%')))
    throw new Error('HOST must be an IP address or localhost.');
  const raw = env.HUMANTEST_PUBLIC_ORIGIN;
  if (raw === undefined && !['127.0.0.1', '::1', 'localhost'].includes(host))
    throw new Error('External binding requires HUMANTEST_PUBLIC_ORIGIN and a TLS reverse proxy.');
  let origin: URL | undefined;
  if (raw !== undefined) {
    try {
      origin = new URL(raw);
      if (origin.protocol !== 'https:' || (raw !== origin.origin && raw !== origin.origin + '/'))
        throw new Error();
    } catch {
      throw new Error('HUMANTEST_PUBLIC_ORIGIN must be a canonical HTTPS origin without a path.');
    }
  }
  return { host, port: Number(port), origin };
}

function reject(res: ServerResponse, status: number, allow?: string) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return void res.destroy();
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    Connection: 'close',
    'Content-Length': '0',
    ...(allow ? { Allow: allow } : {}),
    ...(status === 503 ? { 'Retry-After': '1' } : {}),
  });
  res.end();
}

/** Bound chunked requests even without a Content-Length. Keep the socket
 * alive just long enough to send a 413 instead of a transport reset. */
async function body(req: IncomingMessage) {
  const storage = new Uint8Array(Number(req.headers['content-length'] ?? maxBytes));
  let size = 0;
  for await (const bytes of req.iterator({ destroyOnReturn: false })) {
    if (bytes.length > storage.length - size) return undefined;
    storage.set(bytes, size);
    size += bytes.length;
  }
  return storage.subarray(0, size);
}

async function serve(
  req: IncomingMessage,
  res: ServerResponse,
  base: URL,
  handler: Handler,
  signal: AbortSignal,
) {
  if (req.rawHeaders.length > 128) return reject(res, 431);
  const fields = req.headersDistinct;
  if (
    fields.host?.length !== 1 ||
    fields.host[0].toLowerCase() !== base.host ||
    (fields.origin && (fields.origin.length !== 1 || fields.origin[0] !== base.origin))
  )
    return reject(res, 403);
  const target = req.url ?? '';
  if (!target.startsWith('/') || target.startsWith('//') || /[\\#\x00-\x20\x7f]/.test(target))
    return reject(res, 400);
  const url = new URL(target, base);
  if (url.origin !== base.origin || url.pathname !== target.split('?', 1)[0]) return reject(res, 400);
  const rpc = url.pathname === '/mcp' || url.pathname === '/api/mcp';
  const method = req.method;
  if (rpc ? method !== 'POST' : method !== 'GET' && method !== 'HEAD')
    return reject(res, 405, rpc ? 'POST' : 'GET, HEAD');
  const length = Number(req.headers['content-length'] ?? 0);
  if (length > maxBytes) return reject(res, 413);
  if (!rpc && (length || req.headers['transfer-encoding'])) return reject(res, 400);

  // Do not pass cookies, credentials, forwarding headers or client IPs into
  // the worker. Reject ambiguous headers before Fetch joins them together.
  const headers = new Headers();
  for (const [name, values] of Object.entries(fields)) {
    if (!values || (!passthrough.has(name) && !name.startsWith('mcp-'))) continue;
    if (values.length !== 1 && name !== 'accept' && name !== 'accept-language') return reject(res, 400);
    headers.set(name, values.join(', '));
  }
  if (
    rpc &&
    (headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      (headers.has('content-encoding') && headers.get('content-encoding') !== 'identity'))
  )
    return reject(res, 415);
  const data = rpc ? await body(req) : undefined;
  if (rpc && !data) return reject(res, 413);
  if (signal.aborted) return;
  const request = new Request(url, { method, headers, body: data, signal });
  // Node links the Fetch request's signal through a weak reference. Keep
  // the request alive until close so even a stalled handler sees abort.
  res.once('close', () => {
    if (!request.bodyUsed) void request.body?.cancel().catch(() => {});
  });
  const response = await handler(request);
  if (signal.aborted) {
    await response.body?.cancel();
    return;
  }
  const outgoing: Record<string, string> = { 'x-content-type-options': 'nosniff' };
  response.headers.forEach((value, name) => {
    if (!hopByHop.has(name)) outgoing[name] = value;
  });
  res.writeHead(response.status, outgoing);
  if (!response.body || method === 'HEAD') {
    res.end();
    await response.body?.cancel();
    return;
  }
  await pipeline(Readable.fromWeb(response.body as ReadableStream<Uint8Array>), res, { signal });
}

/**
 * Node HTTP adapter. TLS terminates at the reverse proxy, which must retain
 * the public Host header. The request itself never defines its own origin.
 */
export async function startHttp(handler: Handler, env: NodeJS.ProcessEnv = process.env): Promise<Server> {
  const { host, port, origin } = settings(env);
  let active = 0;
  const server = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 5000,
      requestTimeout: 10000,
      connectionsCheckingInterval: 1000,
      keepAliveTimeout: 3000,
    },
    (req, res) => {
      if (active >= maxConcurrent) return reject(res, 503);
      const address = server.address();
      if (!address || typeof address === 'string') return reject(res, 503);
      const authority = isIP(host) === 6 ? '[' + host + ']' : host;
      const base = origin ?? new URL('http://' + authority + ':' + address.port);
      active++;
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
        reject(res, req.complete ? 504 : 408);
      }, 20000).unref();
      // Release the slot even when a disconnected client abandons a handler
      // that has not resolved its promise yet.
      res.once('close', () => {
        clearTimeout(timer);
        active--;
        if (!res.writableFinished) controller.abort();
      });
      void serve(req, res, base, handler, controller.signal).catch(() => reject(res, 500));
    },
  );
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 128;
  await new Promise<void>((resolve, rejectListen) => {
    server.once('error', rejectListen);
    server.listen({ host, port }, () => {
      server.off('error', rejectListen);
      resolve();
    });
  });
  return server;
}
