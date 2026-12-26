import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import type { AuditReport } from '../../src/core/types';
import { renderHtml } from '../../src/report';

test('actual published Fluent UI and Inputmask pairs through HTTP, from URL to persisted record', async () => {
  const ht = require('../../skills/humantest/scripts/humantest.cjs');
  const { verify } = require('../../benchmarks/components/run.cjs');
  const browser = await chromium.launch();
  try {
    const { report }: { report: AuditReport } = await verify(browser, ht, true);
    assert.equal(report.runs.length, 4);
    assert.deepEqual(
      report.runs.map((r) => r.status),
      ['issues', 'pass', 'issues', 'pass'],
    );
    const html = renderHtml(report);
    for (const name of ['Fluent UI · rc.21', 'Fluent UI · rc.22', 'Inputmask · 5.0.2', 'Inputmask · 5.0.3'])
      assert.ok(html.includes(name));
    assert.ok(!JSON.stringify(report).includes('127.0.0.1'));
  } finally {
    await browser.close();
  }
});
