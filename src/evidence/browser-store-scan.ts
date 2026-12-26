/** Private snapshots. Values must stay in the matcher, never in a report. */
export type StorageSnapshot = {
  source: 'local-storage' | 'session-storage' | 'indexed-db';
  location: string[];
  mode: 'document' | 'table' | 'key-value';
  partial: boolean;
  entries: { key: number | string | null; value: unknown }[];
};

/**
 * Runs in the main frame only. Keep all helpers as object methods inside the
 * function so esbuild/tsx never capture a module-scoped helper in page.evaluate.
 * Do not call app code to decode data or obtain database names.
 */
export async function captureStorage({
  origin,
  textDocuments,
}: {
  origin: string;
  textDocuments: RegExp;
}): Promise<StorageSnapshot[]> {
  if (location.origin !== origin) return [];

  const result: StorageSnapshot[] = [];
  const deadline = performance.now() + 650;
  const limits = { keys: 80, dbs: 5, stores: 12, rows: 160, fields: 160, depth: 8 };
  let nodes = 16_000;
  let chars = 256 * 1024;
  let jsonBudget = 1024 * 1024;

  const scan = {
    expired() {
      return nodes <= 0 || chars <= 0 || performance.now() >= deadline;
    },
    remaining() {
      return Math.max(1, Math.ceil(deadline - performance.now()));
    },
    // Include both the first and last inserts for ordinary append/prepend lists.
    // This limit is only for attribution; a sliced collection is always partial.
    index(i: number, length: number, cap: number) {
      return length > cap && i >= cap / 2 ? i + length - cap : i;
    },
    normalized(key: string) {
      return key
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ');
    },
    // Do not cross the browser boundary with credentials, caches of API
    // responses, telemetry or queues of uncommitted writes.
    skipKey(key: string) {
      if (
        !key ||
        key.length > 160 ||
        /^(?:__proto__|prototype|constructor|toString|valueOf|toJSON|__text|__recordId)$/.test(key)
      )
        return true;
      const name = scan.normalized(key);
      const compact = name.replace(/ /g, '');
      return (
        /\b(?:auth|oauth|authorization|authentication|signed|login|logout|session|cookie|cookies|token|tokens|jwt|secret|secrets|password|passwords|pwd|passphrase|pin|otp|cvv|cvc|iban|csrf|xsrf|credential|credentials|bearer|payment|payments)\b/.test(
          name,
        ) ||
        /\b(?:authz|authn|oauth2|webauthn|sessid|sid|passwd|passcode|totp|mfa|2fa|hmac|ssn)\b/.test(name) ||
        /(?:twofactor|onetimecode|signingkey|pincode|sessionkey|recoverycode)/.test(compact) ||
        /(?:token|credential|authdata|authuser|authstate|sessionid|apikey|privatekey|accesskey|password|motdepasse|secret|passphrase|creditcard|cardnumber|ccnumber|securitycode|firebaselocalstoragedb)/.test(
          compact,
        ) ||
        /\b(?:cache|cached|caches|telemetry|analytics|tracking|workbox|swr|apollo|outbox|queue|mutations|pending|log|logs|debug|theme|filters|settings|preferences)\b/.test(
          name,
        ) ||
        /\b(?:requests?|responses?|echo|query|queries|optimistic|validationerrors|trace|sentry)\b/.test(name) ||
        /(?:persistedclient|queryclient|reactquery|tanstackquery|querycache|apollocache|workbox|syncqueue|offlinequeue|mutationcache|retryqueue|lastsubmit|lastsubmission|lastsearch|searchresults|requestbody)/.test(
          compact,
        ) ||
        /^(?:_persist|persist:root:debug|__v|_tracking)$/i.test(key) ||
        /[\u0000-\u001f]/.test(key)
      );
    },
    secretText(s: string) {
      return (
        /(?:\b(?:bearer|basic|digest)\s+\S+|-----BEGIN [^-]*PRIVATE KEY-----|\beyJ[\w-]{5,}\.[\w-]+\.[\w-]+|(?:password|token|apikey|api_key|secret|signature|session|authorization|cookie)["']?\s*[=:]\s*\S+|:\/\/[^/\s:]+:[^/\s@]+@)/i.test(
          s,
        ) ||
        /\b(?:sk-[\w-]{16,}|[rs]k_(?:live|test)_[\w-]{12,}|gh[pousr]_[\w-]{20,}|github_pat_[\w-]{20,}|glpat-[\w-]{16,}|xox[baprs]-[\w-]{16,}|npm_[\w-]{20,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,})/.test(
          s,
        )
      );
    },
    /** Parse JSON only; opaque binary values and cycles are not evidence. */
    clean(value: unknown, snapshot: StorageSnapshot, depth = 0, ancestors = new WeakSet<object>()): unknown {
      if (scan.expired() || depth > limits.depth) {
        snapshot.partial = true;
        return undefined;
      }
      nodes--;
      if (value == null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))
        return value;
      if (typeof value === 'string') {
        if (value.length <= 512 * 1024 && /^\s*[\[{"]/.test(value)) {
          if (value.length > jsonBudget) {
            snapshot.partial = true;
            return undefined;
          }
          jsonBudget -= value.length;
          try {
            const decoded: unknown = JSON.parse(value);
            return scan.clean(decoded, snapshot, depth + 1, ancestors);
          } catch {
            // Never relay a malformed structured value as a plaintext document.
            if (/^\s*[\[{]/.test(value)) return undefined;
          }
        }
        if (value.length > 2048 || value.length > chars) {
          snapshot.partial = true;
          return undefined;
        }
        if (scan.secretText(value)) return undefined;
        chars -= value.length;
        return value;
      }
      if (value instanceof Date) return Number.isFinite(value.valueOf()) ? value.toISOString() : undefined;
      if (!value || typeof value !== 'object') return undefined;
      if (ancestors.has(value)) {
        snapshot.partial = true;
        return undefined;
      }
      if (Array.isArray(value)) {
        ancestors.add(value);
        const rows: unknown[] = [];
        for (let index = 0; index < value.length; index++) {
          if (index >= limits.rows || scan.expired()) {
            snapshot.partial = true;
            break;
          }
          const row = scan.clean(
            value[scan.index(index, value.length, limits.rows)],
            snapshot,
            depth + 1,
            ancestors,
          );
          if (row !== undefined) rows.push(row);
          else snapshot.partial = true;
        }
        ancestors.delete(value);
        return rows;
      }
      if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return undefined;
      if (
        ('queryHash' in value && 'queryKey' in value) ||
        ('clientState' in value && 'buster' in value) ||
        ('queries' in value && 'mutations' in value && 'provided' in value) ||
        'ROOT_QUERY' in value ||
        'ROOT_MUTATION' in value
      )
        return undefined;
      ancestors.add(value);
      const obj: Record<string, unknown> = Object.create(null);
      let fields = 0;
      let hasContinuation = false;
      for (const key in value) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        if (++fields > limits.fields || scan.expired() || key.length > chars) {
          snapshot.partial = true;
          break;
        }
        // Pagination URLs and cursor tokens may be credentials. Preserve only
        // the existence of another page, before the ordinary redaction pass.
        if (
          /^(?:next(?:[_-]?page)?(?:[_-]?(?:url|link|cursor|token))?|continuation[_-]?token|prev|previous|@odata\.nextLink|hydra:next)$/i.test(
            key,
          )
        ) {
          hasContinuation ||= !!(value as Record<string, unknown>)[key];
          continue;
        }
        if (scan.skipKey(key) || scan.secretText(key)) continue;
        chars -= key.length;
        const item = scan.clean((value as Record<string, unknown>)[key], snapshot, depth + 1, ancestors);
        if (item !== undefined) obj[key] = item;
      }
      if (hasContinuation) obj.hasNextPage = true;
      ancestors.delete(value);
      return obj;
    },
    readStrings(storage: Storage, source: 'local-storage' | 'session-storage') {
      const length = storage.length;
      const first = result.length;
      let complete = false;
      try {
        let i = 0;
        for (; i < Math.min(length, limits.keys) && !scan.expired(); i++) {
          const key = storage.key(scan.index(i, length, limits.keys));
          if (!key || scan.skipKey(key) || scan.secretText(key)) continue;
          // A missing or unreadable sibling (e.g. contact:42) must invalidate
          // completeness of a grouped collection without exposing its contents.
          const item: StorageSnapshot = {
            source,
            location: [key],
            mode: 'document',
            entries: [],
            partial: false,
          };
          result.push(item);
          const raw = storage.getItem(key);
          if (!raw || raw.length > 512 * 1024 || (!textDocuments.test(key) && !/^\s*[\[{"]/.test(raw)))
            continue;
          const value = scan.clean(raw, item);
          if ((value && typeof value === 'object') || (typeof value === 'string' && textDocuments.test(key))) {
            item.entries.push({ key: null, value });
          }
        }
        complete = i === length && storage.length === length;
      } finally {
        if (!complete) for (let n = first; n < result.length; n++) result[n].partial = true;
      }
    },
    listDatabases(factory: IDBFactory) {
      return new Promise<IDBDatabaseInfo[]>((resolve) => {
        const alarm = setTimeout(() => resolve([]), scan.remaining());
        factory.databases().then(
          (entries) => {
            clearTimeout(alarm);
            resolve(entries);
          },
          () => {
            clearTimeout(alarm);
            resolve([]);
          },
        );
      });
    },
    openExisting(factory: IDBFactory, name: string, version: number) {
      return new Promise<IDBDatabase | null>((resolve) => {
        // Passing a version here could provoke an upgrade. If the database was
        // deleted after enumeration, abort the initial upgrade before commit.
        const request = factory.open(name);
        let finished = false;
        const gate = {
          finish(db: IDBDatabase | null) {
            if (finished) {
              db?.close();
              return;
            }
            finished = true;
            clearTimeout(alarm);
            if (db && (db.version !== version || scan.expired())) {
              db.close();
              resolve(null);
              return;
            }
            resolve(db);
          },
        };
        // A blocked application upgrade should not consume the entire budget
        // and hide a different database on the same origin.
        const alarm = setTimeout(() => gate.finish(null), Math.min(225, scan.remaining()));
        request.onupgradeneeded = () => {
          request.transaction?.abort();
          gate.finish(null);
        };
        request.onerror = (event) => {
          event.preventDefault();
          gate.finish(null);
        };
        request.onblocked = () => gate.finish(null);
        request.onsuccess = () => gate.finish(request.result);
      });
    },
    readStore(db: IDBDatabase, name: string) {
      return new Promise<StorageSnapshot | null>((resolve) => {
        const tx = db.transaction(name, 'readonly');
        const store = tx.objectStore(name);
        const sample: StorageSnapshot = {
          source: 'indexed-db',
          location: [db.name, name],
          partial: false,
          entries: [],
          mode: !store.autoIncrement && store.keyPath === null ? 'key-value' : 'table',
        };
        // Requests in one readonly transaction see the same snapshot and run
        // in order. Skip the middle of an over-limit store inside IndexedDB.
        const count = store.count();
        const cursor = store.openCursor();
        let visited = 0;
        let stopped = false;
        const alarm = setTimeout(
          () => {
            stopped = true;
            try {
              tx.abort();
            } catch {
              /* Transaction already complete. */
            }
            resolve(null);
          },
          Math.min(300, scan.remaining()),
        );
        tx.onabort = () => {
          clearTimeout(alarm);
          resolve(null);
        };
        tx.oncomplete = () => {
          clearTimeout(alarm);
          resolve(sample);
        };
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c || stopped) return;
          if (++visited > limits.rows || scan.expired()) {
            sample.partial = true;
            return;
          }
          const pk = c.primaryKey;
          // A key-value store can mix application data with credentials.
          if (typeof pk === 'string' && (scan.skipKey(pk) || scan.secretText(pk))) {
            sample.partial = true;
          } else {
            const value = scan.clean(c.value, sample);
            if (
              (value && typeof value === 'object') ||
              (typeof value === 'string' &&
                (textDocuments.test(name) || (typeof pk === 'string' && textDocuments.test(pk))))
            ) {
              sample.entries.push({ key: typeof pk === 'number' || typeof pk === 'string' ? pk : null, value });
            } else sample.partial = true;
          }
          const skipped = count.result - limits.rows;
          if (skipped > 0 && visited === limits.rows / 2) {
            sample.partial = true;
            if (skipped < 0xffff_ffff) {
              c.advance(skipped + 1);
              return;
            }
          }
          c.continue();
        };
      });
    },
    async readIndexed(factory: IDBFactory) {
      if (!factory || typeof factory.databases !== 'function' || scan.expired()) return;
      const infos = await scan.listDatabases(factory);
      let remaining = limits.stores;
      for (const { name, version } of infos.slice(0, limits.dbs)) {
        if (scan.expired() || remaining <= 0) break;
        if (!name || !version || scan.skipKey(name) || scan.secretText(name)) continue;
        const db = await scan.openExisting(factory, name, version).catch(() => null);
        if (!db) continue;
        db.onversionchange = () => db.close();
        try {
          for (const store of db.objectStoreNames) {
            if (scan.expired() || remaining-- <= 0) break;
            if (scan.skipKey(store) || scan.secretText(store)) continue;
            const item = await scan.readStore(db, store).catch(() => null);
            if (item) result.push(item);
          }
        } finally {
          db.close();
        }
      }
    },
  };

  try {
    scan.readStrings(window.localStorage, 'local-storage');
  } catch {
    /* Storage denied. */
  }
  try {
    scan.readStrings(window.sessionStorage, 'session-storage');
  } catch {
    /* Storage denied. */
  }
  try {
    await scan.readIndexed(window.indexedDB);
  } catch {
    /* Blocked or unavailable. */
  }
  return location.origin === origin ? result : [];
}
