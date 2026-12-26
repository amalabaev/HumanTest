'use strict';
// node --import tsx tools/evidence-examples.cjs [--verify]
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { projectReport, parseJson, parseEvidence } = require('../src/review/codec.ts');
const { auditEvidence, compareEvidence } = require('../src/review/analyze.ts');

const from = path.join(__dirname, '../tests/fixtures/review');
const to = path.join(__dirname, '../distribution/examples');
const verify = process.argv[2] === '--verify';
function fixture(id) {
  return projectReport(parseJson(fs.readFileSync(path.join(from, id + '.json'), 'utf8')));
}
const before = fixture('library-before');
const after = fixture('library-after');
const httpError = fixture('directory-500');
// Deliberately incomplete comparison, not a fourth live application.
const reduced = structuredClone(after);
for (const key of [reduced.trials, reduced.followUp.results, reduced.settings.gestures]) {
  assert.equal(key.at(-1).gesture ?? key.at(-1), 'enter-field');
  key.splice(key.length - (key === reduced.settings.gestures ? 1 : 2));
}
reduced.followUp.attempts = reduced.followUp.results.length;
assert.equal(auditEvidence(before).after.issues, 2);
assert.equal(auditEvidence(after).after.verified, 8);
assert.equal(auditEvidence(httpError).after.retryRisks, 8);
for (const [left, right, expected] of [
  [before, after, 'fixed'],
  [after, before, 'regression'],
  [before, reduced, 'incomplete'],
]) {
  assert.equal(compareEvidence(left, right, { sameScenario: true }).decision, expected);
}
if (!verify) fs.mkdirSync(to, { recursive: true });
for (const [id, raw] of Object.entries({
  'library-before': before,
  'library-after': after,
  'library-reduced': reduced,
  'directory-500': httpError,
})) {
  const bytes = JSON.stringify(parseEvidence(raw)) + '\n';
  const file = path.join(to, id + '.json');
  if (!verify) fs.writeFileSync(file, bytes);
  assert.ok(fs.readFileSync(file, 'utf8') === bytes, 'Regenerate the example ' + id);
  console.log(id, bytes.length, 'bytes');
}
