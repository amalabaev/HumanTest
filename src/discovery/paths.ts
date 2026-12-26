// Static literals are not permission to perform I/O. These filters only select
// source hints. Any eventual request still needs a runtime origin and scope check.

const privateWords = new Set([
  'auth',
  'oauth',
  'login',
  'logout',
  'sign',
  'signin',
  'signout',
  'signup',
  'register',
  'registration',
  'connexion',
  'deconnexion',
  'inscription',
  'session',
  'sessions',
  'me',
  'self',
  'current',
  'whoami',
  'secret',
  'secrets',
  'password',
  'passwords',
  'passcode',
  'credential',
  'credentials',
  'tokens',
  'token',
  'jwt',
  'keys',
  'key',
  'apikey',
  'cookie',
  'cookies',
  'callback',
  'redirect',
  'admin',
  'internal',
  'settings',
  'permissions',
  'config',
  'configuration',
  'debug',
  'health',
  'status',
  'metrics',
  'env',
  'analytics',
  'tracking',
  'track',
  'audit',
  'audits',
  'logs',
  'log',
  'telemetry',
  'event',
  'events',
  'webhook',
  'beacon',
  'beacons',
  'sentry',
  'ping',
  'pings',
  'pulse',
  'captcha',
  'socket',
  'sockets',
  'diagnostics',
  'webhooks',
  'monitoring',
  'report',
  'reports',
  'pixel',
  'stats',
  'notifications',
  'preferences',
  'heartbeat',
  'payment',
  'payments',
  'checkout',
  'billing',
  'invoice',
  'invoices',
  'card',
  'cards',
  'credit',
  'bank',
  'pay',
  'paiement',
  'subscribe',
  'subscription',
  'newsletter',
  'invite',
  'recover',
  'unlock',
  'reset',
  'refund',
  'refunds',
  'transfer',
  'transfers',
  'charge',
  'charges',
  'purchase',
  'purchases',
  'share',
  'ban',
  'invalidate',
  'notify',
  'payer',
  'envoyer',
  'inviter',
  'effacer',
  'activer',
  'désactiver',
  'delete',
  'destroy',
  'del',
  'remove',
  'erase',
  'purge',
  'clear',
  'wipe',
  'drop',
  'truncate',
  'supprimer',
  'run',
  'exec',
  'execute',
  'start',
  'stop',
  'flush',
  'refresh',
  'sync',
  'upload',
  'download',
  'import',
  'export',
  'send',
  'email',
  'message',
  'messages',
  'cancel',
  'cancelled',
  'close',
  'closeall',
  'save',
  'submit',
  'publish',
  'clone',
  'activate',
  'deactivate',
  'disable',
  'enable',
  'assign',
  'confirm',
  'approve',
  'archive',
  'restore',
  'restoreall',
  'backup',
  'backups',
  'verify',
  'validate',
  'mark',
  'revoke',
  'rebuild',
  'reindex',
  'trigger',
  'generate',
  'recalculate',
  'retry',
  'connect',
  'disconnect',
  'restart',
  'reboot',
  'replay',
  'resend',
  'connecter',
  'oauth2',
  'csrf',
  'otp',
  'signature',
  'signatures',
]);
const formWords = new Set([
  'new',
  'create',
  'add',
  'form',
  'formulaire',
  'creation',
  'création',
  'saisie',
  'edit',
  'update',
  'nouveau',
  'nouvelle',
  'ajout',
  'ajouter',
  'creer',
  'créer',
  'crea',
  'modifica',
  'modifier',
  'nuevo',
  'nueva',
  'alta',
  'crear',
  'neue',
  'neu',
  'erstellen',
  'cadastro',
  'novo',
]);
const readExclusions = new Set([
  'detail',
  'details',
  'item',
  'record',
  'one',
  'single',
  'profile',
  'profiles',
  'latest',
  'last',
  'active',
  'archived',
  'saved',
  'insert',
  'write',
  'modify',
  'patch',
  'set',
  'post',
  'put',
  'batch',
  'bulk',
  'actions',
  'action',
  'command',
  'commands',
  'overview',
  'summary',
  'summaries',
  'help',
  'search',
  'filter',
  'select',
  'history',
  'assets',
  'scripts',
  'push',
  'toggle',
  'reorder',
  'revoke',
  'roles',
  'policies',
  'emails',
  'subscriptions',
  'invites',
  'css',
  'js',
  'fonts',
  'images',
  'docs',
  'access',
  'success',
  'address',
  'process',
  'steps',
  'errors',
  'news',
]);
const commonCollections = new Set([
  'data',
  'people',
  'children',
  'staff',
  'team',
  'catalog',
  'catalogue',
  'inventory',
  'directory',
  'contacts',
  'collection',
  'list',
  'all',
  'index',
  'todos',
  'todo',
  'feed',
  'inbox',
  'cattle',
  'equipment',
  'personnel',
  'annuaire',
  'produits',
  'adressen',
  'kunden',
  'mitarbeiter',
  'dokumente',
  'artikel',
]);
const collectionPrefixes =
  /^(?:api|api-v\d{1,2}|rest|v\d{1,2}|public|app|data|db|backend|resources|collections|lists|list)$/i;

function words(segment: string): string[] {
  return segment
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .split(/[-_]/);
}

function allowedSegment(segment: string): boolean {
  if (!/^[\p{L}][\p{L}\d_-]{0,47}$/u.test(segment)) return false;
  if (/\d/.test(segment) && !/^(?:v|api-v)\d{1,2}$/i.test(segment)) return false;
  const parts = words(segment);
  if (parts.some((word) => privateWords.has(word) || word.length > 26)) return false;
  return !/(?:password|credential|secret|token|apikey|signout|logout|delete|destroy|reset|unsubscribe|delet[e]?all)/i.test(
    segment,
  );
}

function segments(value: string): string[] | undefined {
  if (value.length > 180 || !value.startsWith('/') || value.includes('//')) return;
  if (value === '/') return [];
  const parts = value.replace(/\/$/, '').slice(1).split('/');
  if (parts.length > 7 || !parts.every(allowedSegment)) return;
  return parts;
}

/** Exact loopback literals. Match the original spelling before URL normalization. */
export function localLiteral(value: string): { origin: string; page: string } | undefined {
  const parsed = /^(https?):\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([1-9]\d{0,4}))?(\/[^?#\r\n]*)?$/i.exec(
    value,
  );
  if (!parsed || (parsed[3] && Number(parsed[3]) > 65535)) return;
  const page = parsed[4] || '/';
  if (!candidatePage(page)) return;
  return { origin: new URL(value).origin, page };
}

export function localOrigin(host: string, port: number, https = false): string | undefined {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return;
  const h = host === '::1' ? '[::1]' : host;
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(h)) return;
  return new URL((https ? 'https' : 'http') + '://' + h + ':' + port).origin;
}

export function candidatePage(value: string): boolean {
  if (value.includes('/.')) return false;
  const parts = segments(value.replace(/\.html?$/i, ''));
  return !!parts && !parts.some((s) => /^(?:api|rest|graphql|assets|static|dist|v\d{1,2})$/i.test(s));
}

export function formPath(value: string): boolean {
  const parts = segments(value.replace(/\.html?$/i, ''));
  return !!parts && candidatePage(value) && parts.some((p) => words(p).some((word) => formWords.has(word)));
}

/** Prefer losing a hint to including an individual record, a verb or a query. */
export function collectionPath(value: string): boolean {
  if (value.includes('/.')) return false;
  const parts = segments(value.replace(/\.json$/i, ''));
  if (!parts?.length || parts.length > 5) return false;
  if (parts.some((s) => words(s).some((w) => formWords.has(w) || readExclusions.has(w)))) return false;
  if (
    parts.length > 1 &&
    /^(?:list|all|index)$/i.test(parts[parts.length - 1]) &&
    !collectionPrefixes.test(parts[parts.length - 2])
  )
    parts.pop();
  const last = parts.pop()!.toLowerCase();
  if (parts.some((s) => !collectionPrefixes.test(s))) return false;
  // Keep this intentionally narrow. The browser observer can recover other
  // shapes from actual navigations without speculatively contacting them.
  return commonCollections.has(last) || (/^[\p{L}][\p{L}_-]{1,34}s$/u.test(last) && !last.endsWith('ss'));
}
