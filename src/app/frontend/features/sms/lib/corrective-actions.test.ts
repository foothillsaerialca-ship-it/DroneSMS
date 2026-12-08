import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  blankCorrectiveAction,
  contributingFactorOptions,
  correctiveActionRpcArgs,
  correctiveActionTypes,
  formatCorrectiveActionNumber,
  isCorrectiveActionOpen,
  isCorrectiveActionOverdue,
  validateCorrectiveAction,
} from './corrective-actions.ts';

const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261208030000_corrective_actions.sql', import.meta.url), 'utf8');

test('contributing factors and action types match the database', () => {
  for (const factor of contributingFactorOptions) assert.ok(migration.includes(`'${factor}'`), factor);
  for (const type of correctiveActionTypes) assert.ok(migration.includes(`'${type}'`), type);
});

test('an action needs a title and a known type', () => {
  assert.equal(validateCorrectiveAction(blankCorrectiveAction), 'Describe the corrective action.');
  assert.equal(validateCorrectiveAction({ ...blankCorrectiveAction, title: 'Add crane check' }), null);
  assert.equal(validateCorrectiveAction({ ...blankCorrectiveAction, title: 'x', actionType: 'Wishful thinking' }), 'Choose an action type.');
});

test('optional fields are left out of the database call when empty', () => {
  const args = correctiveActionRpcArgs('Other', null, { ...blankCorrectiveAction, title: '  Brief crews  ' });
  assert.equal(args.title_value, 'Brief crews');
  assert.equal(args.source_record_id, undefined);
  assert.equal(args.owner_personnel_id_value, undefined);
  assert.equal(args.due_date_value, undefined);
});

test('status helpers', () => {
  assert.equal(formatCorrectiveActionNumber(3), 'CA-003');
  assert.equal(isCorrectiveActionOpen('Complete'), true, 'a completed action still needs verification');
  assert.equal(isCorrectiveActionOpen('Verified'), false);
  assert.equal(isCorrectiveActionOverdue({ status: 'Open', due_date: '2026-12-01' }, '2026-12-08'), true);
  assert.equal(isCorrectiveActionOverdue({ status: 'Complete', due_date: '2026-12-01' }, '2026-12-08'), false);
  assert.equal(isCorrectiveActionOverdue({ status: 'Open', due_date: null }, '2026-12-08'), false);
});
