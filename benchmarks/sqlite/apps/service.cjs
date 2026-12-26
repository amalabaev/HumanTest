'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const [code, directory, phase] = process.argv.slice(2);
if (!['active', 'cold'].includes(phase) || !process.send) throw new Error('Utiliser index.cjs');
const app = require('./apps.cjs')(code);
const pages = require('./pages.cjs')(app);
const store = require('./storage.cjs')(app, path.join(directory, 'records.test.sqlite'), phase);
const filename = (name) => path.join(directory, name);
const writeSnapshot = (name, data) => fs.writeFileSync(filename(name), JSON.stringify(data, null, 2) + '\n');
let serial = 0;
let view = 0;
let host, url;
function note(kind, details = {}) {
  const event = { seq: ++serial, at: new Date().toISOString(), kind, ...details };
  fs.appendFileSync(filename(phase + '.jsonl'), JSON.stringify(event) + '\n');
}
const assets = new Map();
function asset(name, file, mime = 'text/javascript') {
  assets.set('/assets/' + name, { data: fs.readFileSync(path.resolve(__dirname, file)), mime });
}
function vendor(name, dependency, filename) {
  const root = path.dirname(require.resolve(dependency + '/package.json'));
  asset(name, path.join(root, filename));
}
asset('site.css', 'public/site.css', 'text/css');
asset('observe.js', 'public/observe.js');
if (app.framework !== 'html') {
  asset('common.js', 'public/common.js');
  asset(app.framework + '.js', 'public/' + app.framework + '.js');
}
if (app.framework === 'react') {
  vendor('vendor-react.js', 'react', 'umd/react.production.min.js');
  vendor('vendor-react-dom.js', 'react-dom', 'umd/react-dom.production.min.js');
}
if (app.framework === 'vue') {
  vendor('vendor-vue.js', 'vue', 'dist/vue.runtime.global.prod.js');
}

async function requestFields(req) {
  const bytes = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length <= 16384) bytes.push(chunk);
  }
  if (length > 16384) return null;
  let body;
  const raw = Buffer.concat(bytes).toString('utf8');
  const mediaType = (req.headers['content-type'] || '').split(';')[0].trim();
  if (mediaType === 'application/x-www-form-urlencoded') body = Object.fromEntries(new URLSearchParams(raw));
  else if (mediaType === 'application/json') {
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
  } else return null;
  const values = {};
  for (const { key, options } of app.fields) {
    const value = body?.[key];
    if (typeof value !== 'string' || !value || value.length > 160 || (options && !options.includes(value)))
      return null;
    values[key] = value;
  }
  return values;
}

async function handle(req, res) {
  const reply = (status, data = '', mime = 'text/plain', headers = {}) => {
    res.writeHead(status, {
      'Content-Type': mime + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      ...headers,
    });
    res.end(data);
  };
  const json = (status, body, headers) => reply(status, JSON.stringify(body), 'application/json', headers);
  if (req.headers.host !== host || !req.url.startsWith('/') || req.url.startsWith('//')) return reply(403);
  if (req.headers.origin && req.headers.origin !== url.slice(0, -1)) return reply(403);
  if (['same-site', 'cross-site'].includes(req.headers['sec-fetch-site'])) return reply(403);
  const target = new URL(req.url, url);
  const route = target.pathname;
  const method = req.method;
  const meta = { method, path: route };
  const html = '/' + app.slug;

  if (method === 'GET' && assets.has(route)) {
    const { data, mime } = assets.get(route);
    return reply(200, data, mime);
  }
  if (method === 'GET' && route === '/favicon.ico') return reply(204);
  if (method === 'GET' && route === '/ui-observation') {
    try {
      const bytes = Buffer.from(String(req.headers['x-observation'] || ''), 'base64');
      const sample = JSON.parse(bytes.toString('utf8'));
      if (sample.view && sample.gesture && sample.fields) note('gesture', { ...meta, status: 204, sample });
    } catch {
      note('missing-gesture', { ...meta, status: 204 });
    }
    return reply(204);
  }
  if (method === 'GET' && route === '/') {
    const rows = app.framework === 'html' ? store.all() : [];
    const body = pages.home(++view, rows);
    note('home', { ...meta, view, status: 200, rows });
    return reply(200, body, 'text/html');
  }
  if (method === 'POST' && route === app.endpoint && phase === 'active') {
    const fields = await requestFields(req);
    const before = store.live();
    if (!fields) {
      note('write', { ...meta, status: 422, fields, before, after: before, disk: store.durable() });
      return json(422, { error: app.lang === 'fr' ? 'Champs incomplets' : 'Incomplete fields' });
    }
    const record = store.save(fields);
    const status =
      app.framework === 'html'
        ? 303
        : app.storage === 'previewError'
          ? 500
          : app.storage === 'sameId'
            ? 200
            : 201;
    const response = status === 500 ? { error: 'Aperçu indisponible' } : record;
    note('write', { ...meta, status, fields, before, after: store.live(), disk: store.durable(), response });
    if (status === 303)
      return reply(status, '', 'text/plain', { Location: html + '/' + record.id + '?saved=1' });
    return json(status, response, status === 500 ? {} : { Location: app.endpoint + '/' + record.id });
  }
  if (method === 'GET' && [app.endpoint, html].includes(route)) {
    const rows = store.all();
    const isHtml = route === html;
    note('collection', { ...meta, status: 200, rows, format: isHtml ? 'html' : 'json' });
    return isHtml ? reply(200, pages.directory(++view, rows), 'text/html') : json(200, rows);
  }
  const match = route.match(/^\/(api\/)?([a-z]+)\/(\d+)$/);
  if (method === 'GET' && match && match[2] === app.slug && (!match[1] || app.framework !== 'html')) {
    const row = store.one(Number(match[3]));
    const isHtml = !match[1];
    note('detail', {
      ...meta,
      status: row ? 200 : 404,
      rows: row ? [row] : [],
      format: isHtml ? 'html' : 'json',
    });
    if (!row) return reply(404);
    return isHtml
      ? reply(200, pages.detail(++view, row, target.searchParams.get('saved') === '1'), 'text/html')
      : json(200, row);
  }
  const status = method === 'GET' ? 404 : 405;
  note('unmatched', { ...meta, status });
  return reply(status);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    note('fault', { message: String(error.message) });
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

function fetchLocally(route) {
  return new Promise((resolve, reject) => {
    const request = http.get(new URL(route, url), { agent: false }, (response) => {
      let data = '';
      response.setEncoding('utf8');
      response.on('data', (piece) => {
        data += piece;
      });
      response.on('end', () =>
        resolve({
          path: route,
          status: response.statusCode,
          contentType: response.headers['content-type'],
          body: data,
        }),
      );
    });
    request.setTimeout(5000, () => request.destroy(new Error('Cold read timed out')));
    request.once('error', reject);
  });
}

let stopping;
function stop() {
  return (stopping ||= (async () => {
    const close = new Promise((resolve) => server.close(resolve));
    const drain = setTimeout(() => server.closeAllConnections(), 3000);
    await close;
    clearTimeout(drain);
    const snapshot = { pid: process.pid, rows: store.live(), disk: store.durable() };
    note('stop', snapshot);
    writeSnapshot(phase + '.json', snapshot);
    store.close();
    if (process.connected) process.disconnect();
  })());
}

async function main() {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  host = '127.0.0.1:' + server.address().port;
  url = 'http://' + host + '/';
  note('start', { code, pid: process.pid, url, rows: store.live(), disk: store.durable() });
  process.once('disconnect', () => {
    void stop();
  });
  if (phase === 'active') {
    if (!process.connected) return stop();
    process.on('message', (action) => {
      if (action === 'stop') void stop();
    });
    process.send({ url });
    return;
  }
  const read = await fetchLocally(app.endpoint);
  if (read.status !== 200) throw new Error('Unexpected cold read status');
  writeSnapshot('reread.json', { url, pid: process.pid, read });
  await stop();
}

main().catch((error) => {
  console.error('Local service error:', error.message);
  process.exitCode = 1;
  void stop();
});
