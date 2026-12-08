/**
 * Form question uniformity: every option list a form offers must match the list the database accepts, and forms that
 * ask the same question (hazard categories on safety reports and safety events) must offer the same answers.
 * See docs/documentation.md, "Form question review".
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { contributingFactorOptions, correctiveActionSourceTypes } from './corrective-actions.ts';
import { auditAreas, findingTypes } from './internal-audits.ts';
import { meetingTypes } from './safety-meetings.ts';
import { objectiveIndicators } from './safety-performance.ts';
import { safetyReportCategories } from './safety-reports.ts';

const migrationsDir = new URL('../../../../../../supabase/migrations/', import.meta.url);
const migrations = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()
  .map((name) => readFileSync(new URL(name, migrationsDir), 'utf8')).join('\n');

/** The quoted strings in the last match of pattern across all migrations, in order. */
function lastList(pattern: RegExp) {
  const matches = [...migrations.matchAll(pattern)];
  assert.ok(matches.length > 0, `no match for ${pattern}`);
  return [...matches.at(-1)![1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
}

test('safety reports and safety events share one hazard category list', () => {
  const reportList = lastList(/hazard_categories text\[\] not null default '\{\}' check \(hazard_categories <@ array\[([\s\S]*?)\]/g);
  const eventList = lastList(/create or replace function public\.valid_hazard_categories[\s\S]*?array\[([\s\S]*?)\]::text\[\]/g);
  assert.deepEqual(reportList, [...safetyReportCategories]);
  assert.deepEqual(eventList, [...safetyReportCategories]);
});

test('investigations use the same contributing factors as the database', () => {
  assert.deepEqual(lastList(/create or replace function public\.valid_contributing_factors[\s\S]*?array\[([\s\S]*?)\]::text\[\]/g), [...contributingFactorOptions]);
});

test('audit, meeting, objective, and corrective action option lists match the database', () => {
  assert.deepEqual(lastList(/create or replace function public\.valid_audit_areas[\s\S]*?array\[([\s\S]*?)\]::text\[\]/g), [...auditAreas]);
  assert.deepEqual(lastList(/finding_type text not null check \(finding_type in \(([^)]*)\)/g), [...findingTypes]);
  assert.deepEqual(lastList(/meeting_type text not null check \(meeting_type in \(([^)]*)\)/g), [...meetingTypes]);
  assert.deepEqual(lastList(/indicator text not null check \(indicator in \(([\s\S]*?)\)\),/g), [...objectiveIndicators]);
  assert.deepEqual(lastList(/corrective_actions_source_type_check\s+check \(source_type in \(([^)]*)\)/g), [...correctiveActionSourceTypes]);
});
