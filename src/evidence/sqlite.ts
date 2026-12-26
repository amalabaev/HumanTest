import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ExpectedField } from '../form/types';
import { matchSample } from './match';
import { columnName, concept, ruleFor, type FieldRule } from './match-fields';
import type { ReadSample, RecordData } from './types';

export type SqliteRead =
  | { state: 'matched'; sample: ReadSample }
  | { state: 'absent'; searchedKeys: string[]; sample?: never }
  | { state: 'ambiguous' | 'unsupported' | 'unavailable'; sample?: never };

// This reader is for small, explicitly selected test databases. A limit ends
// the entire attempt. A prefix of one table cannot establish uniqueness.
const limits = {
  bytes: 8 * 1024 * 1024,
  tables: 64,
  columns: 80,
  totalColumns: 512,
  fields: 32,
  rows: 10_000,
  probes: 80_000,
  hits: 16,
  cell: 4096,
  projection: 128 * 1024,
  ms: 250,
};
const unsupported = Object.freeze({ state: 'unsupported' } as const);
const ambiguous = Object.freeze({ state: 'ambiguous' } as const);
const unavailable = Object.freeze({ state: 'unavailable' } as const);

// Never infer a business record from diagnostic copies, queued operations,
// authentication data, files, saved searches or schema-management artifacts.
const excluded = [
  /\b(?:logs?|audits?|events?|history|histories|journals?|traces?|debug|metrics?|analytics|telemetry|tracking|errors?|exceptions?)\b/,
  /\b(?:drafts?|brouillons?|autosaves?|pending|queues?|outbox|inbox|jobs?|staging|caches?|cached|snapshots?|shadows?|archives?|backups?|deleted|trash|tmp|temp|copies|replicas?)\b/,
  /\b(?:sql|sqlite|migrations?|schema|prisma|sequelize|knex|django|alembic|fts\d*|meta|metadata|config|settings|preferences|indexes?|search|queries|query|params?|filters?)\b/,
  /\b(?:requests?|responses?|webhooks?|payloads?|notifications?|messages?|headers?|echo|submitted|input|validation|preview|original|previous|raw|json|xml)\b/,
  /\b(?:files?|filenames?|paths?|uploads?|attachments?|images?|assets?|blobs?|binary|media|directories|folders?)\b/,
  /\b(?:auth|oauth\d*|login|logout|sessions?|cookies?|secrets?|credentials?|tokens?|keys?|jwt|otp|totp|pass|passwords?|passwd|pwd|mdp|passcodes?|pin|salt|hash|signature|bearer)\b/,
  /\b(?:recovery|two factor|one time|verification code|security code|username|identifiant|csrf|xsrf|hmac|captcha)\b/,
  /\b(?:payments?|billing|bank|cards?|credit|cvv|iban|ssn|passports?|tax|wallets?|medical|health|patients?|insurance|salaries|payroll|private)\b/,
  /\b(?:historique|journaux|fichiers?|sauvegardes?|paiements?|connexion|contrase[nñ]a|senha|passwort)\b|密码|密碼|パスワード/,
];
const compound =
  /(?:password|passphrase|passcode|motdepasse|credential|apikey|token|sessionid|authenticat|authoriz|secret|privatekey|accesskey|creditcard|cardnumber|socialsecurity|metadata|filename|filepath|filedata|requestbody|cache|audit|eventlog|changelog|autosave|histor(?:y|ies)|draft)/;
const tableOnly =
  /\b(?:users?|accounts?|identities|admins?|roles?|permissions?|profiles?|members?|utilisateurs?|comptes?|clientsessions?|mail|emails?|sms)\b/;
const auxiliaryTable =
  /\b(?:attempts?|changes?|updates?|revisions?|versions?|diffs?|undo|redo|rollback|temporary|failed|indexed|recycle bin|internal|activity|transactions?|notifications?|webhooks?)\b/;
const columnOnly =
  /\b(?:owner|actor|author|viewer|assignee|sender|recipient|admin|current user|created by|updated by|deleted by|ip address|mac address)\b/;
const reserved =
  /^(?:id|uid|uuid|guid|pk|rowid|record id|object id|document id|constructor|prototype|proto|to string|value of|to json)$/;
const unsafeValue =
  /[\0\ufffd]|\b(?:bearer|basic)\s+\S+|-----BEGIN [^-]*PRIVATE KEY-----|(?:password|secret|api[_-]?key|cookie|authorization|token)["']?\s*[=:]\s*\S+|:\/\/[^/\s:]+:[^/\s@]+@|\beyJ[\w-]{5,}\.[\w-]+\.[\w-]+/i;

function blocked(name: string, table = false): boolean {
  const compact = name.replaceAll(' ', '');
  if (!name || reserved.test(name) || compound.test(compact)) return true;
  if (table) {
    if (tableOnly.test(name) || auxiliaryTable.test(name)) return true;
    if (/^(?:file|sql|deleted)|(?:files?|sql|backup|archive|changes|snapshots?)$/.test(compact)) return true;
    if (/logs?$/.test(compact) && !/(?:^| )(?:blog|catalog|dialog)s?$/.test(name)) return true;
  } else if (columnOnly.test(name)) return true;
  return excluded.some((re) => re.test(name));
}

const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const validName = (value: unknown): value is string =>
  typeof value === 'string' && !!value && value.length <= 160 && !/[\x00-\x1f\ufffd]/.test(value);

/** Private checkpoint identity. If a migration changes the columns searched
 * for the marker, the new projection cannot certify absence from the old one. */
function tableKey(filename: string, plan: Plan): string {
  const anchors = plan.anchors.map((column) => column.name).sort();
  return (
    'sqlite:' +
    createHash('sha256')
      .update(JSON.stringify([filename, plan.table, anchors]))
      .digest('hex')
      .slice(0, 24)
  );
}

interface Column {
  name: string;
  label: string;
  text: boolean;
}
interface Plan {
  table: string;
  selected: Column[];
  anchors: Column[];
  ambiguous: boolean;
  invalid: string[];
}

function inactive(column: Column): string | undefined {
  const key = column.label.replaceAll(' ', '');
  const cell = `lower(trim(CAST(${quote(column.name)} AS TEXT)))`;
  if (/^(?:is)?(?:deleted|archived|draft|removed|trashed)(?:at|on)?$/.test(key)) {
    return `${cell} NOT IN ('', '0', 'false', 'no')`;
  }
  if (/^(?:state|status|workflowstatus)$/.test(key)) {
    return `${cell} IN ('draft','brouillon','deleted','archived','rejected','failed','discarded','trashed')`;
  }
}

/** Resolve columns from the form schema, before seeing any row values.
 * An exact control name takes precedence over semantic aliases. */
function planFor(table: string, columns: Column[], rules: FieldRule[], token: string): Plan {
  const selected = new Set<Column>();
  const anchors = new Set<Column>();
  const eligible = columns.filter((c) => !blocked(c.label) && !/^__(?:text|recordId)$/.test(c.name));
  let conflict = false;
  for (const rule of rules) {
    const exact = eligible.filter((c) => rule.aliases.has(c.label));
    const choices = exact.length ? exact : eligible.filter((c) => concept(c.label) === rule.field.kind);
    if (choices.length > 1) conflict = true;
    for (const col of choices) {
      if (selected.has(col)) conflict = true;
      selected.add(col);
      if (col.text && rule.field.value.toLowerCase().includes(token)) anchors.add(col);
    }
  }
  const invalid = columns.map(inactive).filter((x): x is string => !!x);
  return { table, selected: [...selected], anchors: [...anchors], ambiguous: conflict, invalid };
}

function source(plan: Plan): string {
  return `FROM main.${quote(plan.table)} NOT INDEXED`;
}

function predicate(plan: Plan): string {
  return plan.anchors
    .map((c) => {
      const col = quote(c.name);
      return `(typeof(${col}) = 'text' AND instr(lower(${col}), ?) > 0)`;
    })
    .join(' OR ');
}

// Bound values inside SQLite. A BLOB sentinel denotes an unreadable or
// over-budget cell, never an opportunity to clip a field and report success.
function project(column: Column, index: number): string {
  const col = quote(column.name);
  return `CASE
    WHEN ${col} IS NULL THEN NULL
    WHEN typeof(${col}) = 'integer' THEN CAST(${col} AS TEXT)
    WHEN typeof(${col}) = 'real' THEN ${col}
    WHEN typeof(${col}) = 'text' AND length(CAST(${col} AS BLOB)) <= ?
         AND instr(${col}, char(0)) = 0 THEN ${col}
    ELSE X'' END AS c${index}`;
}

function extract(
  db: DatabaseSync,
  plan: Plan,
  count: number,
  fields: ExpectedField[],
  token: string,
  filename: string,
): SqliteRead {
  const cell = Math.min(limits.cell, Math.floor(limits.projection / (count * plan.selected.length)));
  const query = `SELECT ${plan.selected.map(project).join(', ')}
    ${source(plan)} WHERE ${predicate(plan)} LIMIT ?`;
  const rows = db
    .prepare(query)
    .all(...plan.selected.map(() => cell), ...plan.anchors.map(() => token), count + 1);
  if (rows.length !== count) return unavailable;
  const records: RecordData[] = [];
  for (const row of rows) {
    const record: RecordData = {};
    for (const [i, col] of plan.selected.entries()) {
      const value = row['c' + i];
      if (typeof value === 'string') {
        if (unsafeValue.test(value)) return unsupported;
        if (
          value.toLowerCase().includes(token) &&
          /^\s*(?:[{\[]|(?:SELECT|INSERT INTO|UPDATE|DELETE FROM)\s)/i.test(value)
        )
          return unsupported;
      } else if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) return unsupported;
      record[col.name] = value;
    }
    records.push(record);
  }
  const sample: ReadSample = {
    source: 'sqlite',
    key: tableKey(filename, plan),
    linked: true,
    shape: 'collection',
    partial: false,
    records,
  };
  // A second check rejects conflicting mappings and marker fragments which
  // the matcher cannot attribute. A real divergent field remains observable.
  const match = matchSample(sample, { fields, token });
  if (match.basis !== 'token' || match.count !== count) return ambiguous;
  return { state: 'matched', sample };
}

function scan(
  db: DatabaseSync,
  filename: string,
  fields: ExpectedField[],
  token: string,
  deadline: number,
  sizes?: Map<string, number>,
): SqliteRead {
  const pages = Number(db.prepare('PRAGMA main.page_count').get()?.page_count);
  const size = Number(db.prepare('PRAGMA main.page_size').get()?.page_size);
  if (!(pages > 0 && size > 0 && pages * size <= limits.bytes)) return unsupported;
  // table_list identifies views, virtual tables and their shadow tables
  // without reading CREATE statements. table_xinfo exposes generated columns.
  const tables = db
    .prepare(
      "SELECT name, type, ncol FROM pragma_table_list WHERE schema = ? AND type IN ('table', 'virtual') AND name NOT GLOB 'sqlite_*' LIMIT ?",
    )
    .all('main', limits.tables + 1);
  if (tables.length > limits.tables || tables.some((row) => !validName(row.name))) return unsupported;
  // A build without a module (e.g. FTS5 on some Node 22 builds) may label
  // its shadow tables as regular tables. Also reject its entire namespace.
  const virtualPrefixes = tables
    .filter((row) => row.type === 'virtual')
    .map((row) => String(row.name).toLowerCase() + '_');
  const describe = db.prepare('SELECT name, type, hidden FROM pragma_table_xinfo(?, ?) LIMIT ?');
  const rules = fields.map(ruleFor);
  const searchedKeys: string[] = [];
  let remaining = limits.rows;
  let probes = limits.probes;
  let columnsLeft = limits.totalColumns;
  let hit: { plan: Plan; count: number } | undefined;
  for (const row of tables) {
    if (performance.now() > deadline || !validName(row.name)) return unsupported;
    const lowerName = row.name.toLowerCase();
    if (row.type !== 'table' || virtualPrefixes.some((prefix) => lowerName.startsWith(prefix))) continue;
    if (blocked(columnName(row.name), true)) continue;
    const n = Number(row.ncol);
    if (!(n > 0 && n <= Math.min(columnsLeft, limits.columns))) return unsupported;
    columnsLeft -= n;
    const schema = describe.all(row.name, 'main', n + 1);
    if (schema.length !== n) return unavailable;
    const columns: Column[] = [];
    for (const c of schema) {
      if (c.hidden !== 0) continue;
      if (!validName(c.name) || typeof c.type !== 'string' || c.type.length > 128) return unsupported;
      columns.push({
        name: c.name,
        label: columnName(c.name),
        text: !c.type || /char|clob|text|^string$/i.test(c.type),
      });
    }
    const plan = planFor(row.name, columns, rules, token);
    if (!plan.anchors.length) continue;
    // Bound the work before testing any marker. Only counts cross the SQLite
    // boundary until all candidate tables have been checked for ambiguity.
    const amount = db
      .prepare(`SELECT count(*) AS n FROM (SELECT 1 ${source(plan)} LIMIT ?)`)
      .get(remaining + 1);
    const total = Number(amount?.n);
    remaining -= total;
    probes -= total * plan.anchors.length;
    if (!Number.isSafeInteger(total) || remaining < 0 || probes < 0 || performance.now() > deadline)
      return unsupported;
    // An empty but eligible table is also fully searched. A table that was
    // dropped or lost its searchable column must not certify a later absence.
    const key = tableKey(filename, plan);
    searchedKeys.push(key);
    // The existing aggregate provides a before/after size check. Do not
    // read unrelated identifiers or export any absolute table sizes.
    sizes?.set(key, total);
    if (!total) continue;
    const invalid = plan.invalid.length ? `CASE WHEN ${plan.invalid.join(' OR ')} THEN 1 ELSE 0 END` : '0';
    const query = `SELECT count(*) AS n, max(inactive) AS bad FROM (
      SELECT ${invalid} AS inactive ${source(plan)} WHERE ${predicate(plan)} LIMIT ?
    )`;
    const result = db.prepare(query).get(...plan.anchors.map(() => token), limits.hits + 1);
    const count = Number(result?.n);
    if (!Number.isSafeInteger(count) || count > limits.hits) return unsupported;
    if (!count) continue;
    if (hit || plan.ambiguous) return ambiguous;
    if (result?.bad !== 0) return unsupported;
    hit = { plan, count };
  }
  if (!hit) return searchedKeys.length ? { state: 'absent', searchedKeys: searchedKeys.sort() } : unsupported;
  if (performance.now() > deadline) return unsupported;
  return extract(db, hit.plan, hit.count, fields, token, filename);
}

/**
 * The caller authorizes exactly one local test file. No filename inference,
 * fallback databases, user-supplied SQL, extension loading or writes here.
 */
export function readSqlite(
  filename: string,
  fields: ExpectedField[],
  token: string,
  sizes?: Map<string, number>,
): SqliteRead {
  if (!filename || filename.includes('\0') || /^(?:file:|:memory:)/i.test(filename)) return unavailable;
  if (!/^[a-z0-9]{6,96}$/i.test(token) || !fields.length || fields.length > limits.fields) return unsupported;
  const marker = token.toLowerCase();
  if (
    new Set(fields.map((field) => field.key)).size !== fields.length ||
    fields.some(
      (f) =>
        f.value.length > limits.cell ||
        f.aliases.length > 32 ||
        f.aliases.some((alias) => alias.length > 256) ||
        (f.displayValues?.length ?? 0) > 32 ||
        f.displayValues?.some((value) => value.length > limits.cell),
    ) ||
    !fields.some((f) => f.value.toLowerCase().includes(marker))
  )
    return unsupported;
  try {
    // Keep Node's experimental SQLite module unloaded on ordinary web audits.
    const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
    const db = new DatabaseSync(filename, {
      readOnly: true,
      allowExtension: false,
      enableDoubleQuotedStringLiterals: false,
    });
    try {
      const deadline = performance.now() + limits.ms;
      db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=0;');
      if (
        db.prepare('PRAGMA query_only').get()?.query_only !== 1 ||
        db.prepare('PRAGMA trusted_schema').get()?.trusted_schema !== 0
      )
        return unavailable;
      const version = db.prepare('PRAGMA main.data_version');
      const before = version.get()?.data_version;
      db.exec('BEGIN DEFERRED');
      const result = scan(db, filename, fields, marker, deadline, sizes);
      db.exec('ROLLBACK');
      if (typeof before !== 'number' || before !== version.get()?.data_version) return unavailable;
      return performance.now() > deadline ? unsupported : result;
    } finally {
      db.close();
    }
  } catch {
    // Native exceptions can include filenames and schema identifiers.
    return unavailable;
  }
}
