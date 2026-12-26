'use strict';
// Only the local demonstration harness starts this disposable process.
const { DatabaseSync } = require('node:sqlite');
const { createServer } = require('node:http');
const path = require('node:path');
const [directory, storage, phase] = process.argv.slice(2);
if (
  !process.send ||
  !directory ||
  !['disk', 'temporary'].includes(storage) ||
  !['create', 'read'].includes(phase)
)
  throw Error('Use the restart demonstration harness.');
const db = new DatabaseSync(path.join(directory, 'shelf.db'), {
  readOnly: phase === 'read',
  allowExtension: false,
});
const schema = 'volumes (id INTEGER PRIMARY KEY, title TEXT NOT NULL, city TEXT NOT NULL)';
if (phase === 'create') {
  db.exec('CREATE TABLE ' + schema);
  db.prepare('INSERT INTO main.volumes (title,city) VALUES (?,?)').run('Les jardins du canal', 'Toulouse');
  if (storage === 'temporary') {
    // Reads see the new books until this connection closes.
    db.exec('CREATE TEMP TABLE ' + schema);
    db.exec('INSERT INTO temp.volumes SELECT * FROM main.volumes');
  }
}
const content =
  '<!doctype html><html lang="fr"><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Rayonnage</title>' +
  '<style>body{font:17px system-ui;color:#183d36;background:#f4f7f4;max-width:38em;margin:auto;padding:2em}' +
  'form{display:grid;gap:1rem;padding:1.5em;background:white;border:1px solid #cedcd3;border-radius:15px}' +
  'input,button{font:inherit;padding:.65em;border-radius:6px;border:1px solid #abbbb3}' +
  'button{background:#16443b;color:white}li{padding:.5em}</style><h1>Rayonnage</h1>' +
  '<form action="/volumes" method="post"><label for="title">Titre</label><input required name="title" id="title">' +
  '<label for="city">Ville</label><input name="city" id="city" required><button>Ajouter un livre</button></form>' +
  '<h2>Catalogue</h2><ul></ul><script>' +
  'async function refresh(){const r=await fetch("/volumes"); const {volumes}=await r.json();' +
  'document.querySelector("ul").replaceChildren(...volumes.map(row=>{const li=document.createElement("li");' +
  'li.textContent=row.title+" · "+row.city;return li}))}' +
  'document.querySelector("form").onsubmit=async e=>{e.preventDefault();const form=e.target;' +
  'const res=await fetch("/volumes",{method:"POST",headers:{"content-type":"application/json"},' +
  'body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(res.ok){form.reset();await refresh()}};refresh();' +
  '</script></html>';
let origin = '',
  writes = 0,
  postAttempts = 0;
const server = createServer(async (req, res) => {
  const send = (code, body, html = false) => {
    res.writeHead(code, {
      'cache-control': 'no-store',
      'content-type': html ? 'text/html; charset=utf-8' : 'application/json',
    });
    res.end(html ? body : JSON.stringify(body));
  };
  if (req.headers.host !== origin.slice(7)) return send(400, {});
  try {
    if (req.url === '/' && req.method === 'GET') return send(200, content, true);
    if (req.method === 'POST') postAttempts++;
    if (req.url !== '/volumes') return send(404, {});
    if (req.method === 'GET')
      return send(200, { volumes: db.prepare('SELECT * FROM volumes ORDER BY id').all() });
    if (phase === 'read' || req.method !== 'POST' || req.headers.origin !== origin) return send(405, {});
    let body = '';
    for await (const chunk of req) {
      body += chunk.toString();
      if (body.length > 4096) return send(413, {});
    }
    const { title, city } = JSON.parse(body);
    if (typeof title !== 'string' || !title.trim() || typeof city !== 'string' || !city.trim())
      return send(422, {});
    const insert = db.prepare('INSERT INTO volumes (title,city) VALUES (?,?)').run(title, city);
    writes++;
    return send(201, { id: Number(insert.lastInsertRowid) });
  } catch {
    return send(400, {});
  }
});
let stopped = false;
function stop() {
  if (stopped) return;
  stopped = true;
  server.close(() => {
    const visible = db.prepare('SELECT count(*) AS n FROM volumes').get().n;
    const disk = db.prepare('SELECT count(*) AS n FROM main.volumes').get().n;
    db.close();
    if (process.connected) process.send({ visible, disk, writes, postAttempts }, () => process.disconnect());
  });
  server.closeAllConnections();
}
process.on('message', (m) => {
  if (m === 'stop') stop();
});
process.on('disconnect', stop);
server.listen(0, '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  process.send({ url: origin + '/' });
});
