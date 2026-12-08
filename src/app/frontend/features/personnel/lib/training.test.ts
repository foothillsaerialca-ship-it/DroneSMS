import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aircraftClasses } from '../../equipment/lib/aircraft-classes.ts';
import {
  activeQualification,
  crewTrainingRows,
  currencyStatus,
  effectiveWindLimit,
  part107RecurrentExpiry,
  qualificationTiers,
  trainingCategories,
  type TrainingRecord,
} from './training.ts';

const trainingMigration = readFileSync(new URL('../../../../../../supabase/migrations/20261209020000_training_and_qualifications.sql', import.meta.url), 'utf8');
const flightMigration = readFileSync(new URL('../../../../../../supabase/migrations/20261209010000_flight_log.sql', import.meta.url), 'utf8');

// Fixed clock: dates are compared as plain YYYY-MM-DD offsets from "today" = 2026-12-09.
const daysUntil = (date: string) => Math.round((Date.parse(date) - Date.parse('2026-12-09')) / 86_400_000);
const pilot = { role: 'Remote Pilot in Command', part_107_certificate_number: '4012345', part_107_expiration_date: '2027-12-01', training_expiration_date: null };
const record = (overrides: Partial<TrainingRecord>): TrainingRecord => ({
  id: 'r', personnel_id: 'p', course_name: 'First aid', training_category: 'First aid / CPR', aircraft_class: null, status: 'Validated',
  due_date: null, completed_on: '2026-01-01', completion_evidence: 'card', expires_on: null, validated_at: '2026-01-02', created_at: '2026-01-01', ...overrides,
});

test('options match the database', () => {
  for (const value of [...trainingCategories, ...qualificationTiers, ...aircraftClasses]) assert.ok(trainingMigration.includes(`'${value}'`), value);
  for (const value of aircraftClasses) assert.ok(flightMigration.includes(`'${value}'`), value);
});

test('a current pilot is green', () => {
  assert.equal(currencyStatus(pilot, [], daysUntil).level, 'green');
});

test('missing or lapsed Part 107 items make a pilot red', () => {
  assert.equal(currencyStatus({ ...pilot, part_107_certificate_number: ' ' }, [], daysUntil).level, 'red');
  assert.equal(currencyStatus({ ...pilot, part_107_expiration_date: null }, [], daysUntil).level, 'red');
  assert.equal(currencyStatus({ ...pilot, part_107_expiration_date: '2026-12-01' }, [], daysUntil).level, 'red');
  assert.equal(currencyStatus({ ...pilot, role: 'Visual Observer', part_107_expiration_date: null }, [], daysUntil).level, 'green', 'only pilots need Part 107');
});

test('items due within 30 days, pending assignments, and unvalidated completions are yellow', () => {
  assert.equal(currencyStatus({ ...pilot, part_107_expiration_date: '2026-12-20' }, [], daysUntil).level, 'yellow');
  assert.equal(currencyStatus(pilot, [record({ status: 'Assigned', due_date: '2027-02-01' })], daysUntil).level, 'yellow');
  assert.equal(currencyStatus(pilot, [record({ status: 'Completed' })], daysUntil).level, 'yellow');
  assert.equal(currencyStatus(pilot, [record({ status: 'Assigned', due_date: '2026-12-01' })], daysUntil).level, 'red', 'overdue assignment');
});

test('only the latest validated record of a course counts', () => {
  const expired = record({ completed_on: '2024-01-01', expires_on: '2026-01-01' });
  assert.equal(currencyStatus(pilot, [expired], daysUntil).level, 'red');
  const renewed = record({ id: 'r2', completed_on: '2026-06-01', expires_on: '2028-06-01' });
  assert.equal(currencyStatus(pilot, [expired, renewed], daysUntil).level, 'green');
  assert.equal(currencyStatus(pilot, [record({ status: 'Cancelled', expires_on: '2020-01-01' })], daysUntil).level, 'green');
});

test('the same course on another aircraft class does not renew an expired one', () => {
  const heavy = record({ id: 'h', course_name: 'Type refresher', training_category: 'Aircraft type', aircraft_class: 'Heavy multirotor', completed_on: '2025-01-01', expires_on: '2026-01-01' });
  const vtol = record({ id: 'v', course_name: 'Type refresher', training_category: 'Aircraft type', aircraft_class: 'VTOL', completed_on: '2026-06-01', expires_on: '2028-06-01' });
  assert.deepEqual(currencyStatus(pilot, [heavy, vtol], daysUntil), { level: 'red', issues: [{ level: 'red', message: 'Type refresher: expired 2026-01-01' }] });
});

test('newer Part 107 recurrent training renews older records under any course name', () => {
  const old = record({ id: 'o', course_name: 'Recurrent 2022', training_category: 'Part 107 recurrent', completed_on: '2022-03-01', expires_on: '2024-03-31' });
  const renewed = record({ id: 'n', course_name: 'FAA ALC-677', training_category: 'Part 107 recurrent', completed_on: '2026-06-01', expires_on: '2028-06-30' });
  assert.equal(currencyStatus(pilot, [old, renewed], daysUntil).level, 'green');
  assert.equal(currencyStatus(pilot, [old], daysUntil).level, 'red');
});

test('qualifications and wind limits', () => {
  const qualifications = [
    { id: 'q1', personnel_id: 'p', aircraft_class: 'Heavy multirotor', tier: 'Supervised', max_wind_mph: 12, notes: null, granted_at: '', revoked_at: '2026-01-01', revoke_reason: 'Superseded' },
    { id: 'q2', personnel_id: 'p', aircraft_class: 'Heavy multirotor', tier: 'Qualified', max_wind_mph: '18', notes: null, granted_at: '', revoked_at: null, revoke_reason: null },
  ];
  assert.equal(activeQualification(qualifications, 'p', 'Heavy multirotor')?.id, 'q2');
  assert.equal(activeQualification(qualifications, 'p', 'VTOL'), null);
  assert.equal(activeQualification(qualifications, 'p', null), null);
  assert.equal(effectiveWindLimit(25, '18'), 18);
  assert.equal(effectiveWindLimit(null, null), null);
  assert.equal(effectiveWindLimit('20', null), 20);
});

test('crewTrainingRows summarizes each crew member once with currency and qualifications', () => {
  const pilot = { role: 'Remote Pilot in Command', part_107_certificate_number: '123', part_107_expiration_date: '2027-06-01', training_expiration_date: null };
  const observer = { role: 'Visual Observer', part_107_certificate_number: null, part_107_expiration_date: null, training_expiration_date: null };
  const days = (date: string) => (date === '2027-06-01' ? 200 : date === '2026-12-20' ? 10 : 0);
  const rows = crewTrainingRows(
    [
      { personnelId: 'p1', name: 'Pat', jobRole: 'RPIC', person: pilot },
      { personnelId: 'p1', name: 'Pat', jobRole: 'Payload Operator', person: pilot },
      { personnelId: 'p2', name: 'Val', jobRole: 'Visual Observer', person: observer },
    ],
    [{ id: 'r', personnel_id: 'p2', course_name: 'CPR', training_category: 'First aid / CPR', aircraft_class: null, status: 'Validated', due_date: null, completed_on: '2025-12-20', completion_evidence: 'card', expires_on: '2026-12-20', validated_at: 'x', created_at: 'x' }],
    [
      { id: 'q1', personnel_id: 'p1', aircraft_class: 'Heavy multirotor', tier: 'Qualified', max_wind_mph: '20.0', notes: null, granted_at: 'x', revoked_at: null, revoke_reason: null },
      { id: 'q0', personnel_id: 'p1', aircraft_class: 'VTOL', tier: 'Senior', max_wind_mph: null, notes: null, granted_at: 'x', revoked_at: 'y', revoke_reason: 'z' },
    ],
    days,
  );
  assert.deepEqual(rows, [
    ['Pat (RPIC)', 'Current', 'Heavy multirotor: Qualified (max wind 20 mph)'],
    ['Val (Visual Observer)', 'Attention; CPR: due 2026-12-20', 'None on file'],
  ]);
});

test('Part 107 recurrent expiry is the last day of the 24th calendar month after completion', () => {
  assert.equal(part107RecurrentExpiry('2026-12-08'), '2028-12-31');
  assert.equal(part107RecurrentExpiry('2026-01-31'), '2028-01-31');
  assert.equal(part107RecurrentExpiry('2026-02-01'), '2028-02-29');
  const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261212020000_part107_recurrent_default_expiry.sql', import.meta.url), 'utf8');
  assert.match(migration, /date_trunc\('month', completed\) \+ interval '25 months' - interval '1 day'/);
});
