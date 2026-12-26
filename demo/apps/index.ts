import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { classicPage, contactPage, notebookPage, noListPage } from './pages';
import { hiddenStore } from './hidden-store';

export const demoIds = [
  'contacts',
  'doublon',
  'dedoublonne',
  'altere',
  'retard',
  'brouillons',
  'fantome',
  'classique',
  'incomplet',
  'ecrasement',
  'erreur',
  'sqlite',
] as const;
export type DemoId = (typeof demoIds)[number];

export interface Contact {
  id: number;
  nom: string;
  email: string;
  ville: string;
}

type Input = Omit<Contact, 'id'>;

function newDirectory(): Contact[] {
  return [
    { id: 2, nom: 'Lina Morel', email: 'lina@example.test', ville: 'Annecy' },
    { id: 1, nom: 'Noé Martin', email: 'noe@example.test', ville: 'Nantes' },
  ];
}

// Only ordinary browser form fields are accepted. No persistent files or external services.
async function fields(req: IncomingMessage, json: boolean): Promise<Input | undefined> {
  const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (type !== (json ? 'application/json' : 'application/x-www-form-urlencoded')) return;
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > 8192) return;
    parts.push(part);
  }
  const body = Buffer.concat(parts).toString('utf8');
  let value: unknown;
  try {
    value = json ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
  } catch {
    return;
  }
  if (!value || typeof value !== 'object') return;
  const { nom, email, ville } = value as Record<string, unknown>;
  if (
    typeof nom !== 'string' ||
    !nom.trim() ||
    nom.length > 100 ||
    typeof email !== 'string' ||
    !/^[^\s@]+@[^\s@]+$/.test(email) ||
    email.length > 254 ||
    typeof ville !== 'string' ||
    !ville.trim() ||
    ville.length > 100
  )
    return;
  return { nom: nom.trim(), email, ville: ville.trim() };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function html(res: ServerResponse, body: string) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
}

/** A private, isolated instance per invocation. Each variant exposes only the app's own data paths. */
export async function startDemo(
  id: DemoId,
): Promise<{ url: string; testProject?: string; close: () => Promise<void> }> {
  if (!demoIds.includes(id)) throw new TypeError('Application de démonstration inconnue');
  const contacts = newDirectory();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let nextId = 3;
  let origin = '';
  let closing: Promise<void> | undefined;
  let hidden: Awaited<ReturnType<typeof hiddenStore>> | undefined;

  async function route(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader(
      'content-security-policy',
      [
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        'img-src data:',
        "connect-src 'self'",
        "form-action 'self'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
    );
    if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin)) {
      return json(res, 403, { message: 'Origine non autorisée.' });
    }

    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'GET') {
      if (path === '/favicon.ico') return res.writeHead(204).end();
      if (path === '/') {
        if (id === 'brouillons') return html(res, notebookPage());
        if (id === 'classique') return html(res, classicPage(contacts, true));
        if (id === 'sqlite') return html(res, noListPage());
        return html(res, contactPage(id === 'doublon' || id === 'dedoublonne'));
      }
      if (id === 'classique' && path === '/contacts') return html(res, classicPage(contacts, false));
      if (path === '/api/contacts' && id !== 'classique' && id !== 'brouillons') {
        if (id === 'sqlite') return json(res, 405, { message: 'Lecture indisponible.' });
        if (id === 'incomplet') return json(res, 503, { message: 'Répertoire indisponible.' });
        return json(res, 200, contacts);
      }
    }

    const classic = id === 'classique';
    if (req.method !== 'POST' || id === 'brouillons' || path !== (classic ? '/contacts' : '/api/contacts')) {
      return json(res, 404, { message: 'Page introuvable.' });
    }
    const input = await fields(req, !classic);
    if (!input) return json(res, 400, { message: 'Coordonnées invalides.' });
    if (closing) return res.writeHead(503).end();

    if (id === 'sqlite') {
      if (!hidden) return res.writeHead(503).end();
      hidden.append(input, new URL(req.url!, origin).searchParams.get('quick') === '1');
      res.writeHead(204).end();
      return;
    }

    if (id === 'dedoublonne') {
      const prior = contacts.find((c) => c.email.toLowerCase() === input.email.toLowerCase());
      if (prior) return json(res, 200, prior);
    }
    const contact = { id: nextId++, ...input };
    if (id === 'retard') {
      const timer = setTimeout(() => {
        contacts.unshift(contact);
        timers.delete(timer);
      }, 250);
      timers.add(timer);
      return json(res, 202, contact);
    }
    if (id === 'ecrasement') {
      // Simulate writing a one-item list instead of appending. An immediate
      // check sees exactly the submitted record, even after the second save.
      contacts.splice(0, contacts.length, contact);
    } else if (id === 'altere') {
      contacts.unshift({ ...contact, ville: input.ville === 'Tours' ? 'Reims' : 'Tours' });
    } else if (id !== 'fantome') {
      contacts.unshift(contact);
    }

    if (classic) return res.writeHead(303, { location: '/contacts' }).end();
    // Storage has succeeded. Simulate a failure while formatting the reply.
    if (id === 'erreur') return json(res, 500, { message: 'Réponse impossible.' });
    if (id === 'incomplet') return json(res, 201, { accepted: true });
    return json(res, 201, contact);
  }

  const server = createServer((req, res) => {
    route(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { message: 'Opération interrompue.' });
      else res.destroy();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (typeof address !== 'object' || !address) {
    server.close();
    throw new Error('Écoute locale indisponible.');
  }
  origin = 'http://127.0.0.1:' + address.port;
  if (id === 'sqlite') {
    try {
      hidden = await hiddenStore();
    } catch (error) {
      server.close();
      throw error;
    }
  }
  return {
    url: origin + '/',
    ...(hidden ? { testProject: hidden.path } : {}),
    close() {
      if (!closing)
        closing = new Promise<void>((resolve, reject) => {
          for (const timer of timers) clearTimeout(timer);
          timers.clear();
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeAllConnections();
        }).finally(async () => {
          await hidden?.close();
        });
      return closing;
    },
  };
}
