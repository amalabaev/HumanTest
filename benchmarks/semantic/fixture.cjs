'use strict';

const { once } = require('node:events');
const { createServer } = require('node:http');
const { setTimeout: wait } = require('node:timers/promises');

const base =
  '<form method="post" action="/items">' +
  '<label>Title <input required name="title"></label>' +
  '<label>City <input required name="city"></label>' +
  '<button type="submit">Create item</button></form>';
const sendItem =
  'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)});';
const initialRead = 'fetch("/items");';

function page(script, form = base) {
  return (
    '<!doctype html><meta charset="utf-8"><title>Workshop</title>' + form + '<script>' + script + '</script>'
  );
}

function submit(body = sendItem, before = initialRead) {
  return (
    before +
    ';document.querySelector("form").addEventListener("submit",async e=>{' +
    'e.preventDefault();const row=Object.fromEntries(new FormData(e.target));' +
    body +
    '});'
  );
}

function save({ body, rows, send }) {
  rows.push({ ...body, id: 1 });
  send({ id: 1 }, {}, 201);
}

function saveTwice({ body, rows, send }) {
  rows.push({ ...body, id: 1 }, { ...body, id: 2 });
  send({ id: 1 }, {}, 201);
}

function list({ rows, send }) {
  send(rows);
}

// Chaque cas possède son propre port, ses lignes et ses tâches différées.
// Aucun chemin entrant ne désigne un fichier, un autre serveur ou une commande.
async function open(app) {
  const server = createServer();
  const html = app.html ?? page(submit());
  const rows = [];
  const pending = new Set();
  const stats = { writes: 0, reads: 0, expectedWrites: app.expectedWrites ?? 1 };
  let broken = false;
  function track(task) {
    const operation = task
      .catch(() => {
        broken = true;
      })
      .finally(() => pending.delete(operation));
    pending.add(operation);
  }
  function after(ms, fn) {
    track(wait(ms).then(fn));
  }
  async function handle(req, res) {
    const url = new URL(req.url, origin);
    function send(data, headers = {}, status = 200) {
      if (res.destroyed || res.writableEnded) return;
      const type = typeof data === 'string' ? 'text/html' : 'application/json';
      res.writeHead(status, { 'content-type': type + '; charset=utf-8', ...headers });
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    }
    if (req.method === 'GET' && url.pathname === '/') return send(html);
    if (app.query ? url.pathname !== '/graphql' : !['/items', '/items/all', '/drafts'].includes(url.pathname))
      return send({}, {}, 404);

    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = req.headers['content-type']?.includes('json')
      ? JSON.parse(raw)
      : Object.fromEntries(new URLSearchParams(raw));
    const ctx = { body, rows, send, res, url, after, stats };
    if (req.method === 'POST' && (!app.query || body.query !== app.query)) {
      stats.writes++;
      return (app.write ?? save)(ctx);
    }
    if (app.query ? req.method !== 'POST' : req.method !== 'GET') return send({}, {}, 405);
    if (stats.writes > 0) stats.reads++;
    return (app.read ?? list)(ctx);
  }

  server.on('request', (req, res) => {
    track(
      handle(req, res).catch(() => {
        broken = true;
        if (!res.headersSent) res.writeHead(500);
        res.end();
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    origin,
    stats,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      while (pending.size) await Promise.all([...pending]);
      if (broken) throw Error('scénario');
    },
  };
}

module.exports = { base, page, submit, sendItem, initialRead, saveTwice, open };
