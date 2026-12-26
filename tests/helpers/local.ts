import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';

export type Handler = (
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  body: string,
) => Promise<void> | void;
export async function local(handler: Handler) {
  const requests: { method: string; path: string }[] = [];
  const errors: unknown[] = [];
  let origin = '';
  const server = createServer(async (req, res) => {
    try {
      const parts: Buffer[] = [];
      for await (const chunk of req) parts.push(chunk);
      const url = new URL(req.url!, origin);
      requests.push({ method: req.method || '', path: url.pathname });
      await handler(req, res, url, Buffer.concat(parts).toString());
      if (!res.writableEnded) {
        res.statusCode = 404;
        res.end();
      }
    } catch (e) {
      errors.push(e);
      res.statusCode = 500;
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Loopback unavailable');
  origin = 'http://127.0.0.1:' + address.port;
  return {
    origin,
    requests,
    errors,
    close: async () => {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      if (errors.length) throw new AggregateError(errors, 'Test server failed');
    },
  };
}
export function json(res: ServerResponse, data: unknown, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}
export function html(res: ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><meta charset="utf-8"><title>Example</title>' + body);
}
export function basicForm(script: string, action = '/items') {
  return (
    '<form method="post" action="' +
    action +
    '">' +
    '<label>Title <input required name="title"></label>' +
    '<label>City <input required name="city"></label>' +
    '<button type="submit">Create item</button></form><section id="out"></section>' +
    '<script>' +
    script +
    '</script>'
  );
}
export const submitJS = (body: string) =>
  'document.querySelector("form").addEventListener("submit",async e=>{e.preventDefault();const row=Object.fromEntries(new FormData(e.target));' +
  body +
  '});';
