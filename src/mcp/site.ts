import { VERSION } from '../core/types';
import { evidenceJsonSchema } from '../review/codec';
import { remoteRequest } from './remote';
import { information, pageCss } from './pages';
import { streamDemo } from './video';

export interface Assets {
  video: string;
  captions: { fr: string; en: string };
  html: string;
  css: string;
  client: string;
  icon: string;
  notices: string;
  examples: Record<string, string>;
}
const json = 'application/json';
const page = 'text/html';
const styles = 'text/css';
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";

/** Only pre-bundled assets may be served. Paths never reach a filesystem or URL fetch. */
export function application(assets: Assets, challenge?: string) {
  const files = new Map<string, [string, string]>([
    ['/', [page, assets.html]],
    ['/browser.js', ['text/javascript', assets.client]],
    ['/icon.svg', ['image/svg+xml', assets.icon]],
    ['/style.css', [styles, assets.css]],
    ['/demo.fr.vtt', ['text/vtt', assets.captions.fr]],
    ['/demo.en.vtt', ['text/vtt', assets.captions.en]],
    ['/info.css', [styles, pageCss]],
    ['/notices.txt', ['text/plain', assets.notices]],
    ['/evidence.schema.json', [json, JSON.stringify(evidenceJsonSchema())]],
    ['/health', [json, JSON.stringify({ name: 'humantest', version: VERSION, ok: true })]],
  ]);
  if (challenge && /^[a-zA-Z0-9._=-]{8,512}$/.test(challenge))
    files.set('/.well-known/openai-apps-challenge', ['text/plain', challenge]);
  const samples = new Map<string, string>();
  for (const [name, content] of Object.entries(assets.examples)) {
    if (!/^[a-z0-9-]+\.json$/.test(name)) throw Error('Invalid sample name');
    const path = '/examples/' + name;
    files.set(path, [json, content]);
    samples.set(path, content);
  }
  let active = 0;
  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/api/mcp' || path === '/mcp') {
      if (url.search) return new Response(null, { status: 400 });
      if (active >= 16)
        return new Response(null, {
          status: 429,
          headers: { 'Retry-After': '2', 'Cache-Control': 'no-store' },
        });
      active++;
      try {
        // Match the server's own published examples exactly. Never issue a fetch
        // for public demo URLs. All other references take the attachment path.
        return await remoteRequest(request, {
          samples: new Map([...samples].map(([p, v]) => [url.origin + p, v])),
        });
      } finally {
        active--;
      }
    }
    if (!['GET', 'HEAD'].includes(request.method))
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    if (path === '/demo.mp4') return streamDemo(request, assets.video);
    let file = files.get(path);
    if (path === '/guide' || path === '/privacy' || path === '/terms' || path === '/demo') {
      const language = url.searchParams.get('lang');
      const french =
        language === 'fr' || (language !== 'en' && /^fr\b/i.test(request.headers.get('accept-language') ?? ''));
      file = [page, information(path, french ? 'fr' : 'en')];
    }
    const [type, body] = file ?? ['text/plain', 'Not found'];
    const headers = new Headers({
      'Content-Type': type + '; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=()',
      'Content-Security-Policy': csp,
      'Cache-Control': 'no-store',
      Vary: 'Accept-Language',
    });
    if (samples.has(path))
      headers.set('Content-Disposition', 'attachment; filename="' + path.slice('/examples/'.length) + '"');
    return new Response(request.method === 'HEAD' ? null : body, { headers, status: file ? 200 : 404 });
  };
}
