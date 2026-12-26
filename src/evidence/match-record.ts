import type { FieldKind } from '../form/types';
import type { RecordData } from './types';
import {
  columnName,
  compact,
  compareValue,
  concept,
  displayedValue,
  type Check,
  type FieldRule,
} from './match-fields';

type Container = 'record' | 'address' | 'name' | 'opaque';

interface Column {
  name: string;
  path: string;
  /** Control path below leading serialization envelopes (e.g. attributes). */
  relative: string;
  kind?: FieldKind;
  container: Container;
  related: boolean;
  /** Includes flattened paths, with a narrow exception for business names. */
  secondary: boolean;
  /** Field keys explicitly bound to this path, cached per schema. */
  requested?: ReadonlySet<string>;
  descendants?: ReadonlySet<string> | null;
}

interface Cell extends Column {
  value: string | null;
  /** A separate entity may only contribute fields requested by path. */
  pathOnly?: boolean;
  /** A selected option is evidence of its control's key, not another field. */
  choiceOf?: string;
  /** Corresponding visible control on a server-rendered form. */
  headerFor?: string;
}

export interface Row {
  id?: string;
  cells: Cell[];
  text?: string;
  /** Local field keys bound to a specific related record. */
  scoped?: Set<string>;
}

/** Reject an oversized sample as a whole. Silently clipping it would make
 * the last duplicate disappear and could turn a failed run into a pass. */
export interface ReadContext {
  cells: number;
  chars: number;
  /** Keep repeated schema work local to one comparison. No values are cached. */
  schema: Map<string, Column | null>;
  aliases: Set<string>;
  paths: Map<string, Set<string>>;
  scoped: Set<string>;
  wantsCompany: boolean;
  choices: Set<string>;
  headers?: Map<string, string | null>;
}

export function readContext(rules: FieldRule[], html = false): ReadContext {
  const paths = new Map<string, Set<string>>();
  const scoped = new Set<string>();
  for (const rule of rules) {
    const first = rule.field.aliases[0];
    if (opaqueControlPath(first)) scoped.add(rule.field.key);
    const machineKey = qualifiedControl(rule, first);
    for (const path of rule.aliases) {
      if (!rule.paths.has(path) && path !== machineKey) continue;
      const keys = paths.get(path) ?? new Set<string>();
      keys.add(rule.field.key);
      paths.set(path, keys);
      // company.city is still a company field when the response omitted the
      // company object entirely. The root city cannot satisfy that request.
      if (party(path) || organization.test(path)) scoped.add(rule.field.key);
    }
  }
  // A visible "Venue name" above the input and the same table heading
  // describe one field. A JSON venueName or a placeholder cannot do this.
  const headers = html ? new Map<string, string | null>() : undefined;
  if (headers)
    for (const { field } of rules) {
      const label = field.controlLabel;
      if (!label || label.length > 256 || !/\s/u.test(label) || scoped.has(field.key)) continue;
      const name = columnName(label);
      if (!relation.test(name) || actor.test(name) || partner.test(name) || attribution.test(name)) continue;
      headers.set(name, headers.has(name) ? null : field.key);
    }
  return {
    headers,
    cells: 150000,
    chars: 12_000_000,
    schema: new Map(),
    paths,
    scoped,
    wantsCompany: rules.some((rule) => rule.field.kind === 'company'),
    aliases: new Set(rules.flatMap((rule) => [...rule.aliases])),
    choices: new Set(rules.filter((rule) => rule.field.kind === 'choice').flatMap((rule) => [...rule.aliases])),
  };
}

const metadata = [
  /(?:^| )(?:request|response|echo(?:ed)?|headers?|query|filters?|params|parameters?|search|variables)(?:$| )/,
  /(?:^| )(?:form data|form state|form values?|submitted|mutation|payload sent|sent payload|validation|errors?)(?:$| )/,
  /(?:^| )(?:csrf|api key|authorization|session|password|secret|token|cookie|constructor|prototype|ip address|mac address)(?:$| )/,
  /(?:^| )(?:meta(?:data)?|debug|trace|logs?|toast|preview|telemetry|tracking|analytics|message|original|previous)(?:$| )/,
  /^(?:raw )?inputs?(?: data| values?| fields?| payload)?$/,
];
const technical =
  /(?:^| )(?:id|uid|uuid|guid|pk|slug|href|hash|key|identifier|created at|updated at|timestamp|etag|cursor|count|version)$/;
// Some APIs expand a related party without its ID. Roles establish ownership
// independently of which leaf fields were selected. Neutral containers such
// as profile, contact and address deliberately keep the enclosing row's scope.
const actor =
  /(?:^| )(?:owner|author|actor|viewer|assignee|manager|supervisor|proprietaire|auteur|responsable)(?:$| )/;
const attribution =
  /(?:^| )(?:created by|updated by|approved by|modified by|assigned to|current user|cree par|modifie par)(?:$| )/;
const partner =
  /(?:^| )(?:supplier|vendor|provider|partner|manufacturer|seller|fournisseur|prestataire|partenaire|fabricant|vendeur)(?:$| )/;
// Flat API columns such as officeCity have no object boundary to inspect.
const relation =
  /(?:^| )(?:office|branch|team|event|parent|venue|department|bureau|succursale|agence|equipe|evenement|departement)(?:$| )/;
const organization =
  /(?:^| )(?:company|organization|organisation|org|employer|corporation|enterprise|firm|societe|entreprise|compagnie|employeur|empresa|firma|azienda)(?:$| )/;
const companyLabel = /^(?:name|nom|display name|legal name|raison sociale|value)$/;
const identifiers = ['id', 'record id', 'object id', 'document id', 'pk', 'uuid', 'guid', 'uid'];

// A nested object is a distinct scope unless its complete name describes
// storage for this record. Matching a suffix (e.g. "venueProfile") would let
// an unrelated object donate both the run marker and the allegedly saved city.
const recordContainer =
  /^(?:attributes|attrs|data|details|document|entity|entry|fields|item|model|node|properties|record|resource|row|custom fields)$/;
const personalContainer =
  /^(?:profile|profil|person|personne|personal|identity|identite|contact|client|coordonnees)(?: data| details| info| information| fields)?$/;
const addressContainer =
  /^(?:(?:home|personal|postal|mailing|residential|primary) )?(?:address|adresse|location|localisation)(?: data| details| info| home| postale| domicile)?$/;
const addressPart = /^(?:home|domicile|residence|postal|coordinates|geolocation)$/;
const geographicField =
  /^(?:country|pays|country code|country id|region|state|province|county|district|latitude|longitude|lat|lng|line [12]|line[12])$/;
function containerFor(name: string): Container {
  if (recordContainer.test(name) || personalContainer.test(name)) return 'record';
  if (addressContainer.test(name) || addressPart.test(name)) return 'address';
  if (/^(?:name|full name|nom|nom complet)$/.test(name)) return 'name';
  return 'opaque';
}

/** A qualified control does not become a root field when its object is
 * missing. A conventional Rails contact[city] may still be returned as city. */
function opaqueControlPath(raw: string | undefined): boolean {
  if (
    !raw ||
    raw.length > 256 ||
    (!raw.includes('.') && !raw.includes('[')) ||
    !/^[\p{L}\d_-]+(?:\.[\p{L}\d_-]+|\[[\p{L}\d_-]+\])+$/u.test(raw)
  )
    return false;
  const segments = raw
    .split(/[.[\]]/)
    .filter(Boolean)
    .map(columnName);
  // city.name is a conventional projection of a single location value.
  if (segments.at(-2) === 'city' && segments.at(-1) === 'name') segments.pop();
  return segments.slice(0, -1).some((segment) => containerFor(segment) === 'opaque');
}

function party(path: string): boolean {
  return actor.test(path) || attribution.test(path) || partner.test(path) || relation.test(path);
}

/** The first form alias is the control name or its closest available label.
 * Accept a structured name like supplierEmail or company_city. A later hint
 * such as placeholder="Company email" cannot redirect an email input. */
function qualifiedControl(rule: FieldRule, first: string | undefined): string | undefined {
  if (!first || first.length > 256 || /\s/u.test(first)) return;
  const path = columnName(first);
  if (!path.includes(' ') || companyScalar(path)) return;
  // A select named companyId may be serialized as company or company.value.
  if (rule.field.kind === 'choice' && / (?:id|code)$/.test(path)) return;
  return path;
}

function directCompanyName(parent: Column, cell: Cell): boolean {
  return (
    cell.path === parent.path ||
    (cell.path === parent.path + ' ' + cell.name &&
      (companyLabel.test(cell.name) || (cell.name.includes(' ') && companyScalar(cell.name))))
  );
}

function companyScalar(name: string): boolean {
  // Flat organizationName and nested organization.name denote the same
  // business label. Never route either one to a contact's personal name.
  const i = name.indexOf(' ');
  if (i < 0) return organization.test(name);
  return organization.test(name.slice(0, i)) && companyLabel.test(name.slice(i + 1));
}

/** A scalar owner is a possible control. A flattened ownerEmail needs a
 * qualified control, even when another input has "Owner email" as a hint. */
function requestedPartyColumn(col: Column, limits: ReadContext): boolean {
  if (col.requested || choiceKey(col, limits) || limits.choices.has(col.name)) return true;
  if (!col.secondary) return limits.wantsCompany;
  return !col.name.includes(' ') && limits.aliases.has(col.name);
}

function excluded(name: string): boolean {
  return metadata.some((pattern) => pattern.test(name));
}

/** Some envelopes are flattened into rows before we see them. Their private
 * path hints still distinguish submitted input echoes from durable records. */
export function ignoredPath(hints: string[] | undefined): boolean {
  return !!hints && (hints.length > 32 || hints.some((key) => key.length > 256 || excluded(columnName(key))));
}

function column(key: string, parent: Column | undefined, limits: ReadContext): Column | null {
  const path = parent ? parent.path + ' ' : '';
  const relative = parent?.relative ? parent.relative + ' ' : '';
  const cacheKey = path + '\0' + relative + '\0' + key;
  const cached = limits.schema.get(cacheKey);
  if (cached !== undefined) return cached;
  const name = columnName(key);
  const full = path + name;
  const local = relative + name;
  const business = companyScalar(name);
  const qualified = opaqueControlPath(key);
  const col: Column | null =
    !name || key === '__proto__' || excluded(name)
      ? null
      : {
          name,
          path: full,
          relative: !relative && recordContainer.test(name) ? '' : local,
          kind: business ? 'company' : (concept(full) ?? concept(name)),
          container: containerFor(name),
          related: qualified || party(name) || organization.test(name),
          secondary: qualified || party(full) || (organization.test(full) && !business),
          requested: limits.paths.get(full) ?? (local !== full ? limits.paths.get(local) : undefined),
        };
  if (limits.schema.size < 512) limits.schema.set(cacheKey, col);
  return col;
}

function choiceKey(col: Column, limits: ReadContext, suffix = ''): boolean {
  return (
    limits.choices.size > 0 &&
    (limits.choices.has(col.path + suffix) ||
      (!!col.relative && col.relative !== col.path && limits.choices.has(col.relative + suffix)))
  );
}

/** Resolve qualified children once per schema, including paths relative to
 * JSON:API attributes. A record with its own identity keeps its full prefix. */
function descendants(col: Column, limits: ReadContext): ReadonlySet<string> | null {
  if (col.descendants !== undefined) return col.descendants;
  const prefix = col.path + ' ';
  const relative = col.relative && col.relative !== col.path ? col.relative + ' ' : '';
  let fields: Set<string> | null = null;
  for (const [path, keys] of limits.paths) {
    if (path.startsWith(prefix) || (relative && path.startsWith(relative))) {
      for (const key of keys) (fields ??= new Set()).add(key);
    }
  }
  col.descendants = fields;
  return fields;
}

/** Value wrappers represent the field itself. A postal address can supply a
 * city, but its display name is not the name of the contact who lives there. */
function embeddedValue(parent: Column, cell: Cell, limits: ReadContext): boolean {
  if (parent.path === cell.path) {
    if (parent.requested || limits.aliases.has(parent.name) || parent.container !== 'opaque') return true;
    const split = parent.name.indexOf(' ');
    if (split === -1) return true;
    // A suffix such as "city" on unknownCity.value is insufficient to
    // identify the actual control. Preserve recognized compound labels.
    const head = parent.name.slice(0, split);
    return (
      !!concept(head) ||
      containerFor(head) !== 'opaque' ||
      concept(parent.name.slice(split + 1)) !== parent.kind
    );
  }
  if (parent.container === 'address')
    return (
      cell.kind === 'city' ||
      cell.kind === 'postal' ||
      cell.kind === 'address' ||
      geographicField.test(cell.name)
    );
  if (parent.container === 'name') return cell.kind === 'first' || cell.kind === 'last' || cell.kind === 'name';
  return parent.name === 'city' && cell.kind === 'city' && cell.path === parent.path + ' name';
}

/** Iterate JSON data properties only. Do not execute getters or walk prototypes.
 * A second list inside a row may describe another entity; never flatten it here. */
export function readRow(record: RecordData, limits: ReadContext): Row | undefined {
  const row: Row = { cells: [] };
  if (limits.scoped.size) row.scoped = new Set(limits.scoped);
  let idRank = Infinity;
  let hasRelation = false;
  let omitted: string[] | undefined;
  const seen = new WeakSet<object>();
  let remaining = 256;
  function walk(input: object, parent: Column | undefined, depth: number): boolean {
    if (depth > 8 || seen.has(input)) return false;
    const choice = parent && (choiceKey(parent, limits) || limits.choices.has(parent.name));
    const keyedChoice = parent && (choiceKey(parent, limits, ' id') || choiceKey(parent, limits, ' code'));
    const start = row.cells.length;
    let identified = false;
    seen.add(input);
    for (const key in input) {
      if (!Object.hasOwn(input, key)) continue;
      if (--remaining < 0 || --limits.cells < 0 || key.length > 256) return false;
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (!descriptor || !('value' in descriptor)) return false;
      const raw: unknown = descriptor.value;
      const col = column(key, parent, limits);
      if (!col) continue;
      const name = col.name;
      const idType = identifiers.indexOf(name);
      const ownId = parent && (idType >= 0 || name === parent.name + ' id' || name === parent.name + ' uuid');
      if (ownId) identified = true;
      // A select often returns { id, name } or { value, label }. Use the key
      // of the selected option, and never compare its label to a person's name.
      const optionKey =
        (choice && (ownId || name === 'code' || name === 'value')) || (keyedChoice && choiceKey(col, limits));
      if (ownId && !optionKey) continue;
      if ((choice || keyedChoice) && !optionKey && !col.requested && !descendants(col, limits)) continue;
      if (raw !== null && typeof raw === 'object') {
        if (!optionKey && !Array.isArray(raw) && !walk(raw, col, depth + 1)) return false;
        continue;
      }
      if (raw !== null && !['string', 'boolean', 'number', 'bigint'].includes(typeof raw)) continue;
      if (typeof raw === 'number' && !Number.isFinite(raw)) continue;
      const value = raw == null ? null : String(raw);
      if (value != null && (value.length > 16384 || (limits.chars -= value.length) < 0)) return false;
      // Ignore a flattened party column before looking for run markers. A
      // different row may repeat the new contact's email as its ownerEmail.
      if (col.related && !optionKey && !requestedPartyColumn(col, limits)) {
        const headerFor = !depth && /\s/u.test(key) && limits.headers?.get(name);
        if (headerFor) {
          row.cells.push({ ...col, value, headerFor });
          continue;
        }
        if (value && Object.hasOwn(record, '__text')) (omitted ??= []).push(compact(value));
        continue;
      }
      if (optionKey && parent) {
        row.cells.push({ ...(choiceKey(col, limits) ? col : parent), value, choiceOf: parent.path });
      } else if (
        name === 'value' &&
        parent &&
        (parent.kind || limits.aliases.has(parent.path) || limits.aliases.has(parent.name))
      ) {
        row.cells.push({ ...parent, value });
      } else if (idType >= 0) {
        if (
          depth === 0 &&
          value &&
          value.length <= 256 &&
          value.trim() &&
          !['true', 'false', 'null', 'undefined'].includes(value)
        ) {
          if (typeof raw === 'number' && !Number.isSafeInteger(raw)) return false;
          const priority = key === 'id' ? -1 : idType;
          if (priority < idRank) {
            idRank = priority;
            row.id = value;
          } else if (priority === idRank && row.id !== value) return false;
        }
      } else if (key === '__text') {
        if (!depth && value != null) row.text = compact(value);
      } else {
        row.cells.push({ ...col, value });
      }
    }
    if (parent && (identified || parent.container !== 'record')) {
      // Inspect the complete object first. An ID can appear after a matching
      // value. Apply this boundary to the entire subtree, including value
      // wrappers, nested options and fields with unknown labels.
      if (identified || (parent.container === 'opaque' && !parent.kind)) {
        // Protect paths through children whose role was not known to the form.
        const bound = descendants(parent, limits);
        if (bound) for (const key of bound) (row.scoped ??= new Set()).add(key);
      }
      // A direct, unkeyed { company: { name } } can represent a company input.
      // Never offer this value to a personal name field or a dropdown.
      const company = !identified && limits.wantsCompany && companyScalar(parent.name);
      let kept = start;
      for (let i = start; i < row.cells.length; ++i) {
        const cell = row.cells[i];
        if (
          cell.choiceOf === parent.path ||
          (!identified && !parent.related && embeddedValue(parent, cell, limits))
        )
          row.cells[kept++] = cell;
        else if (cell.requested && (!identified || parent.relative || limits.paths.has(cell.path))) {
          cell.pathOnly = true;
          row.cells[kept++] = cell;
        } else if (company && directCompanyName(parent, cell)) {
          row.cells[kept++] = { ...parent, value: cell.value };
        }
      }
      if (identified || parent.related || kept !== row.cells.length) hasRelation = true;
      row.cells.length = kept;
    }
    seen.delete(input);
    return true;
  }
  if (!record || typeof record !== 'object' || Array.isArray(record) || !walk(record, undefined, 0))
    return undefined;
  // A flattened caption cannot establish which entity supplied its words.
  if (hasRelation) row.text = undefined;
  else if (row.text && omitted) row.text = withoutPrintedCells(row.text, omitted);
  return row;
}

function rank(rule: FieldRule, cell: Cell, scoped?: Set<string>): number {
  // Explicit named paths outrank shared leaf names; don't map e.g. company.name
  // onto the contact's name simply because both columns end in "name".
  if (cell.choiceOf && rule.field.kind !== 'choice') return 0;
  if (cell.headerFor) return cell.headerFor === rule.field.key ? 100 : 0;
  if (rule.paths.has(cell.path)) return 110;
  if (cell.requested?.has(rule.field.key)) return 105;
  if (cell.pathOnly || scoped?.has(rule.field.key)) return 0;
  // A business name or dropdown may have kept a column that is a mere
  // placeholder hint for another control. Do not let that hint win a tie.
  if (cell.related && rule.field.kind !== 'choice') {
    if (cell.secondary && cell.name.includes(' ')) return 0;
    if (!cell.secondary && rule.field.kind !== 'company') return 0;
  }
  if (rule.aliases.has(cell.path) || (cell.choiceOf && rule.aliases.has(cell.relative))) return 100;
  if (cell.secondary) return 0;
  if (
    rule.aliases.has(cell.name) &&
    (!cell.kind || cell.kind === rule.field.kind || cell.kind === concept(cell.name))
  )
    return 90;
  if (cell.kind === rule.field.kind) return 80;
  return 0;
}

/** A linked projection of opaque IDs alone cannot establish that data is absent. */
export function comparable(row: Row, rules: FieldRule[]): boolean {
  return (
    (!row.cells.length && !!row.text) ||
    row.cells.some((cell) => rules.some((rule) => rank(rule, cell, row.scoped) > 0))
  );
}

/** Private key used only to subtract unchanged, unidentifiable baseline rows.
 * Sort paths so JSON property order does not imply a new record. */
export function projection(row: Row): string {
  return JSON.stringify([row.text, row.cells.map((cell) => [cell.path, cell.value]).sort()]);
}

/** Resolve schema first and values second. Never search for a matching value
 * in a neighbouring field when the actual named column contradicts it. */
function assign(row: Row, rules: FieldRule[]): { chosen: Map<FieldRule, Cell>; ambiguous: Set<FieldRule> } {
  const best = new Map<FieldRule, { score: number; cells: Cell[] }>();
  const ambiguous = new Set<FieldRule>();
  const ties: { cell: Cell; score: number; winners: FieldRule[] }[] = [];
  function offer(rule: FieldRule, cell: Cell, score: number) {
    const old = best.get(rule);
    if (!old || score > old.score) best.set(rule, { score, cells: [cell] });
    else if (score === old.score) old.cells.push(cell);
  }
  function consistent(candidates: Cell[]) {
    return candidates.every((c) => c.value === candidates[0].value);
  }
  for (const cell of row.cells) {
    let strongest = 0;
    const winners: FieldRule[] = [];
    for (const rule of rules) {
      const score = rank(rule, cell, row.scoped);
      if (!score || score < strongest) continue;
      if (score > strongest) {
        strongest = score;
        winners.length = 0;
      }
      winners.push(rule);
    }
    if (winners.length === 1) offer(winners[0], cell, strongest);
    else if (winners.length > 1) ties.push({ cell, score: strongest, winners });
  }
  // When two controls both alias "email", a dedicated "backupEmail" cell
  // can resolve the shared alias. Freeze unique assignments first, so that
  // neither column order nor the expected values influence the decision.
  if (ties.length) {
    const bound = new Map<FieldRule, number>();
    for (const [rule, group] of best) if (consistent(group.cells)) bound.set(rule, group.score);
    for (const { cell, score, winners } of ties) {
      const free = winners.filter((rule) => (bound.get(rule) ?? 0) < score);
      if (free.length === 1) offer(free[0], cell, score);
      else for (const rule of free) ambiguous.add(rule);
    }
  }
  const chosen = new Map<FieldRule, Cell>();
  for (const [rule, { cells: candidates }] of best) {
    if (!ambiguous.has(rule) && consistent(candidates)) chosen.set(rule, candidates[0]);
    else ambiguous.add(rule);
  }
  // Two unlabelled values of the same kind can be present but transposed.
  // Without at least one structural anchor, neither assignment is verifiable.
  const unassigned = new Map<FieldKind, FieldRule>();
  for (const rule of rules) {
    if (chosen.has(rule)) continue;
    if (row.scoped?.has(rule.field.key)) ambiguous.add(rule);
    const previous = unassigned.get(rule.field.kind);
    if (previous) {
      ambiguous.add(previous);
      ambiguous.add(rule);
    }
    unassigned.set(rule.field.kind, rule);
  }
  return { chosen, ambiguous };
}

/** Unknown labels can corroborate a unique distinctive value. Resolve both
 * sides before assigning: field order must never break a tie. */
function assignDistinctive(
  cells: Cell[],
  rules: FieldRule[],
  html: boolean,
  chosen: Map<FieldRule, Cell>,
  ambiguous: Set<FieldRule>,
): void {
  const assigned = new Set(chosen.values());
  const free = cells.filter(
    (cell) =>
      !assigned.has(cell) &&
      !cell.kind &&
      !cell.pathOnly &&
      !cell.choiceOf &&
      !technical.test(cell.name) &&
      !cell.secondary,
  );
  const claims = new Map<Cell, FieldRule[]>();
  for (const rule of rules) {
    if (!rule.distinctive || chosen.has(rule) || ambiguous.has(rule)) continue;
    const candidates = free.filter((cell) => compareValue(rule, cell.value, html) === 'equal');
    if (candidates.length === 1) {
      const cell = candidates[0];
      claims.set(cell, [...(claims.get(cell) ?? []), rule]);
    }
  }
  for (const [cell, claimants] of claims) {
    if (claimants.length === 1) chosen.set(claimants[0], cell);
    else for (const rule of claimants) ambiguous.add(rule);
  }
}

function withoutPrintedCells(body: string, labels: string[]): string {
  for (const value of labels.sort((a, b) => b.length - a.length)) {
    if (value.length >= 3 || value === body) body = body.replaceAll(value, '_');
  }
  return body;
}

/** The full card text commonly repeats the printed cells. Ignore those words,
 * then ensure a longer value (e.g. a note mentioning Paris) cannot confirm a
 * second field (the city). A literal item in storage needs an exact match. */
function textMatches(
  row: Row,
  rules: FieldRule[],
  html: boolean,
  chosen: Map<FieldRule, Cell>,
): Set<FieldRule> {
  const accepted = new Set<FieldRule>();
  if (!row.text) return accepted;
  const body = withoutPrintedCells(
    row.text,
    row.cells.map((cell) => compact(cell.value ?? '')),
  );
  const claims = new Map<FieldRule, string>();
  for (const rule of rules) {
    if (chosen.has(rule)) continue;
    const fragment = html
      ? displayedValue(rule, body)
      : compareValue(rule, body, false) === 'equal'
        ? body
        : undefined;
    if (fragment) claims.set(rule, fragment);
  }
  for (const [rule, fragment] of claims) {
    let available = body;
    for (const [other, longer] of claims) {
      if (other !== rule && longer.includes(fragment)) available = available.replaceAll(longer, '_');
    }
    if (available === body || (html && displayedValue(rule, available))) accepted.add(rule);
  }
  return accepted;
}

export interface RowCheck {
  checks: Check[];
  marker: boolean;
  distinctive: boolean;
  /** An internal comparison key, never a public identifier. */
  signature: string;
}

/** Joining first and last names is a presentation convention, so accept only a
 * complete positive match. Never report a mismatch based on an inferred join. */
function joinedNames(row: Row, rules: FieldRule[], chosen: Map<FieldRule, Cell>): Set<FieldRule> {
  const kinds: FieldKind[] = ['first', 'last', 'name'];
  function joined(a?: string | null, b?: string | null, combined?: string | null) {
    if (!a || !b || !combined) return false;
    const all = compact(combined);
    return compact(a + ' ' + b) === all || compact(b + ' ' + a) === all;
  }
  const out = new Set<FieldRule>();
  const [f, l, n] = kinds.map((k) => rules.filter((r) => r.field.kind === k));
  const [first, last, name] = kinds.map((k) =>
    row.cells.filter((c) => c.kind === k && !c.pathOnly && !c.choiceOf && !c.secondary),
  );
  // Forms often pair "Prénom" and "Nom" but serialize firstName and lastName.
  if (
    f.length === 1 &&
    n.length === 1 &&
    !l.length &&
    last.length === 1 &&
    !name.length &&
    chosen.has(f[0]) &&
    !chosen.has(n[0]) &&
    last[0].value === n[0].field.value
  )
    out.add(n[0]);
  if (
    f.length === 1 &&
    l.length === 1 &&
    !n.length &&
    name.length === 1 &&
    !last.length &&
    chosen.has(f[0]) &&
    !chosen.has(l[0]) &&
    name[0].value === l[0].field.value
  )
    out.add(l[0]);
  if (
    f.length === 1 &&
    l.length === 1 &&
    !n.length &&
    name.length === 1 &&
    !chosen.has(f[0]) &&
    !chosen.has(l[0]) &&
    joined(f[0].field.value, l[0].field.value, name[0].value)
  ) {
    out.add(f[0]);
    out.add(l[0]);
  }
  if (
    n.length === 1 &&
    !f.length &&
    !l.length &&
    !chosen.has(n[0]) &&
    first.length === 1 &&
    last.length === 1 &&
    first[0].path.slice(0, -first[0].name.length) === last[0].path.slice(0, -last[0].name.length) &&
    joined(first[0].value, last[0].value, n[0].field.value)
  ) {
    out.add(n[0]);
  }
  return out;
}

export function carries(text: string | null | undefined, token: string): boolean {
  return !!token && !!text && text.toLowerCase().includes(token);
}

export function checkRow(row: Row, rules: FieldRule[], html: boolean, token: string): RowCheck {
  const { chosen, ambiguous } = assign(row, rules);
  assignDistinctive(row.cells, rules, html, chosen, ambiguous);
  const printed = textMatches(row, rules, html, chosen);
  const joined = joinedNames(row, rules, chosen);
  const values: (Check | [Check, string | null | undefined])[] = [];
  let distinctive = false;
  let marker = false;
  const checks = rules.map((rule) => {
    const cell = chosen.get(rule);
    let check: Check = 'unobserved';
    let actual = cell?.value;
    if (cell) {
      check = compareValue(rule, cell.value, html);
    } else if (!ambiguous.has(rule) && (joined.has(rule) || printed.has(rule))) {
      check = 'equal';
      actual = rule.field.value;
    }
    if (check === 'equal' && rule.distinctive) distinctive = true;
    if (carries(actual, token)) marker = true;
    values.push(check === 'different' ? [check, actual] : check);
    return check;
  });
  return { checks, marker, distinctive, signature: JSON.stringify(values) };
}
