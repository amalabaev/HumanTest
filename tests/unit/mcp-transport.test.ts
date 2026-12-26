import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import {
  McpServer,
  PROTOCOL_VERSION_META_KEY,
  CLIENT_INFO_META_KEY,
  CLIENT_CAPABILITIES_META_KEY,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { handleMcp } from '../../src/mcp/transport';

// Both SDK clients use an in-memory fetch. No network call or disk input.
const endpoint = new URL('https://example.test/mcp');
const marker = 'private-test-marker';
const json = { 'content-type': 'application/json; charset=utf-8' };
const base = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
const modern = '2026-07-28';
function makeServer() {
  const server = new McpServer(
    { name: 'test', version: '1.0.0' },
    { capabilities: { tools: { listChanged: false } }, logger: {} },
  );
  server.registerTool(
    'check',
    {
      description: 'Compute the successor of a test integer.',
      inputSchema: z.strictObject({ number: z.int() }),
    },
    async ({ number }) => {
      if (number === -1) throw new Error(marker);
      if (number === -2)
        return {
          isError: true,
          content: [{ type: 'text', text: marker }],
          structuredContent: { code: 'invalid-evidence', private: marker },
        };
      return { content: [{ type: 'text', text: 'OK' }], structuredContent: { next: number + 1 } };
    },
  );
  return server;
}
function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request(endpoint, {
    method: 'POST',
    headers: { ...json, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

for (const mode of ['auto', 'legacy'] as const) {
  test('MCP official ' + mode + ' client negotiates, lists and calls without state', async () => {
    const client = new Client({ name: 'client', version: '1' }, { versionNegotiation: { mode }, logger: {} });
    const seen: string[] = [];
    const transport = new StreamableHTTPClientTransport(endpoint, {
      fetch: async (url, init) => {
        const req = new Request(url, init);
        if (req.method === 'POST') seen.push(((await req.clone().json()) as { method: string }).method);
        const response = await handleMcp(req, makeServer);
        assert.equal(response.headers.get('mcp-session-id'), null);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        if (response.status === 202) assert.equal(response.body, null);
        else assert.equal(response.headers.get('content-type'), 'application/json');
        return response;
      },
    });
    try {
      await client.connect(transport);
      assert.equal(client.getNegotiatedProtocolVersion(), mode === 'auto' ? modern : '2025-11-25');
      assert.equal(seen[0], mode === 'auto' ? 'server/discover' : 'initialize');
      const list = await client.listTools();
      assert.deepEqual(
        list.tools.map((t) => t.name),
        ['check'],
      );
      assert.equal(list.tools[0].inputSchema.additionalProperties, false);
      const call = (args: Record<string, unknown>) => client.callTool({ name: 'check', arguments: args });
      assert.deepEqual((await call({ number: 12 })).structuredContent, { next: 13 });
      for (const [args, code] of [
        [{ number: 1, [marker]: true }, 'invalid-input'],
        [{ number: -1 }, 'service-error'],
        [{ number: -2 }, 'invalid-evidence'],
      ] as const) {
        const failure = await call(args);
        assert.equal(failure.isError, true);
        assert.deepEqual(failure.structuredContent, { code });
        assert.ok(!JSON.stringify(failure).includes(marker));
      }
    } finally {
      await client.close();
    }
  });

  test('MCP ' + mode + ' disconnect cancels an in-flight tool', { timeout: 3000 }, async () => {
    const stop = new AbortController();
    let cancelled = false;
    const server = makeServer();
    server.registerTool(
      'wait',
      { description: 'Wait for cancellation.', inputSchema: z.strictObject({}) },
      async (_, ctx) => {
        const waiting = new Promise<void>((resolve) => {
          ctx.mcpReq.signal.addEventListener(
            'abort',
            () => {
              cancelled = true;
              resolve();
            },
            { once: true },
          );
        });
        stop.abort();
        await waiting;
        return { content: [] };
      },
    );
    const current = mode === 'auto';
    const params = {
      name: 'wait',
      arguments: {},
      ...(current
        ? {
            _meta: {
              [PROTOCOL_VERSION_META_KEY]: modern,
              [CLIENT_CAPABILITIES_META_KEY]: {},
              [CLIENT_INFO_META_KEY]: { name: 'test', version: '1' },
            },
          }
        : {}),
    };
    const req = post(
      { ...base, method: 'tools/call', params },
      current ? { 'mcp-protocol-version': modern, 'mcp-method': 'tools/call', 'mcp-name': 'wait' } : {},
    );
    const response = await handleMcp(new Request(req, { signal: stop.signal }), () => server);
    assert.equal(response.status, 499);
    assert.equal(cancelled, true);
  });
}

test('MCP bare discovery works without an initialize session', async () => {
  const response = await handleMcp(post({ ...base, method: 'server/discover' }), makeServer);
  assert.equal(response.status, 200);
  const data = (await response.json()) as {
    result: { supportedVersions: string[]; capabilities: { tools: unknown } };
  };
  assert.ok(data.result.supportedVersions.includes(modern));
  assert.deepEqual(data.result.capabilities.tools, { listChanged: false });
  const next = await handleMcp(
    post(base, { accept: 'application/json', host: endpoint.host, origin: endpoint.origin }),
    makeServer,
  );
  assert.equal(next.status, 200);
  assert.match(await next.text(), /"name":"check"/);
});

test('MCP request validation rejects before constructing a server', async () => {
  let count = 0;
  function never() {
    count++;
    return makeServer();
  }
  for (const [request, status] of [
    [new Request(endpoint), 405],
    [new Request(endpoint, { method: 'DELETE' }), 405],
    [post(base, { origin: 'null' }), 403],
    [post(base, { origin: endpoint.origin + '.' + marker }), 403],
    [post(base, { host: 'wrong.test' }), 403],
    [post(base, { 'content-type': 'text/plain' }), 415],
    [post(base, { 'content-type': 'application/jsonp' }), 415],
    [post(base, { 'content-encoding': 'gzip' }), 415],
    [post(base, { accept: 'text/html' }), 406],
    [post(base, { accept: '*/*, application/json; q=0' }), 406],
    [post(base, { accept: 'text/event-stream, application/*;q=0.000' }), 406],
    [post(base, { 'content-length': '65537' }), 413],
    [post({ ...base, params: { blob: 'é'.repeat(32768) } }), 413],
    [post('{"invalid":"' + marker), 400],
    [post('{"id":1,"id":2,"method":"tools/list","jsonrpc":"2.0"}'), 400],
    [post([base, base]), 400],
    [post({ jsonrpc: '2.0', id: 1, result: {} }), 400],
    [post({ ...base, id: {} }), 400],
    [post({ ...base, method: 'subscriptions/listen' }), 404],
  ] as const) {
    const res = await handleMcp(request, never);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    if (status === 405) assert.equal(res.headers.get('allow'), 'POST');
    assert.ok(!(await res.text()).includes(marker));
  }
  assert.equal(count, 0);
});

test('MCP parallel exchanges have disjoint tool calls even when the RPC IDs coincide', async () => {
  let instances = 0;
  const results = await Promise.all(
    Array.from({ length: 12 }, async (_, n) => {
      const request = post(
        { ...base, method: 'tools/call', params: { name: 'check', arguments: { number: n } } },
        { accept: 'application/json; q=0.75, text/event-stream' },
      );
      const response = await handleMcp(request, () => {
        instances++;
        return makeServer();
      });
      assert.equal(response.status, 200);
      const message = (await response.json()) as {
        id: number;
        result: { structuredContent: { next: number } };
      };
      assert.equal(message.id, base.id);
      return message.result.structuredContent.next;
    }),
  );
  assert.equal(instances, results.length);
  assert.deepEqual(
    results,
    Array.from({ length: 12 }, (_, n) => n + 1),
  );
});

test('MCP message limit includes bytes across chunks and allows exactly 64 KiB', async () => {
  const payload = JSON.stringify(base).padEnd(65536);
  assert.equal((await handleMcp(post(payload), makeServer)).status, 200);
  let cancelled = false;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload));
      controller.enqueue(new Uint8Array([32]));
    },
    cancel() {
      cancelled = true;
    },
  });
  const request = new Request(endpoint, {
    method: 'POST',
    headers: json,
    body: stream,
    duplex: 'half',
  } as RequestInit);
  assert.equal((await handleMcp(request, makeServer)).status, 413);
  assert.equal(cancelled, true);
});

test('MCP explicit version and header validation is delegated to the SDK, without echoing metadata', async () => {
  const envelope = (version: string) => ({
    ...base,
    params: {
      _meta: {
        [PROTOCOL_VERSION_META_KEY]: version,
        [CLIENT_CAPABILITIES_META_KEY]: {},
        [CLIENT_INFO_META_KEY]: { name: 'test', version: '1' },
      },
    },
  });
  const headers = { 'mcp-protocol-version': modern, 'mcp-method': base.method };
  for (const [request, code] of [
    [post(envelope(modern), { ...headers, 'mcp-method': marker }), -32020],
    [post(envelope(modern), { 'mcp-protocol-version': modern }), -32020],
    [post({ ...base, method: 'server/discover' }, { ...headers, 'mcp-method': 'server/discover' }), -32602],
    [post(envelope('2099-01-01'), { ...headers, 'mcp-protocol-version': '2099-01-01' }), -32022],
  ] as const) {
    const res = await handleMcp(request, makeServer);
    assert.equal(res.status, 400);
    const data = (await res.json()) as { id: number; error: { code: number; data?: { supported: string[] } } };
    assert.equal(data.id, base.id);
    assert.equal(data.error.code, code);
    if (code === -32022) assert.deepEqual(data.error.data?.supported, [modern]);
    assert.ok(!JSON.stringify(data).includes(marker));
  }
});

test('MCP server faults, unknown tools and aborts never leak diagnostics', async () => {
  const failure = await handleMcp(post(base), () => {
    throw new Error(marker);
  });
  assert.equal(failure.status, 500);
  assert.ok(!(await failure.text()).includes(marker));
  const unknown = await handleMcp(
    post({ ...base, method: 'tools/call', params: { name: marker } }),
    makeServer,
  );
  assert.ok(!(await unknown.text()).includes(marker));
  const aborted = new Request(post(base), { signal: AbortSignal.abort() });
  assert.equal((await handleMcp(aborted, makeServer)).status, 499);
});
