import { createHash } from 'node:crypto';
import type { Basis, Finding, Match, MatchOptions, ReadSample } from './types';
import { displayedValue, markerProbe, ruleFor, type Check, type FieldRule } from './match-fields';
import {
  carries,
  checkRow,
  comparable,
  ignoredPath,
  projection,
  readContext,
  readRow,
  type ReadContext,
  type Row,
  type RowCheck,
} from './match-record';

// Scores rank observations, not probabilities of a successful write.
const strength: Record<Basis, number> = {
  token: 74,
  'distinctive-value': 70,
  'response-id': 65,
  'new-identity': 49,
  none: 0,
};

function noEvidence(rules: FieldRule[], finding: Finding, enumerable: boolean, score = 0): Match {
  return {
    finding,
    basis: 'none',
    count: 0,
    equal: [],
    different: [],
    unobserved: rules.map((rule) => rule.field.key),
    enumerable,
    score,
  };
}

function parseRows(sample: ReadSample, limits: ReadContext): Row[] | undefined {
  if (sample.records.length > 5000 || (sample.shape === 'detail' && sample.records.length > 1))
    return undefined;
  const rows = [];
  for (const record of sample.records) {
    const row = readRow(record, limits);
    if (!row) return undefined;
    rows.push(row);
  }
  return rows;
}

/** A single new identity can corroborate two independent field matches on a
 * complete, linked creation feed. An unrelated new row is never a mismatch. */
function newIdentity(before: Row[] | undefined, after: Row[]): string | undefined {
  if (!before || after.length !== before.length + 1) return;
  const ids = new Set(before.map((r) => r.id));
  if (ids.has(undefined) || ids.size !== before.length) return;
  let added: string | undefined;
  for (const { id } of after) {
    if (!id) return;
    if (!ids.delete(id)) {
      if (added) return;
      added = id;
    }
  }
  return !ids.size ? added : undefined;
}

function corroborated(checks: Check[], rules: FieldRule[]): boolean {
  const confirmed = rules.filter(
    (r, i) =>
      checks[i] === 'equal' &&
      r.canonical.length >= 3 &&
      !['boolean', 'choice', 'number', 'date', 'postal'].includes(r.field.kind),
  );
  return new Set(confirmed.map((r) => r.canonical)).size >= 2;
}

interface Candidate extends RowCheck {
  id?: string;
  basis: Basis;
}

function conclude(sample: ReadSample, rules: FieldRule[], rows: Candidate[], enumerable: boolean): Match {
  const basis = rows.reduce<Basis>((b, r) => (strength[r.basis] > strength[b] ? r.basis : b), 'none');
  const result = noEvidence(rules, 'insufficient', enumerable);
  result.basis = basis;
  result.count = rows.length;
  result.unobserved = [];
  for (const [i, rule] of rules.entries()) {
    const state = rows.some((r) => r.checks[i] === 'different')
      ? 'different'
      : rows.every((r) => r.checks[i] === 'equal')
        ? 'equal'
        : 'unobserved';
    result[state].push(rule.field.key);
  }
  if (result.count > 1) result.finding = 'multiple';
  else if (result.different.length) result.finding = 'different';
  else if (!result.unobserved.length) result.finding = 'match';
  const coverage = 1 - result.unobserved.length / rules.length;
  result.score = strength[basis] + (sample.linked ? 6 : 0) + (enumerable ? 7 : 0) + Math.round(12 * coverage);
  if (result.finding === 'insufficient') result.score = Math.min(result.score, 55);
  return result;
}

/**
 * Compare a *read* with a generated intent. The caller must establish that
 * this was an independent read, not a POST response or a success toast.
 * A detail match validates content only. An unseen row is just an observation;
 * only the caller knows whether the read window was conclusive.
 */
export function matchSample(sample: ReadSample, options: MatchOptions): Match {
  const { fields, edit = false } = options;
  if (
    !fields.length ||
    fields.length > 64 ||
    fields.some(
      (f) =>
        f.value.length > 16384 ||
        f.aliases.length > 256 ||
        (f.displayValues?.length ?? 0) > 32 ||
        f.displayValues?.some((v) => v.length > 4096),
    ) ||
    new Set(fields.map((f) => f.key)).size !== fields.length
  ) {
    return noEvidence([], 'insufficient', false);
  }
  const rules = fields.map(ruleFor);
  const unknown = () => noEvidence(rules, 'insufficient', false, sample.linked ? 12 : 0);
  if (ignoredPath(sample.hints)) return unknown();
  const enumerable = !sample.partial && sample.shape === 'collection';
  const rawToken = options.token.toLowerCase();
  const token =
    /^[a-z0-9]{6,96}$/.test(rawToken) && fields.some((f) => carries(f.value, rawToken)) ? rawToken : '';
  const before =
    options.before?.source === sample.source &&
    options.before.key === sample.key &&
    options.before.shape === sample.shape
      ? options.before
      : undefined;
  const limits = readContext(rules, sample.source === 'html');
  const prior = before && parseRows(before, limits);
  const current = parseRows(sample, limits);
  if (!current || (before && !prior)) return unknown();

  const html = sample.source === 'html';
  const replies = new Set(sample.linked ? options.responseIds?.slice(0, 256) : []);
  const newId =
    !edit && sample.linked && enumerable && !before?.partial ? newIdentity(prior, current) : undefined;
  const otherMarkers = rules.filter((r) => r.distinctive && !carries(r.field.value, token));
  const anchors = rules.filter((r) => r.distinctive || carries(r.field.value, token));
  const exactMarker = markerProbe(otherMarkers, html);
  function hasMarker(row: Row) {
    const { text, cells } = row;
    if (carries(text, token) || cells.some((cell) => carries(cell.value, token))) return true;
    if (!otherMarkers.length) return false;
    if (cells.some((cell) => exactMarker(cell.value))) return true;
    if (!text) return false;
    return html ? otherMarkers.some((rule) => displayedValue(rule, text)) : exactMarker(text);
  }
  function searchable(row: Row): boolean {
    // A common field (e.g. city) is not enough to look for an absent marker.
    // A linked reply ID supplies another way to identify a projected row.
    const observable = row.id && replies.size ? rules : anchors;
    return observable.length > 0 && comparable(row, observable);
  }

  // Preserve multiplicity when the source does not expose row IDs. Subtract
  // occurrences already visible before creation to avoid reusing an old hit.
  const preexisting = new Map<string, string | null>();
  const priorMultiplicity = new Map<string, number>();
  const priorIdentified = new Set<string>();
  const priorOpaque = new Map<string, number>();
  const hasAnonymous = current.some((row) => !row.id);
  for (const row of prior ?? []) {
    if (row.id) {
      // Creation only needs the old identities. In edit mode retain one
      // signature per ID, or null when the baseline contradicts itself.
      const signature = edit ? checkRow(row, rules, html, token).signature : null;
      const old = preexisting.get(row.id);
      preexisting.set(row.id, old === undefined || old === signature ? signature : null);
      if (!edit && hasAnonymous && hasMarker(row))
        priorIdentified.add(checkRow(row, rules, html, token).signature);
    } else if (hasMarker(row)) {
      const { signature } = checkRow(row, rules, html, token);
      priorMultiplicity.set(signature, (priorMultiplicity.get(signature) ?? 0) + 1);
    } else if (!edit && enumerable && hasAnonymous && !searchable(row)) {
      const fingerprint = projection(row);
      priorOpaque.set(fingerprint, (priorOpaque.get(fingerprint) ?? 0) + 1);
    }
  }

  const attributed: Candidate[] = [];
  const byId = new Map<string, Candidate>();
  const withoutMarker = new Set<string>();
  let inconclusive = false;
  let hiddenCandidate = false;
  for (const row of current) {
    const id = row.id;
    const reply = !!id && replies.has(id);
    const marker = hasMarker(row);
    if (!marker && !reply && (!id || id !== newId)) {
      if (id) withoutMarker.add(id);
      if (enumerable && !hiddenCandidate && (edit || !id || !preexisting.has(id)) && !searchable(row)) {
        const fingerprint = !id && priorOpaque.size ? projection(row) : '';
        const old = priorOpaque.get(fingerprint) ?? 0;
        if (old) priorOpaque.set(fingerprint, old - 1);
        else hiddenCandidate = true;
      }
      continue;
    }
    if (!edit && id && preexisting.has(id)) {
      inconclusive = true;
      continue;
    }
    const check = checkRow(row, rules, html, token);
    if (edit && id && preexisting.has(id)) {
      const signature = preexisting.get(id);
      if (signature === null) return unknown();
      if (signature === check.signature && !check.checks.includes('different')) {
        withoutMarker.add(id);
        inconclusive = true;
        continue;
      }
    }
    const priorCount = priorMultiplicity.get(check.signature) ?? 0;
    if (!id && priorCount > 0) {
      priorMultiplicity.set(check.signature, priorCount - 1);
      inconclusive = true;
      continue;
    }
    const basis: Basis = check.marker
      ? 'token'
      : check.distinctive
        ? 'distinctive-value'
        : reply
          ? 'response-id'
          : id && id === newId && corroborated(check.checks, rules)
            ? 'new-identity'
            : 'none';
    if (basis === 'none' || check.checks.every((c) => c === 'unobserved')) {
      // Hidden values, technical metadata, stale rows, and rows only sharing
      // an ID without a visible field cannot establish a successful write.
      inconclusive = true;
      if (marker || reply || !searchable(row)) hiddenCandidate = true;
      continue;
    }
    // An ID appearing or disappearing from the same view can be a projection
    // change. It is not a new entity unless we can track identities on both sides.
    if (!edit && (id ? priorMultiplicity.has(check.signature) : priorIdentified.has(check.signature)))
      return unknown();
    const candidate: Candidate = { ...check, id, basis };
    if (id) {
      const other = byId.get(id);
      if (other) {
        if (other.signature !== check.signature) return unknown();
        continue;
      }
      byId.set(id, candidate);
    }
    attributed.push(candidate);
  }

  if (attributed.length) {
    // Mixed identified and anonymous copies could describe the same entity.
    if (
      byId.size &&
      (byId.size !== attributed.length || attributed.some((row) => row.id && withoutMarker.has(row.id)))
    )
      return unknown();
    if (!edit && !byId.size && [...priorMultiplicity.values()].some((n) => n > 0)) return unknown();
    // Disjoint anonymous fragments can be pieces of one card. Never combine
    // them into a complete result or count them as independent duplicates.
    if (
      !byId.size &&
      attributed.length > 1 &&
      !rules.some((_, i) => attributed.every((row) => row.checks[i] !== 'unobserved'))
    )
      return unknown();
    const result = conclude(sample, rules, attributed, enumerable && !hiddenCandidate);
    if (options.trackSnapshot) {
      const fingerprint = (raw: string) =>
        createHash('sha256').update(options.token).update('\0').update(raw).digest('hex');
      const ids = byId.size === attributed.length ? [...byId.keys()].map(fingerprint).sort() : [];
      const projection = attributed.map((a) => fingerprint(a.signature)).sort();
      options.trackSnapshot(ids, fingerprint(JSON.stringify(projection)));
    }
    if (options.trackIdentities && byId.size === attributed.length) {
      // Primary keys sometimes contain the submitted email, phone or URL.
      // Only copy ordinary identifiers, in stable order, into the observer.
      const ids = [...byId.keys()].sort();
      if (
        ids.every(
          (id) =>
            /^[\w.:+/-]+={0,2}$/.test(id) &&
            !id.includes('://') &&
            !rules.some((rule) => rule.distinctive && rule.canonical === id),
        )
      ) {
        options.trackIdentities(ids);
      }
    }
    return result;
  }
  if (inconclusive) return unknown();
  if (!sample.linked) return noEvidence(rules, 'unrelated', enumerable);
  if (!enumerable || hiddenCandidate || (current.length && !current.some(searchable))) return unknown();
  return noEvidence(rules, 'unseen', true, 25);
}
