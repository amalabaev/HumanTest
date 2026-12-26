import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { buildRecheckSummary, buildSummary } from '../../src/cli/summary';
import type { ReviewResult } from '../../src/review/types';
import { local } from '../helpers/local';
import { directory, localInstallation } from '../helpers/mcp-local';

const gestures = ['click', 'type', 'enter-button', 'enter-field'];
const controls = ['/api/people', '/api/contacts', 'add-person', 'save-person', 'Add person', 'Save person'];

test(
  'local MCP plans cannot grant write permission, change target or outlive the inspected form',
  { timeout: 60_000 },
  async (t) => {
    const install = await localInstallation(t);
    const app = await directory(install.project);
    try {
      const reader = await install.connect('auto');
      const plan = await reader.call('plan_form_check');
      assert.equal(plan.available, true);
      assert.equal(plan.canWrite, false);
      assert.equal(plan.canReadSqlite, false);
      assert.deepEqual(plan.fields, ['name', 'email', 'city']);
      assert.deepEqual(plan.gestures, gestures);
      assert.equal(plan.attempts, 8);
      const { planId } = plan;
      assert.ok(typeof planId === 'string');
      assert.match(planId, /^plan_[0-9a-f]{32}$/);
      assert.ok(app.requests.some((r) => r.method === 'GET' && r.path === '/'));
      assert.equal(app.writes.length, 0);
      assert.equal((await reader.call('start_form_check', { planId }, true)).code, 'writes-disabled');
      await reader.invalid('start_form_check', {
        planId,
        allowTestData: true,
        'private-test-key': 'private-test-input',
      });
      await reader.close();

      const elsewhere = await install.connect('legacy', '--allow-test-data', '--url', app.origin + '/other');
      const rejected = await elsewhere.call('start_form_check', { planId }, true);
      assert.ok(rejected.code === 'scope-changed' || rejected.code === 'unknown-plan');
      assert.ok(!app.requests.some((r) => r.path === '/other'));
      await elsewhere.close();
      app.changeForm('field');
      const writer = await install.connect('auto', '--allow-test-data');
      assert.equal((await writer.call('start_form_check', { planId }, true)).code, 'plan-changed');
      await writer.close();
      assert.ok(app.requests.every((r) => r.method === 'GET'));
      assert.equal(app.rows().length, 1);
      await install.assertPrivate([
        app.origin,
        'private-test-input',
        'private-test-key',
        'initial@example.test',
      ]);
    } finally {
      await app.close();
    }
  },
);

test(
  'local MCP rejects a different form action or submit button even when the fields match',
  { timeout: 90_000 },
  async (t) => {
    const install = await localInstallation(t);
    const app = await directory(install.project);
    try {
      const writer = await install.connect('auto', '--allow-test-data');
      for (const change of ['form-action', 'button-action', 'button-name', 'button-text'] as const) {
        app.changeForm('original');
        const plan = await writer.call('plan_form_check');
        assert.equal(plan.available, true);
        app.changeForm(change);
        // Each variant remains eligible on its own. Only the previous plan is stale.
        const current = await writer.call('plan_form_check');
        assert.equal(current.available, true, change);
        assert.deepEqual(current.fields, plan.fields, change);
        assert.deepEqual(current.gestures, plan.gestures, change);
        assert.equal(current.readCandidates, plan.readCandidates, change);
        const refusal = await writer.call('start_form_check', { planId: plan.planId }, true);
        assert.equal(refusal.code, 'plan-changed', change);
        assert.ok(
          app.requests.every((r) => r.method === 'GET'),
          change,
        );
        assert.equal(app.rows().length, 1, change);
      }
      await writer.close();
      await install.assertPrivate([app.origin, ...controls]);
    } finally {
      await app.close();
    }
  },
);

for (const [timing, expected, change] of [
  ['after both previews', 0, 'form-action'],
  ['during the first input', 0, 'on-input'],
  ['after the first write', 1, 'form-action'],
] as const)
  test('local MCP stops when the action changes ' + timing, { timeout: 130_000 }, async (t) => {
    const install = await localInstallation(t);
    // A transient change on just the third visit must stop later attempts too.
    const app = await directory(install.project, (visit, written) => {
      const switched = expected === 0 ? visit === 3 : written > 0;
      return switched ? change : 'original';
    });
    try {
      const writer = await install.connect('legacy', '--allow-test-data');
      const { planId } = await writer.call('plan_form_check');
      const { runId } = await writer.call('start_form_check', { planId });
      assert.ok(typeof runId === 'string');
      const result = await writer.completed(runId);
      const summary = result.summary as ReturnType<typeof buildSummary>;
      assert.deepEqual(app.visits.slice(0, 2), ['original', 'original']);
      assert.ok(app.visits.includes(change));
      assert.deepEqual(
        app.requests.filter((r) => r.method !== 'GET'),
        expected ? [{ method: 'POST', path: '/api/people' }] : [],
      );
      assert.equal(app.rows().length, expected + 1);
      assert.equal(summary.status, 'partial');
      assert.equal(summary.requested, 8);
      assert.equal(summary.attempts, expected);
      assert.equal(summary.gestures.length, 1);
      const click = summary.gestures[0];
      const stopped = 'groups' in click ? click.groups.at(-1) : click;
      assert.ok(stopped?.reasons?.includes('changed-form'));
      assert.equal(stopped?.outcome, 'skipped');
      assert.equal(stopped?.submissions, 0);
      assert.equal(stopped?.writes, 0);
      await writer.close();
      await install.assertPrivate(
        [app.origin, ...controls, ...app.writes.flatMap((w) => [w.email, w.name, w.city])],
        1,
      );
    } finally {
      await app.close();
    }
  });

test(
  'two local MCP clients submit a plan once and recover failed writes on a later SQLite read',
  { timeout: 180_000 },
  async (t) => {
    const install = await localInstallation(t);
    const app = await directory(install.project);
    const posts = () => app.requests.filter((r) => r.method === 'POST').length;
    try {
      const modern = await install.connect('auto', '--allow-test-data');
      const legacy = await install.connect('legacy', '--allow-test-data');
      const plan = await modern.call('plan_form_check');
      assert.equal(plan.available, true);
      assert.equal(plan.canWrite, true);
      assert.equal(plan.canReadSqlite, false);
      assert.equal(posts(), 0);
      const { planId } = plan;
      assert.ok(typeof planId === 'string');
      assert.match(planId, /^plan_[0-9a-f]{32}$/);

      // Competing processes share private state but no memory or MCP session.
      const starts = await Promise.all([
        modern.call('start_form_check', { planId }),
        legacy.call('start_form_check', { planId }),
      ]);
      const { runId } = starts[0];
      assert.ok(typeof runId === 'string');
      assert.match(runId, /^run_[0-9a-f]{32}$/);
      for (const start of starts) {
        assert.equal(start.runId, runId);
        assert.ok(start.status === 'running' || start.status === 'completed');
      }
      // Neither client stays connected to keep the campaign alive.
      await Promise.all([modern.close(), legacy.close()]);
      const reconnect = await install.connect('legacy', '--allow-test-data');
      const resumed = await reconnect.call('start_form_check', { planId });
      assert.equal(resumed.runId, runId);
      assert.ok(
        resumed.status === 'running' || resumed.status === 'completed',
        'Unexpected status after reconnect: ' + resumed.status,
      );
      const result = await reconnect.completed(runId);
      const summary = result.summary as ReturnType<typeof buildSummary>;
      assert.equal(summary.schema, 'humantest/summary-v1');
      assert.equal(summary.attempts, 8);
      assert.equal(summary.checkpoints, 6);
      assert.equal(summary.lookupMarkers, 8);
      const review = result.review as Pick<ReviewResult, 'after' | 'concerns' | 'decision'>;
      assert.equal(review.decision, 'issue');
      assert.equal(review.after.retryRisks, 2);
      assert.ok(review.concerns.includes('request-failed'));
      assert.ok(review.concerns.includes('unverified-fields'));

      // Independent observations by the fixture, including the two HTTP 500s.
      assert.equal(posts(), 8);
      assert.deepEqual(
        app.writes.map((w) => w.gesture),
        gestures.flatMap((g) => [g, g]),
      );
      const rows = app.rows();
      assert.equal(rows.length, 9);
      for (const [i, write] of app.writes.entries()) {
        assert.equal(rows[i + 1].email, write.email);
        assert.equal(rows[i + 1].city === write.city, write.gesture !== 'type');
      }
      const repeated = await reconnect.call('start_form_check', { planId });
      assert.equal(repeated.runId, runId);
      assert.equal(repeated.status, 'completed');
      assert.equal(
        (await reconnect.call('recheck_records', { runId, sqlite: true }, true)).code,
        'sqlite-disabled',
      );
      await reconnect.close();

      // A new process may read the result offline. Even with SQLite authorized,
      // choosing it for a particular readback must be explicit.
      const reader = await install.connect('auto', '--allow-test-sqlite');
      const requests = app.requests.length;
      assert.deepEqual((await reader.call('get_check_result', { runId })).summary, summary);
      assert.equal(app.requests.length, requests);
      const web = await reader.call('recheck_records', { runId });
      assert.equal(web.sqlite, false);
      const partial = web.summary as ReturnType<typeof buildRecheckSummary>;
      assert.equal(partial.schema, 'humantest/recheck-summary-v1');
      assert.equal(partial.status, 'partial');
      assert.equal(partial.partialRecords, 6);
      assert.equal(partial.unavailable, 2);
      assert.ok(partial.groups.every((group) => group.source === 'rest'));
      assert.equal(posts(), 8);
      const later = await reader.call('recheck_records', { runId, sqlite: true });
      assert.equal(later.sqlite, true);
      const checked = later.summary as ReturnType<typeof buildRecheckSummary>;
      assert.equal(checked.schema, 'humantest/recheck-summary-v1');
      assert.equal(checked.lookup, true);
      assert.equal(checked.status, 'issues');
      assert.equal(checked.visible, 8);
      assert.equal(checked.found, 6);
      assert.ok(checked.groups.every((group) => group.source === 'sqlite'));
      const altered = checked.groups.find((group) => group.gesture === 'type');
      assert.equal(altered?.outcome, 'changed');
      assert.deepEqual(altered?.read?.different, ['city']);
      assert.deepEqual(altered?.attempts, [1, 2]);
      const recovered = checked.groups.find((group) => group.gesture === 'enter-button');
      assert.equal(recovered?.prior, 'inconclusive');
      assert.equal(recovered?.outcome, 'found');
      assert.deepEqual(recovered?.attempts, [1, 2]);

      // Changing Playwright discovery alone must not redirect a live recheck.
      const moved = await local(() => {});
      try {
        await app.chooseOrigin(moved.origin);
        assert.equal((await reader.call('recheck_records', { runId }, true)).code, 'scope-changed');
        assert.equal(moved.requests.length, 0);
      } finally {
        await moved.close();
      }
      await reader.close();
      assert.equal(posts(), 8);
      assert.deepEqual(app.rows(), rows);
      await install.assertPrivate(
        [
          app.origin,
          moved.origin,
          ...controls,
          'people.test.sqlite',
          'initial@example.test',
          ...app.writes.flatMap((w) => [w.email, w.name, w.city]),
        ],
        1,
      );
    } finally {
      await app.close();
    }
  },
);
