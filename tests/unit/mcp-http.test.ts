import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { request, type IncomingHttpHeaders, type RequestOptions } from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startHttp } from '../../src/mcp/http';
import { remoteRequest } from '../../src/mcp/remote';
import { projectReport } from '../../src/review/codec';
import before from '../fixtures/review/library-before.json';
import after from '../fixtures/review/library-after.json';

const json = { 'Content-Type': 'application/json; charset=utf-8' };
const secret = 'private-test-marker';
function decision(result: unknown) {
  assert.ok(result && typeof result === 'object' && 'decision' in result);
  return result.decision;
}
const info = async () =>
  new Response('HumanTest help', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

async function loopback(t: TestContext, handler: Parameters<typeof startHttp>[0], publicOrigin?: string) {
  const server = await startHttp(handler, { PORT: '0', HUMANTEST_PUBLIC_ORIGIN: publicOrigin });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  assert.equal(address.address, '127.0.0.1');
  assert.ok(address.port > 0);
  return new URL('http://127.0.0.1:' + address.port);
}

// Exercise HTTP framing and explicit Host headers using a real loopback
// socket. All addresses point to a temporary in-process server.
function http(base: URL, opts: RequestOptions = {}, chunks: string[] = []) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const req = request(base, { ...opts, agent: false, timeout: 5000 }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.once('error', reject);
      res.once('end', () => resolve({ status: res.statusCode!, headers: res.headers, text }));
    });
    req.once('error', reject);
    req.once('timeout', () => req.destroy(new Error('timed out on loopback')));
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}

for (const [mode, path] of [
  ['auto', '/mcp'],
  ['legacy', '/api/mcp'],
] as const) {
  test('HTTP ' + path + ' runs exported library evidence with the ' + mode + ' SDK client', async (t) => {
    const a = { file_id: 'before', download_url: 'https://example.test/before.json' };
    const b = { file_id: 'after', download_url: 'https://example.test/after.json' };
    const samples = new Map([
      [a.download_url, JSON.stringify(projectReport(before))],
      [b.download_url, JSON.stringify(projectReport(after))],
    ]);
    const base = await loopback(t, (req) =>
      remoteRequest(req, { samples, fetch: async () => assert.fail('unexpected download') }),
    );
    const client = new Client(
      { name: 'loopback', version: '1.0.0' },
      { versionNegotiation: { mode }, logger: {} },
    );
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(path, base)));
      assert.equal(client.getNegotiatedProtocolVersion(), mode === 'auto' ? '2026-07-28' : '2025-11-25');
      const listed = await client.listTools();
      assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
        'audit_save_evidence',
        'compare_save_evidence',
      ]);
      const audit = await client.callTool({ name: 'audit_save_evidence', arguments: { file: a } });
      assert.equal(decision(audit.structuredContent), 'issue');
      const compare = await client.callTool({
        name: 'compare_save_evidence',
        arguments: { before: a, after: b, sameScenario: true },
      });
      assert.equal(decision(compare.structuredContent), 'fixed');
      const invalid = await client.callTool({
        name: 'audit_save_evidence',
        arguments: { file: { ...b, file_name: 'checkpoint.private.json' } },
      });
      assert.equal(invalid.isError, true);
      assert.deepEqual(invalid.structuredContent, { code: 'private-data' });
      assert.ok(!JSON.stringify(invalid).includes('checkpoint.private.json'));
    } finally {
      await client.close();
    }
  });
}

test('HTTP serves GET and HEAD documents, gates writes and rejects ambiguous targets', async (t) => {
  let calls = 0;
  const base = await loopback(t, async () => {
    calls++;
    return info();
  });
  const get = await http(base, { path: '/help?lang=fr' });
  assert.equal(get.status, 200);
  assert.equal(get.text, 'HumanTest help');
  assert.equal(get.headers['content-type'], 'text/html; charset=utf-8');
  assert.equal(get.headers['x-content-type-options'], 'nosniff');
  const head = await http(base, { method: 'HEAD', path: '/help' });
  assert.equal(head.status, 200);
  assert.equal(head.text, '');
  for (const [method, path, status, allow] of [
    ['GET', '/mcp', 405, 'POST'],
    ['POST', '/docs', 405, 'GET, HEAD'],
    ['PATCH', '/api/mcp', 405, 'POST'],
    ['OPTIONS', '/private', 405, 'GET, HEAD'],
    ['GET', '/x/../mcp', 400, undefined],
    ['GET', '//example.test', 400, undefined],
    ['GET', 'http://example.test/', 400, undefined],
  ] as const) {
    const res = await http(base, { method, path });
    assert.equal(res.status, status);
    assert.equal(res.headers.allow, allow);
  }
  assert.equal(calls, 2);
});

test('HTTP binds only to the configured authority and strips forwarding and credential headers', async (t) => {
  const origin = 'https://public.example.test:8443';
  const host = new URL(origin).host;
  const seen: Request[] = [];
  const base = await loopback(
    t,
    async (req) => {
      seen.push(req);
      return new Response('OK', { headers: { 'set-cookie': secret } });
    },
    origin,
  );
  const ignored = {
    Forwarded: secret,
    'X-Forwarded-Host': host,
    'X-Forwarded-Proto': 'https',
    Authorization: secret,
    Cookie: secret,
  };
  for (const headers of [
    ignored,
    { Host: 'other.test', ...ignored },
    { Host: host, Origin: 'null' },
    { Host: host, Origin: 'https://public.example.test' },
    { Host: host, Origin: [origin, origin] },
  ]) {
    const blocked = await http(base, { headers });
    assert.equal(blocked.status, 403);
    assert.ok(!blocked.text.includes(secret));
  }
  const ok = await http(base, { path: '/docs?lang=en', headers: { ...ignored, Host: host, Origin: origin } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['set-cookie'], undefined);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, origin + '/docs?lang=en');
  assert.deepEqual(Object.fromEntries(seen[0].headers), { host, origin });
});

test('HTTP enforces 64 KiB on declared and chunked bodies and bounds the headers', async (t) => {
  let calls = 0;
  const base = await loopback(t, async (req) => {
    calls++;
    return new Response(String((await req.arrayBuffer()).byteLength));
  });
  const options = { method: 'POST', path: '/mcp', headers: json };
  const unit = 'é'.repeat(16384);
  const ok = await http(base, options, [unit, unit]);
  assert.equal(ok.status, 200);
  assert.equal(ok.text, '65536');
  assert.equal((await http(base, options, [unit, unit, 'x'])).status, 413);
  assert.equal((await http(base, { ...options, headers: { ...json, 'Content-Length': '65537' } })).status, 413);
  assert.equal(
    (await http(base, { ...options, headers: { ...json, 'Content-Encoding': 'gzip' } })).status,
    415,
  );
  assert.equal((await http(base, { ...options, headers: { 'content-type': 'text/html' } })).status, 415);
  assert.equal((await http(base, { headers: { 'x-test': 'x'.repeat(8192) } })).status, 431);
  assert.equal(
    (await http(base, { headers: Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['x-' + i, 'ok'])) }))
      .status,
    431,
  );
  assert.equal(calls, 1);
});

test('HTTP rejects unsafe bind configuration before starting a listener and suppresses diagnostics', async (t) => {
  for (const port of ['-1', '0.1', '01', '65536', '9000junk']) {
    await assert.rejects(startHttp(info, { PORT: port }), /PORT/);
  }
  await assert.rejects(startHttp(info, { PORT: '0', HOST: '127.0.0.2' }), /HUMANTEST_PUBLIC_ORIGIN/);
  for (const origin of [
    '',
    'http://example.test',
    'https://' + secret + '@example.test',
    'https://example.test/mcp',
    'https://example.test?token=' + secret,
    'https://example.test#' + secret,
  ]) {
    await assert.rejects(
      startHttp(info, { PORT: '0', HUMANTEST_PUBLIC_ORIGIN: origin }),
      (err: Error) => err.message.includes('HUMANTEST_PUBLIC_ORIGIN') && !err.message.includes(secret),
    );
  }
  const base = await loopback(t, async () => {
    throw new Error(secret);
  });
  const response = await http(base);
  assert.equal(response.status, 500);
  assert.equal(response.text, '');
});

function gate() {
  let open!: () => void;
  const waiting = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, waiting };
}

test('HTTP disconnect cancels the downstream request and releases its slot', { timeout: 5000 }, async (t) => {
  const started = gate(),
    stopped = gate();
  const base = await loopback(t, async (req) => {
    if (req.url.endsWith('/wait')) {
      req.signal.addEventListener('abort', stopped.open, { once: true });
      started.open();
      await stopped.waiting;
    }
    return info();
  });
  const ctl = new AbortController();
  const pending = fetch(new URL('/wait', base), { signal: ctl.signal });
  await started.waiting;
  ctl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  await stopped.waiting;
  assert.equal((await http(base)).status, 200);
});

test('HTTP closes unread request bodies after an early response', async (t) => {
  const requests: Request[] = [];
  const base = await loopback(t, async (req) => {
    requests.push(req);
    return new Response(null, { status: 429 });
  });
  const result = await http(base, { method: 'POST', path: '/mcp', headers: json }, ['{}']);
  assert.equal(result.status, 429);
  assert.equal(requests[0]?.bodyUsed, true);
  assert.equal((await requests[0].body?.getReader().read())?.done, true);
});

test(
  'HTTP rejects overload without queuing and recovers once requests finish',
  { timeout: 8000 },
  async (t) => {
    const full = gate(),
      release = gate();
    let started = 0;
    const base = await loopback(t, async () => {
      if (++started === 32) full.open();
      await release.waiting;
      return info();
    });
    const pending = Promise.all(Array.from({ length: 32 }, () => http(base)));
    try {
      await Promise.race([full.waiting, pending]);
      const busy = await http(base);
      assert.equal(busy.status, 503);
      assert.equal(busy.headers['retry-after'], '1');
      assert.equal(started, 32);
    } finally {
      release.open();
    }
    assert.ok((await pending).every((r) => r.status === 200));
    assert.equal((await http(base)).status, 200);
  },
);
