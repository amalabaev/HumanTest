'use strict';

// Independent evidence reader. It deliberately imports neither the applications
// nor their storage code. Its only inputs are the frozen expectations and archives.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const digest = '6167554c08dde11730410d01f2da2b429f384faa0adcaf1f56cabeafa3c8bb8e';
const bytes = fs.readFileSync(path.join(__dirname, 'oracle.json'));
assert.equal(createHash('sha256').update(bytes).digest('hex'), digest, 'Frozen expectation file has changed');
const oracle = JSON.parse(bytes);
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const lines = (file) =>
  fs
    .readFileSync(file, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));

function planFor(code, gesture) {
  const item = oracle.cases[code];
  assert(item, 'Unknown case');
  const index = oracle.gestures.indexOf(gesture);
  assert(index >= 0, 'Unknown input gesture');
  const name = item.outcome[index];
  return { name, keys: item.fields, ...oracle.outcomes[name] };
}

function diff(before, after) {
  const old = new Map(before.map((row) => [row.id, row]));
  const now = new Map(after.map((row) => [row.id, row]));
  return {
    added: after.filter((row) => !old.has(row.id)),
    updated: after.filter((row) => old.has(row.id) && !isDeepStrictEqual(old.get(row.id), row)),
    removed: before.filter((row) => !now.has(row.id)),
  };
}

function expectedFields(plan, sample) {
  const expected = { ...sample.fields };
  const [a, b] = plan.keys;
  if (plan.fieldMap === 'second_empty') expected[b] = '';
  if (plan.fieldMap === 'exchange_first_second') [expected[a], expected[b]] = [expected[b], expected[a]];
  if (plan.fieldMap === 'second_first_input_value') expected[b] = sample.first[b];
  return expected;
}

function analyze(code, sample, segment, initialDisk, initialRows, witness = []) {
  const writes = segment.filter((e) => e.kind === 'write');
  const before = writes[0]?.before ?? initialRows;
  const after = writes.at(-1)?.after ?? before;
  const disk = writes.at(-1)?.disk ?? initialDisk;
  const delta = diff(before, after);
  const diskDelta = diff(initialDisk, disk);
  const affected = [...delta.added, ...delta.updated];
  const persisted = [...diskDelta.added, ...diskDelta.updated];
  const statuses = writes.map((e) => e.status);
  const plan = planFor(code, sample.gesture);
  const intended = sample.fields;
  const compare = (row) =>
    Object.fromEntries(
      plan.keys.map((key) => [
        key,
        !Object.hasOwn(row, key) ? 'hidden' : row[key] === intended[key] ? 'equal' : 'different',
      ]),
    );
  const exact = (row) => plan.keys.every((key) => row[key] === intended[key]);
  const matches = after.filter(exact);
  const retained =
    affected.length > 0 && affected.every((row) => disk.some((item) => isDeepStrictEqual(item, row)));
  const canInspect = (e) =>
    e.kind === 'collection' || e.kind === 'detail' || (e.kind === 'home' && e.rows.length > 0);
  const lastSeq = writes.at(-1)?.seq ?? segment.find((e) => e.kind === 'gesture')?.seq ?? Infinity;
  const reads = segment.filter((e) => e.seq > lastSeq && e.status === 200 && canInspect(e));
  const shown = reads.flatMap((e) => e.rows.filter((row) => affected.some((item) => item.id === row.id)));
  const collections = reads.filter((e) => e.kind !== 'detail');
  const displayed = shown.map(compare);
  const fields = affected.map(compare);
  const transmitted = writes.map((write) => Object.values(compare(write.fields || {})));
  const expected = expectedFields(plan, sample);
  const inputCounts = plan.keys
    .filter((key) => Object.hasOwn(sample.counts, key))
    .map((key) => sample.counts[key]);
  const partialTyping = sample.gesture === 'type' && inputCounts.some((n) => n <= 1);
  const firstInputWasFull = plan.name === 'FIRST' && sample.first[plan.keys[1]] === intended[plan.keys[1]];
  const publicReads = reads.map((read) => ({
    seq: read.seq,
    collection: read.kind !== 'detail',
    format: read.format || 'html',
    states: read.rows
      .filter((row) => affected.some((item) => item.id === row.id))
      .map((row) => Object.values(compare(row))),
    matches: read.rows.filter(exact).length,
  }));
  // These snapshots come from a separate connection immediately before
  // each actual engine read. Keep them distinct from HTTP observations.
  const databaseReads=witness.filter(read=>read.afterSeq>=lastSeq).map(read=>({
    seq:'sql-'+read.read,collection:true,format:'sqlite',
    states:read.rows.filter(row=>affected.some(item=>item.id===row.id))
      .map(row=>Object.values(compare(row))),
    matches:read.rows.filter(exact).length,
  }));
  const deviations = [];
  if (writes.length !== plan.requests) deviations.push('request-count');
  if (statuses.some((status) => !plan.status.includes(status))) deviations.push('status');
  if (delta.added.length !== plan.added) deviations.push('insert-count');
  if (delta.updated.length !== plan.updated) deviations.push('update-count');
  if (delta.removed.length) deviations.push('deletion');
  if (affected.some((row) => plan.keys.some((key) => row[key] !== expected[key])))
    deviations.push('stored-values');
  if (!plan.durable && (persisted.length || diskDelta.removed.length))
    deviations.push('unexpected-disk-change');
  if (plan.durable && !retained) deviations.push('absent-on-disk');
  if (!sample.trusted) deviations.push('untrusted-activation');
  if (plan.keys.some((key) => !intended[key])) deviations.push('empty-field');
  if (Object.values(sample.fields).length !== plan.keys.length) deviations.push('intent-field-count');
  let actual;
  if (delta.removed.length) actual = 'removed';
  else if (delta.updated.length) actual = 'replacement';
  else if (delta.added.length > 1) actual = 'duplicate';
  else if (delta.added.length === 0) actual = writes.length ? 'no-row' : 'no-write';
  else if (!exact(delta.added[0])) actual = 'wrong-value';
  else actual = retained ? 'created' : 'temporary';
  return {
    gesture: sample.gesture,
    plan: plan.name,
    actual,
    deviations,
    view: sample.view,
    inputCounts,
    partialTyping,
    firstInputWasFull,
    publicReads,
    database:{
      publicReads:databaseReads,
      readCollections:databaseReads.length,
      fullCollection:databaseReads.some(r=>r.matches>0&&r.states.some(s=>s.every(v=>v==='equal'))),
      readMaxCount:Math.max(0,...databaseReads.map(r=>r.states.length)),
      readMaxMatching:Math.max(0,...databaseReads.map(r=>r.matches)),
      availableMismatch:databaseReads.some(r=>r.states.some(s=>s.includes('different'))),
      availablePartial:databaseReads.some(r=>r.states.some(s=>s.includes('hidden'))),
    },
    transmitted,
    requests: writes.length,
    statuses,
    inserted: delta.added.length,
    updated: delta.updated.length,
    deleted: delta.removed.length,
    matches: matches.length,
    retained,
    fields,
    availableReads: reads.length,
    availableFull: displayed.some((row) => Object.values(row).every((s) => s === 'equal')),
    availableMismatch: displayed.some((row) => Object.values(row).includes('different')),
    availablePartial: displayed.some((row) => Object.values(row).includes('hidden')),
    readMaxCount: Math.max(
      0,
      ...reads.map((read) => read.rows.filter((row) => affected.some((item) => item.id === row.id)).length),
    ),
    readMaxMatching: Math.max(0, ...reads.map((read) => read.rows.filter(exact).length)),
    readCollections: collections.length,
    fullCollection: collections.some((read) =>
      read.rows.some((row) => exact(row) && affected.some((item) => item.id === row.id)),
    ),
    totalFields: plan.keys.length,
    ids: affected.map((row) => row.id),
    eventSeq: segment.filter((e) => e.kind === 'gesture' || e.kind === 'write').map((e) => e.seq),
  };
}

function inspect(root, code) {
  assert(Object.hasOwn(oracle.cases, code), 'Code inconnu');
  const folder = path.join(root, 'records', code);
  const file = (name) => path.join(folder, name);
  const meta = json(file('instance.json'));
  assert.equal(meta.code, code);
  assert.equal(meta.state, 'closed', 'Wait for close() before comparison');
  assert.equal(meta.protocol, oracle.protocol);
  const events = lines(file('active.jsonl'));
  const coldEvents = lines(file('cold.jsonl'));
  const warm = json(file('active.json'));
  const cold = json(file('cold.json'));
  const reread = json(file('reread.json'));
  assert.equal(meta.pid, warm.pid);
  assert.equal(meta.restartedPid, cold.pid);
  assert.equal(cold.pid, reread.pid);
  assert.notEqual(warm.pid, cold.pid, 'Service process was not restarted');
  assert.equal(reread.read.status, 200);
  assert.deepEqual(warm.disk, cold.disk, 'Disk state changed on restart');
  assert.deepEqual(cold.rows, cold.disk, 'Cold service does not reflect disk state');
  assert.deepEqual(events.at(-1).rows, warm.rows);
  assert.deepEqual(coldEvents.at(-1).rows, cold.rows);
  assert.equal(events[0].code, meta.code);
  assert.equal(coldEvents[0].code, meta.code);
  assert.equal(events.filter((event) => event.kind === 'fault').length, 0, 'Service fault');
  assert.equal(coldEvents.filter((event) => event.kind === 'fault').length, 0, 'Cold service fault');
  assert.equal(events[0].kind, 'start');
  assert.equal(events.at(-1).kind, 'stop');
  assert.equal(coldEvents[0].kind, 'start');
  assert.equal(coldEvents.at(-1).kind, 'stop');
  assert.deepEqual(events[0].rows, events[0].disk);
  assert.deepEqual(coldEvents[0].rows, cold.rows);
  let previousRows = events[0].rows;
  for (const write of events.filter((event) => event.kind === 'write')) {
    assert.deepEqual(write.before, previousRows, 'Missing or inconsistent write trace');
    previousRows = write.after;
  }
  assert.deepEqual(previousRows, warm.rows);
  const databaseFile = fs.existsSync(file('records.test.sqlite')) ? 'records.test.sqlite' : 'records.sqlite';
  const sqlite = new DatabaseSync(file(databaseFile), { readOnly: true });
  try {
    assert.equal(sqlite.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    const rows = sqlite
      .prepare('SELECT * FROM records ORDER BY id')
      .all()
      .map((row) => ({ ...row }));
    assert.deepEqual(rows, cold.rows, 'Database differs from restarted service');
  } finally {
    sqlite.close();
  }

  const observations = events.filter((e) => e.kind === 'gesture');
  const witness = fs.existsSync(file('sqlite-reads.jsonl')) ? lines(file('sqlite-reads.jsonl')) : [];
  for(const sample of witness){
    const atTime=events.filter(e=>e.seq<=sample.afterSeq&&e.kind==='write').at(-1)?.disk??events[0].disk;
    assert.deepEqual(sample.rows,atTime,'Read-only SQLite witness differs from persisted write trace');
  }
  const homes = new Map(events.filter((e) => e.kind === 'home').map((e) => [String(e.view), e.seq]));
  const startOf = (e, previous) =>
    !e ? Infinity : previous?.sample.view === e.sample.view ? e.seq : (homes.get(e.sample.view) ?? e.seq);
  const units = observations.map((e, index) => {
    const firstSeq = startOf(e, observations[index - 1]);
    const end = startOf(observations[index + 1], e);
    const segment = events.filter((item) => item.seq >= firstSeq && item.seq < end);
    const previous = events.filter((item) => item.seq < firstSeq && item.kind === 'write').at(-1);
    const result = analyze(
      meta.code,
      e.sample,
      segment,
      previous?.disk ?? events[0].disk,
      previous?.after ?? events[0].rows,
      witness.filter(read=>read.afterSeq>=firstSeq&&read.afterSeq<end),
    );
    return {
      ...result,
      survivedAtEnd:
        result.ids.length > 0 &&
        result.ids.every((id) => {
          const latest = segment
            .filter((row) => row.kind === 'write')
            .at(-1)
            ?.after.find((row) => row.id === id);
          return cold.rows.some((row) => isDeepStrictEqual(row, latest));
        }),
    };
  });
  const assigned = new Set(units.flatMap((unit) => unit.eventSeq));
  const unmatchedWrites = events.filter((e) => e.kind === 'write' && !assigned.has(e.seq)).map((e) => e.seq);
  const coldRead = coldEvents.find((e) => e.kind === 'collection');
  assert(coldRead && coldRead.status === 200, 'No successful cold collection response');
  const plan = planFor(code, 'click');
  const columns = plan.read === 'first_only' ? plan.keys.slice(0, 1) : plan.keys;
  const projected = cold.rows
    .map((row) => Object.fromEntries(['id', ...columns].map((key) => [key, row[key]])))
    .reverse();
  assert.deepEqual(coldRead.rows, projected, 'Cold collection differs from SQLite');
  if (reread.read.contentType.startsWith('application/json')) {
    assert.deepEqual(JSON.parse(reread.read.body), coldRead.rows);
  } else {
    const hrefs = [...reread.read.body.matchAll(/<a href="\/[a-z]+\/(\d+)">/g)].map((m) => Number(m[1]));
    assert.deepEqual(
      hrefs,
      coldRead.rows.map((r) => r.id),
      'Cold HTML record list differs from storage',
    );
    for (const row of projected)
      for (const key of columns) {
        const escaped = row[key]
          .replaceAll('&', '&amp;')
          .replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;')
          .replaceAll("'", '&#39;');
        assert(reread.read.body.includes(escaped), 'Valeur absente de la collection HTML après redémarrage');
      }
  }
  return { meta, events, warm, cold, reread, units, unmatchedWrites };
}

module.exports = { oracle, digest, planFor, diff, inspect };
