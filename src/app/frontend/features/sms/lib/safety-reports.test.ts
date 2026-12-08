import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  blankSafetyReport,
  describeStatusForReporter,
  excerpt,
  formatSafetyReportNumber,
  safetyReportCategories,
  safetyReportRpcArgs,
  validateSafetyReport,
} from './safety-reports.ts';

const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261208020000_safety_reports.sql', import.meta.url), 'utf8');
const ready = { ...blankSafetyReport, whatHappened: 'Drone drifted toward the crane', whatWeShouldKnow: 'Check crane schedule' };

test('the two prompts are the only required answers', () => {
  assert.equal(validateSafetyReport(ready, '2026-12-08'), null);
  assert.equal(validateSafetyReport({ ...ready, whatHappened: '   ' }, '2026-12-08'), 'Describe what happened.');
  assert.equal(validateSafetyReport({ ...ready, whatWeShouldKnow: '' }, '2026-12-08'), 'Describe what the team should know.');
});

test('dates in the future and unknown categories are refused', () => {
  assert.equal(validateSafetyReport({ ...ready, occurredOn: '2026-12-09' }, '2026-12-08'), 'The date cannot be in the future.');
  assert.equal(validateSafetyReport({ ...ready, occurredOn: '2026-12-08' }, '2026-12-08'), null);
  assert.equal(validateSafetyReport({ ...ready, categories: ['Gremlins'] }, '2026-12-08'), 'Choose categories from the list.');
});

test('optional fields are left out of the database call when empty', () => {
  const args = safetyReportRpcArgs({ ...ready, whatHappened: '  padded  ' });
  assert.equal(args.what_happened_value, 'padded');
  assert.equal(args.occurred_on_value, undefined);
  assert.equal(args.related_job_id, undefined);
  assert.equal(args.location_description_value, undefined);
  assert.equal(args.submit_anonymously, false);
});

test('categories match the database constraint', () => {
  for (const category of safetyReportCategories) assert.ok(migration.includes(`'${category}'`), category);
});

test('display helpers', () => {
  assert.equal(formatSafetyReportNumber(7), 'SR-007');
  assert.equal(formatSafetyReportNumber(1234), 'SR-1234');
  assert.match(describeStatusForReporter('New'), /waiting for the Safety Manager/);
  assert.equal(excerpt('short text'), 'short text');
  assert.equal(excerpt('one two three four five six seven', 20), 'one two three four…');
});
