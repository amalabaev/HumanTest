import { test, before, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, type Browser } from 'playwright';
import { audit, buildReport } from '../../src/runner/run';
import { recheck } from '../../src/runner/recheck';
import { buildSummary, buildRecheckSummary } from '../../src/cli/summary';
import { optionsFor } from '../../src/core/rules';
import { makeCheckpoint, decodeCheckpoint, type CheckpointProbe } from '../../src/core/checkpoint';
import { local, json, html, basicForm, submitJS } from '../helpers/local';

let browser: Browser;
before(async () => {
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
});

type Mode = 'wrong' | 'twice' | 'later' | 'limited' | 'ok' | 'short';
type Row = { id: number; title: string; city: string };
async function runModes(t: TestContext, modes: Mode[]) {
  const sent: Row[] = [];
  const rows: Row[] = [];
  const hidden = new Set<number>();
  let truncated = false;
  const app = await local((req, res, url, body) => {
    if (url.pathname === '/')
      return html(
        res,
        basicForm(
          submitJS(
            'await fetch("/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(row)})',
          ),
        ),
      );
    if (url.pathname !== '/items') return;
    if (req.method === 'POST') {
      const index = sent.length;
      const row: Row = { id: index + 1, ...JSON.parse(body) };
      sent.push(row);
      const mode = modes[index];
      if (mode === 'limited') truncated = true;
      if (mode === 'wrong') rows.push({ ...row, city: 'Dijon' });
      if (mode === 'ok' || mode === 'twice') rows.push({ ...row });
      if (mode === 'short') {
        rows.push({ ...row });
        hidden.add(row.id);
      }
      if (mode === 'twice') rows.push({ ...row, id: 1000 + index });
      res.writeHead(204);
      res.end();
      return;
    }
    if (truncated) res.setHeader('content-range', '0-0/8');
    json(
      res,
      rows.map((r) => (hidden.has(r.id) ? { id: r.id, title: r.title } : r)),
    );
  });
  t.after(() => app.close());
  const probes: CheckpointProbe[] = [];
  const opts = optionsFor(app.origin, {
    gestures: ['click'],
    repetitions: modes.length,
    observationMs: 920,
    settleMs: 190,
    fullWindow: true,
    capture: (p) => probes.push(p),
  });
  const start = Date.now();
  const run = await audit(browser, opts);
  const report = buildReport(browser, [run], opts, 'fr', start);
  const summary = buildSummary(report, probes.length);
  const cp = decodeCheckpoint(
    JSON.stringify(makeCheckpoint(app.origin, report.generatedAt, modes.length, probes)),
  );
  const later = async () => recheck(browser, opts, cp, 'fr');
  assert.equal(sent.length, modes.length);
  return { run, cp, sent, rows, later, summary, hidden };
}

test('revisit partially visible records while keeping unretrieved fields open', async (t) => {
  const { run, cp, sent, rows, later, summary, hidden } = await runModes(t, ['short', 'ok', 'short']);
  const message = JSON.stringify(run);
  assert.equal(cp.probes.length, 3, message);
  assert.deepEqual(
    cp.probes.map((p) => p.initial),
    ['observed', undefined, 'observed'],
  );
  assert.equal(summary.freshSession?.visible, 3);
  assert.equal(summary.freshSession?.found, 1);
  assert.equal(summary.freshSession?.partialRecords, 2);
  assert.equal(run.followUp?.status, 'partial');
  assert.equal(run.followUp?.results[0].reason, 'hidden-fields');
  assert.equal(run.followUp?.results[0].count, 1);
  assert.equal(run.followUp?.results[0].sameIdentity, true);
  assert.equal(run.followUp?.results[0].initialCount, 1);
  hidden.add(2);
  const shorter = await later();
  const compact = buildRecheckSummary(shorter);
  assert.equal(compact.partialRecords, 3);
  assert.equal(compact.visible, 3);
  assert.equal(compact.found, 0);
  assert.deepEqual(
    compact.groups.map((g) => g.attempts),
    [[1, 3], [2]],
  );
  assert.deepEqual(compact.groups[0].read?.hidden, ['city']);
  assert.equal(compact.groups[0].sameIdentity, true);
  assert.equal(compact.groups[0].initial, 'observed');
  assert.equal(compact.groups[1].initial, undefined);
  for (const probe of cp.probes) assert.ok(!JSON.stringify(compact).includes(probe.nonce));
  assert.ok(shorter.results.every((r) => r.outcome === 'unknown' && r.reason === 'hidden-fields'));
  assert.equal(shorter.status, 'partial');
  hidden.clear();
  const resolved = await later();
  assert.equal(resolved.status, 'pass');
  assert.ok(resolved.results.every((r) => r.outcome === 'found'));
  assert.equal(resolved.results[0].initial, 'observed');
  rows[0].city = 'Bruxelles';
  const wrong = await later();
  assert.equal(wrong.results[0].outcome, 'changed');
  assert.equal(wrong.status, 'issues');
  rows[0].id = 44;
  assert.equal((await later()).results[0].outcome, 'other-identity');
  rows.splice(0, 1);
  assert.equal((await later()).results[0].outcome, 'missing');
  assert.equal(sent.length, 3);
});

test('fresh read keeps mismatches, duplicates and delayed visibility, separated from initial findings', async (t) => {
  const { run, cp, sent, rows, later, summary } = await runModes(t, ['ok', 'wrong', 'twice', 'later']);
  const expected = ['found', 'changed', 'multiple', 'missing'];
  const diagnosis = JSON.stringify(run);
  assert.deepEqual(
    cp.probes.map((p) => p.initial),
    [undefined, 'wrong-value', 'duplicate', 'unseen'],
    diagnosis,
  );
  assert.deepEqual(
    cp.probes.map((p) => p.initialCount),
    [undefined, 1, 2, 0],
  );
  assert.deepEqual(
    cp.probes.map((p) => p.identities.length),
    [1, 1, 0, 0],
  );
  assert.equal(run.followUp?.status, 'issues');
  assert.deepEqual(
    run.followUp?.results.map((r) => r.outcome),
    expected,
    diagnosis,
  );
  assert.equal(summary.freshSession?.visible, 3);
  assert.equal(summary.freshSession?.found, 1);
  assert.equal(summary.freshSession?.unavailable, 0);
  assert.equal(summary.freshSession?.exceptions?.length, 3);
  assert.equal(summary.freshSession?.exceptions?.[1].initial, 'duplicate');
  assert.equal(summary.freshSession?.exceptions?.[2].initialCount, 0);
  const before = await later();
  assert.equal(before.status, 'issues');
  assert.deepEqual(
    before.results.map((r) => r.outcome),
    expected,
  );
  assert.equal(before.results[1].sameIdentity, true);
  assert.equal(before.results[1].fields.find((f) => f.kind === 'city')?.state, 'different');
  assert.equal(before.reads, 2);
  rows.splice(0, rows.length, ...sent.map((r) => ({ ...r })));
  const fixed = await later();
  assert.equal(fixed.status, 'pass');
  assert.deepEqual(
    fixed.results.map((r) => r.outcome),
    sent.map(() => 'found'),
  );
  assert.deepEqual(
    fixed.results.map((r) => r.initial),
    cp.probes.map((p) => p.initial),
  );
  assert.deepEqual(
    fixed.results.map((r) => r.sameIdentity),
    [true, true, undefined, undefined],
  );
  rows[1].id = 55;
  const replaced = await later();
  assert.equal(replaced.results[1].outcome, 'other-identity');
  rows.splice(1, 1);
  const lost = await later();
  assert.equal(lost.results[1].outcome, 'missing');
  assert.equal(lost.status, 'issues');
  for (const probe of cp.probes)
    assert.ok(!JSON.stringify([run, before, fixed, summary]).includes(probe.nonce));
  assert.equal(sent.length, 4);
  const duplicate = cp.probes[2];
  for (const edit of [
    { initialCount: 0 },
    { initialCount: 1 },
    { initialCount: 1001 },
    { initialCount: undefined },
    { initial: 'wrong-value' },
    { initial: 'unseen' },
    { initial: 'unknown' },
    { initial: undefined },
    { identities: cp.probes[1].identities },
    { initial: 'unseen', initialCount: 0, identities: cp.probes[1].identities },
    { initial: 'unseen', initialCount: 0, level: 'sqlite', origin: 'database', path: '' },
  ]) {
    assert.throws(() => decodeCheckpoint(JSON.stringify({ ...cp, probes: [{ ...duplicate, ...edit }] })), {
      code: 'bad-checkpoint',
    });
  }
});

test('the continued absence of an accepted but never observed write remains inconclusive', async (t) => {
  const { run, cp, sent, later, rows } = await runModes(t, ['ok', 'later']);
  assert.equal(cp.probes.length, 2, JSON.stringify(run));
  assert.equal(run.followUp?.status, 'partial');
  assert.equal(run.status, 'partial');
  const before = await later();
  assert.equal(before.status, 'partial');
  assert.equal(before.results[1].outcome, 'missing');
  assert.equal(before.results[1].initial, 'unseen');
  rows.push({ ...sent[1], city: 'Dijon' });
  const visible = await later();
  assert.equal(visible.status, 'issues');
  assert.equal(visible.results[1].outcome, 'changed');
  assert.equal(sent.length, 2);
});

test('two empty complete reads can be revisited, two truncated ones cannot', async (t) => {
  const empty = await runModes(t, ['later', 'later']);
  assert.equal(empty.cp.probes.length, 2, JSON.stringify(empty.run));
  assert.equal(empty.run.followUp?.status, 'partial');
  assert.equal((await empty.later()).status, 'partial');
  empty.rows.push(...empty.sent);
  assert.equal((await empty.later()).status, 'pass');
  const limited = await runModes(t, ['limited']);
  assert.equal(limited.cp.probes.length, 0, JSON.stringify(limited.run));
  assert.ok(!limited.run.followUp);
});
