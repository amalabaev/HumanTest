import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AttachmentError,
  readAttachment,
  type Attachment,
  type AttachmentErrorCode,
} from '../../src/mcp/attachment';
import { MAX_EVIDENCE_BYTES, projectReport } from '../../src/review/codec';
import raw from '../fixtures/review/library-after.json';

const good = projectReport(raw);
const shared = JSON.stringify(good);
const url = 'https://files.oaiusercontent.com/file-example?signature=never-echo-this';
const file: Attachment = { file_id: 'file-example', download_url: url };
const media = { 'Content-Type': 'application/json; charset=UTF-8' };
const encoder = new TextEncoder();
function failure(code: AttachmentErrorCode) {
  return (err: unknown) => {
    assert.ok(err instanceof AttachmentError);
    assert.equal(err.code, code);
    assert.equal(err.message, code);
    assert.equal(err.cause, undefined);
    assert.doesNotMatch(JSON.stringify(err), /never-echo-this|file-example|secret\.json/);
    return true;
  };
}
async function withoutNetwork(run: (fetch: typeof globalThis.fetch) => Promise<void>) {
  let calls = 0;
  await run(async () => {
    calls++;
    throw new Error('Unexpected request');
  });
  assert.equal(calls, 0);
}

test('MCP file reads send a fresh bounded GET without credentials or redirect following', async () => {
  let calls = 0;
  const output = await readAttachment(file, {
    fetch: async (target, init) => {
      calls++;
      assert.equal(String(target), url);
      assert.equal(init?.method, 'GET');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.credentials, 'omit');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.cache, 'no-store');
      assert.ok(init.signal && !init.signal.aborted);
      assert.deepEqual([...new Headers(init.headers).keys()], ['accept']);
      return new Response(shared, { headers: media });
    },
  });
  assert.equal(calls, 1);
  assert.deepEqual(output, good);
  assert.doesNotMatch(JSON.stringify(output), /file-example|never-echo-this/);
});

test('exact bundled examples are decoded through the same closed schema, without HTTP', async () => {
  const here = 'https://examples.invalid/after.json';
  const sample = { ...file, download_url: here, file_name: 'résultat (1).JSON', mime_type: 'application/json' };
  const samples = new Map([[here, shared]]);
  await withoutNetwork(async (fetch) => {
    assert.deepEqual(await readAttachment(sample, { samples, fetch }), good);
    await assert.rejects(
      readAttachment({ ...sample, download_url: here + '?x=1' }, { samples, fetch }),
      failure('untrusted-source'),
    );
    samples.set(here, JSON.stringify(raw));
    await assert.rejects(readAttachment(sample, { samples, fetch }), failure('invalid-evidence'));
    samples.set(here, ' '.repeat(MAX_EVIDENCE_BYTES + 1));
    await assert.rejects(readAttachment(sample, { samples, fetch }), failure('too-large'));
  });
});

test('regional ChatGPT file delivery works without forwarding account credentials', async () => {
  const download_url = url.replace('files.', 'sdmntprdenmarkeast.');
  const evidence = await readAttachment(
    { ...file, download_url },
    {
      fetch: async (target, init) => {
        assert.equal(target, download_url);
        assert.equal(init?.credentials, 'omit');
        assert.equal(init?.redirect, 'manual');
        return new Response(shared, { headers: media });
      },
    },
  );
  assert.deepEqual(evidence, good);
});

test('only delivery URLs on approved HTTPS origins can start a download', async () => {
  await withoutNetwork(async (fetch) => {
    for (const download_url of [
      'not-a-url',
      'http://files.oaiusercontent.com/file-example',
      'file:///private.json',
      'https://example.invalid/file-example',
      'https://sub.files.oaiusercontent.com/file-example',
      'https://sdmntprdenmarkeast.oaiusercontent.com.example.invalid/file-example',
      'https://sdmntprdenmarkeast.oaiusercontent.com:443/file-example',
      'https://sdmntprdenmarkeast.other.oaiusercontent.com/file-example',
      'https://anywhere.oaiusercontent.com/file-example',
      'https://files.oaiusercontent.com.example.invalid/file-example',
      'https://files.oaiusercontent.com:8443/file-example',
      'https://guest@files.oaiusercontent.com/file-example',
      'https://files.oaiusercontent.com/',
      'https://files.oaiusercontent.com/file-example#part',
      url + '\t',
      url + '\\',
    ]) {
      await assert.rejects(readAttachment({ ...file, download_url }, { fetch }), failure('untrusted-source'));
    }
  });
});

test('private filenames, malformed metadata and unaccepted types fail before a network request', async () => {
  await withoutNetwork(async (fetch) => {
    for (const patch of [
      { file_id: '' },
      { file_id: 'bad id' },
      { file_id: 'x'.repeat(257) },
      { file_name: '../item.json' },
      { file_name: 'a\\b.json' },
      { file_name: '\nfile.json' },
      { extra: 'unknown' },
      { download_url: 'x'.repeat(8193) },
    ]) {
      await assert.rejects(readAttachment({ ...file, ...patch }, { fetch }), failure('invalid-attachment'));
    }
    for (const patch of [
      { mime_type: 'text/html' },
      { mime_type: 'application/json; charset=latin-1' },
      { file_name: 'secret.sql' },
      { file_name: 'app.js' },
      { file_name: 'file.json.zip' },
    ])
      await assert.rejects(readAttachment({ ...file, ...patch }, { fetch }), failure('unsupported-type'));
    await assert.rejects(
      readAttachment({ ...file, file_name: 'checkpoint.PRIVATE.json' }, { fetch }),
      failure('private-data'),
    );
  });
});

test('non-200, redirected, missing body and failed responses disclose no upstream details', async () => {
  const redirected = new Response(shared, { headers: media });
  Object.defineProperty(redirected, 'redirected', { value: true });
  const differentUrl = new Response(shared, { headers: media });
  Object.defineProperty(differentUrl, 'url', { value: 'https://example.invalid/secret.json' });
  for (const response of [
    redirected,
    differentUrl,
    new Response(null),
    new Response(shared, { status: 302, headers: { ...media, Location: url } }),
    new Response(shared, { status: 206, headers: media }),
    new Response('never-echo-this', { status: 403 }),
    new Response(shared, { headers: { ...media, 'Content-Length': 'invalid' } }),
  ]) {
    await assert.rejects(readAttachment(file, { fetch: async () => response }), failure('download-failed'));
  }
  await assert.rejects(
    readAttachment(file, {
      fetch: async () => {
        throw new TypeError(url);
      },
    }),
    failure('download-failed'),
  );
  await assert.rejects(
    readAttachment(file, {
      fetch: async () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.error(new TypeError(url));
            },
          }),
          { headers: media },
        ),
    }),
    failure('download-failed'),
  );
});

test('strict MIME and UTF-8 checks run before parsing any file or returning content', async () => {
  for (const type of ['', 'application/pdf', 'text/html', 'text/plain;charset=ascii']) {
    const headers = type ? { 'Content-Type': type } : undefined;
    await assert.rejects(
      readAttachment(file, { fetch: async () => new Response(encoder.encode(shared), { headers }) }),
      failure('unsupported-type'),
    );
  }
  for (const type of [
    'text/plain;charset=UTF-8',
    'application/octet-stream',
    'application/json; charset="utf-8"',
  ]) {
    assert.deepEqual(
      await readAttachment(
        { ...file, file_name: 'secret.json', mime_type: type },
        {
          fetch: async () => new Response(shared, { headers: { 'Content-Type': type } }),
        },
      ),
      good,
    );
  }
  const invalid = new Uint8Array([123, 34, 0xfe, 34, 58, 49, 125]);
  await assert.rejects(
    readAttachment(file, { fetch: async () => new Response(invalid, { headers: media }) }),
    failure('invalid-json'),
  );
});

test('a corrupt document, extra property, full report or renamed checkpoint cannot reach analysis', async () => {
  const cases: [string, AttachmentErrorCode][] = [
    ['<html>never-echo-this</html>', 'invalid-json'],
    [JSON.stringify(raw), 'invalid-evidence'],
    [JSON.stringify({ ...good, secret: url }), 'invalid-evidence'],
    [JSON.stringify({ schema: 'humantest/private-v1', nonce: 'never-echo-this' }), 'private-data'],
    ['{"schema":"merged",' + shared.slice(1), 'invalid-json'],
  ];
  for (const [body, expected] of cases)
    await assert.rejects(
      readAttachment(file, { fetch: async () => new Response(body, { headers: media }) }),
      failure(expected),
    );
});

test('streamed bytes are capped at 512 KiB even without a reliable length header', async () => {
  const limit = MAX_EVIDENCE_BYTES;
  assert.equal(limit, 524288);
  const atLimit = shared.padEnd(limit, ' ');
  assert.deepEqual(
    await readAttachment(file, {
      fetch: async () => new Response(atLimit, { headers: { ...media, 'Content-Length': String(limit) } }),
    }),
    good,
  );
  for (const advertised of [undefined, '5', String(limit + 1)]) {
    let cancelled = false;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(atLimit));
        controller.enqueue(encoder.encode(' '));
      },
      cancel() {
        cancelled = true;
      },
    });
    const headers = new Headers(media);
    if (advertised) headers.set('Content-Length', advertised);
    await assert.rejects(
      readAttachment(file, { fetch: async () => new Response(body, { headers }) }),
      failure('too-large'),
    );
    assert.equal(cancelled, true);
  }
});

test('request cancellation is respected before the call and while a stream is pending', async () => {
  const abort = new AbortController();
  abort.abort(new Error(url));
  await withoutNetwork(async (fetch) => {
    await assert.rejects(readAttachment(file, { signal: abort.signal, fetch }), failure('cancelled'));
  });
  const ctl = new AbortController();
  let stopped = false;
  const body = new ReadableStream<Uint8Array>(
    {
      pull() {
        ctl.abort(new Error(url));
      },
      cancel() {
        stopped = true;
      },
    },
    { highWaterMark: 0 },
  );
  await assert.rejects(
    readAttachment(file, {
      signal: ctl.signal,
      fetch: async () => new Response(body, { headers: media }),
    }),
    failure('cancelled'),
  );
  assert.equal(stopped, true);
});

test('the deadline covers upstream adapters that never settle', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = readAttachment(file, { fetch: () => new Promise<Response>(() => {}) });
  t.mock.timers.tick(8001);
  await assert.rejects(pending, failure('timeout'));
});

test('receiving a complete JSON prefix does not reset the deadline or bypass end-of-stream', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let stopped = false;
  let notify!: () => void;
  const consuming = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(shared));
    },
    pull() {
      notify();
    },
    cancel() {
      stopped = true;
    },
  });
  const body = new Response(stream, { headers: media });
  const pending = readAttachment(file, { fetch: async () => body });
  await consuming;
  t.mock.timers.tick(8001);
  await assert.rejects(pending, failure('timeout'));
  assert.equal(stopped, true);
});
