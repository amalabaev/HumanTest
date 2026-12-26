import type { BrowserContext, Locator, Page, Request, Route } from 'playwright';
import { Scope, sensitiveUrl, writeAllowed, HumanTestError } from '../core/rules';
import type { ExpectedField } from '../form/types';
import { graphOperation } from './graphql';

const READ = new Set(['GET', 'HEAD', 'OPTIONS']);
const WRITE_LIMIT = 8;
const MAX_WRITE = 160_000;
const PROHIBITED =
  /(?:delete|remove|reset|wipe|drop|logout|signIn|login|refund|charge|transfer|payment|notify|sendMail|invite|register|password|revoke|updateUser|changePassword)/i;

function bodyText(request: Request) {
  const buf = request.postDataBuffer();
  if (!buf || buf.length > MAX_WRITE) return '';
  const raw = buf.toString('utf8');
  if (raw.includes('%')) {
    try {
      return decodeURIComponent(raw.replace(/\+/g, ' '));
    } catch {
      /* Preserve raw data for formats with literal percent. */
    }
  }
  return raw;
}
function operation(request: Request, url: URL) {
  if (request.method() !== 'POST') return undefined;
  if (!/graphql|gql/i.test(url.pathname) && !(request.headers()['content-type'] || '').includes('json'))
    return undefined;
  return graphOperation(request.postDataBuffer());
}
export function carriesInput(body: string, token: string, fields: ExpectedField[]) {
  const text = body.toLowerCase();
  if (text.includes(token.toLowerCase())) return true;
  return fields.some((f) => f.distinctive && f.value.length >= 6 && text.includes(f.value.toLowerCase()));
}

export class Guard {
  readonly scope: Scope;
  private fields: ExpectedField[] = [];
  private token = '';
  private writes = new WeakSet<Request>();
  private page?: Page;
  private counter = 0;
  blocked = 0;
  forbidden = false;
  overflow = false;
  private limit = 0;
  onWrite?: (request: Request) => void;
  private closed = false;
  constructor(target: string, apiOrigin?: string) {
    this.scope = new Scope(target, apiOrigin);
  }

  async install(context: BrowserContext, page: Page) {
    if (this.page) throw new HumanTestError('guard-in-use');
    this.page = page;
    await context.routeWebSocket('**/*', (ws) => {
      void ws.close().catch(() => {});
    });
    await context.route('**/*', async (route) => {
      try {
        if (this.closed) return await route.abort('blockedbyclient');
        if (!this.allowed(route)) {
          this.blocked++;
          return await route.abort('blockedbyclient');
        }
        await route.continue();
      } catch {
        await route.abort().catch(() => {});
      }
    });
    // Playwright routes the first URL of a redirect chain. The Chromium
    // allowlist also protects redirected page and subresource requests.
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', {
      urlPatterns: [...this.scope.allowed].map((origin) => ({ urlPattern: origin + '/*', block: false })),
      urls: ['http://*', 'https://*', 'ws://*', 'wss://*', 'file://*', 'ftp://*'],
    });
    // A browser can otherwise repeat a POST across a 307/308 before the
    // runner sees the destination. Keep native same-origin POST/Redirect/GET.
    cdp.on('Fetch.requestPaused', (event) => {
      const { requestId, responseStatusCode: code, request, responseHeaders } = event;
      const location = responseHeaders?.find((h) => h.name.toLowerCase() === 'location')?.value;
      if (code && code >= 300 && code < 400 && location) {
        const dest = this.scope.resolve(location, request.url);
        if (
          !dest ||
          sensitiveUrl(dest) ||
          (!READ.has(request.method) && ![301, 302, 303].includes(code)) ||
          (event.resourceType === 'Document' && dest.origin !== this.scope.page)
        ) {
          this.blocked++;
          if (this.token) this.forbidden = true;
          void cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
          return;
        }
      }
      void cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
    page.on('requestfailed', (req) => {
      if (req.failure()?.errorText === 'inspector') this.blocked++;
      if (!this.token || this.writes.has(req)) return;
      if (!READ.has(req.method()) && this.containsInputs(bodyText(req))) this.forbidden = true;
    });
    page.on('dialog', (d) => {
      void d.dismiss().catch(() => {});
    });
    page.on('popup', (p) => {
      void p.close().catch(() => {});
    });
  }
  arm(token: string, fields: ExpectedField[]) {
    if (!token || fields.length === 0 || this.token) throw new HumanTestError('no-intent');
    this.token = token;
    this.fields = fields;
  }
  isWrite(request: Request) {
    return this.writes.has(request);
  }
  private containsInputs(raw: string) {
    return !!this.token && carriesInput(raw, this.token, this.fields);
  }
  /** Never reissue a form GET or echo URL that already contains the probe. */
  carriesAddress(url: URL) {
    if (!this.token) return false;
    let address = url.pathname + url.search + url.hash;
    try {
      address = decodeURIComponent(address.replace(/\+/g, ' '));
    } catch {
      return true;
    }
    return this.containsInputs(address);
  }
  private allowed(route: Route) {
    const request = route.request(),
      url = this.scope.resolve(request.url());
    if (!url || ++this.counter > 450) {
      if (!READ.has(request.method()) && this.containsInputs(bodyText(request))) this.forbidden = true;
      return false;
    }
    if (request.isNavigationRequest()) {
      if (request.frame() !== this.page?.mainFrame() || url.origin !== this.scope.page) return false;
    }
    if (READ.has(request.method())) {
      if (
        sensitiveUrl(url) &&
        (request.isNavigationRequest() || ['xhr', 'fetch'].includes(request.resourceType()))
      )
        return false;
      return true;
    }
    const op = operation(request, url);
    if (op?.type === 'query' && writeAllowed(url)) return true;
    if (!this.token || request.method() !== 'POST' || !writeAllowed(url)) {
      if (this.token) this.forbidden = true;
      return false;
    }
    if (op?.type === 'mutation' && op.roots.some((name) => PROHIBITED.test(name))) {
      this.forbidden = true;
      return false;
    }
    if (/graphql|gql/i.test(url.pathname) && op?.type !== 'mutation') {
      this.forbidden = true;
      return false;
    }
    const body = bodyText(request);
    if (
      !body ||
      !carriesInput(body, this.token, this.fields) ||
      /(?:^|[\s"'&])(?:_method|action|operation|cmd)["']?\s*[:=]\s*["']?(?:delete|put|patch|destroy|drop|remove|reset|refund|send|transfer)\b/i.test(
        body,
      )
    ) {
      this.forbidden = true;
      return false;
    }
    if (++this.limit > WRITE_LIMIT) {
      this.overflow = true;
      return false;
    }
    this.writes.add(request);
    this.onWrite?.(request);
    return true;
  }
  stop() {
    this.closed = true;
    this.fields = [];
    this.token = '';
  }
  /** Require any native form target to be in scope, including explicit formaction overrides. */
  async validButton(button: Locator): Promise<boolean> {
    const action = await button.evaluate((btn) => {
      const el = btn as HTMLButtonElement;
      const f = el.form || el.closest('form');
      const target = el.getAttribute('formtarget') || f?.getAttribute('target');
      return {
        target,
        action: el.getAttribute('formaction') || f?.getAttribute('action') || location.href,
        base: document.baseURI,
      };
    });
    if (action.target && action.target.toLowerCase() !== '_self') return false;
    const url = this.scope.resolve(action.action, action.base);
    return !!url && url.origin === this.scope.page && writeAllowed(url);
  }
}
