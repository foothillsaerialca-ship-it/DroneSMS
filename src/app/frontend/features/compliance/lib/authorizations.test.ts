import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  type Authorization,
  authorizationProblems,
  authorizationState,
  authorizationTypes,
  coverageTypes,
  formatMoney,
  insuranceForJob,
  maintenanceDue,
  type MaintenanceIntervalStatus,
  worstMaintenance,
} from './authorizations.ts';

const migration = readFileSync(new URL('../../../../../../supabase/migrations/20261210020000_authorizations_and_insurance.sql', import.meta.url), 'utf8');
const today = '2026-12-09';
const waiver = (overrides: Partial<Authorization> = {}): Authorization => ({
  id: 'a', register_number: 1, authorization_type: 'Part 107 waiver', reference_number: '107W-1', title: 'Night', issued_by: null,
  waived_regulations: null, conditions: null, effective_on: '2026-01-01', expires_on: '2027-06-01', revoked_at: null, revoke_reason: null, ...overrides,
});

test('options match the database', () => {
  for (const value of [...authorizationTypes, ...coverageTypes]) assert.ok(migration.includes(`'${value}'`), value);
});

test('authorizationState follows the Ready to Operate rules and warns 30 days ahead', () => {
  assert.equal(authorizationState(waiver(), today), 'Active');
  assert.equal(authorizationState(waiver({ expires_on: null }), today), 'Active');
  assert.equal(authorizationState(waiver({ expires_on: '2027-01-08' }), today), 'Expiring');
  assert.equal(authorizationState(waiver({ expires_on: today }), today), 'Expiring');
  assert.equal(authorizationState(waiver({ expires_on: '2026-12-08' }), today), 'Expired');
  assert.equal(authorizationState(waiver({ effective_on: '2026-12-10' }), today), 'Not yet in effect');
  assert.equal(authorizationState(waiver({ revoked_at: 'x' }), today), 'Revoked');
});

test('authorizationProblems lists expiry, pilot, and aircraft limits; empty lists do not limit', () => {
  const drones = [{ id: 'd1', name: 'Sprayer 1' }, { id: 'd2', name: 'Mapper 2' }];
  assert.deepEqual(authorizationProblems(waiver(), [], [], 'p1', drones, today), []);
  assert.deepEqual(authorizationProblems(waiver({ expires_on: '2026-12-01' }), ['p2'], ['d1'], 'p1', drones, today), [
    '107W-1 expired on 2026-12-01.',
    'The assigned RPIC is not an approved pilot on 107W-1.',
    'Mapper 2 is not an approved aircraft on 107W-1.',
  ]);
});

test('insuranceForJob matches the client name loosely and only on policies active that day', () => {
  const policy = { id: 'p', coverage_type: 'Aviation liability', carrier: 'C', policy_number: '1', per_occurrence_limit: 1000000, aggregate_limit: null, effective_on: '2026-01-01', expires_on: '2026-12-31', notes: null, archived_at: null };
  const insureds = [{ id: 'i', policy_id: 'p', client_name: 'Caltrans, District 3', endorsement_reference: 'CG 20 26', removed_at: null }];
  assert.equal(insuranceForJob([policy], insureds, 'caltrans district 3', today).endorsements.length, 1);
  assert.equal(insuranceForJob([policy], insureds, 'Caltrans District 4', today).endorsements.length, 0);
  assert.equal(insuranceForJob([policy], insureds, 'Caltrans District 3', '2027-01-02').active.length, 0);
  // Archived or removed on or before the job date: not counted. Archived or removed afterwards: still counted for that job.
  assert.equal(insuranceForJob([{ ...policy, archived_at: '2026-12-09T12:00:00' }], insureds, 'Caltrans District 3', today).active.length, 0);
  const later = insuranceForJob([{ ...policy, archived_at: '2026-12-20T12:00:00' }], [{ ...insureds[0], removed_at: '2026-12-15T12:00:00' }], 'Caltrans District 3', today);
  assert.deepEqual([later.active.length, later.endorsements.length], [1, 1]);
  assert.equal(insuranceForJob([policy], [{ ...insureds[0], removed_at: '2026-12-01T12:00:00' }], 'Caltrans District 3', today).endorsements.length, 0);
  assert.equal(formatMoney('1000000'), '$1,000,000');
  assert.equal(formatMoney(null), 'Not recorded');
});

test('maintenanceDue uses the most-used limit', () => {
  const status = (overrides: Partial<MaintenanceIntervalStatus>): MaintenanceIntervalStatus => ({
    interval_id: 'i', equipment_id: 'e', task_name: 'Motors', interval_flight_hours: '25.0', interval_flights: null, interval_days: 90,
    last_performed_on: null, counting_from: '2026-10-01', flight_hours_since: '10.0', flights_since: 12, days_since: 30, ...overrides,
  });
  assert.deepEqual(maintenanceDue(status({})), { level: 'ok', details: [] });
  assert.deepEqual(maintenanceDue(status({ flight_hours_since: '23.0' })), { level: 'due-soon', details: ['23.0 of 25 flight hours'] });
  assert.deepEqual(maintenanceDue(status({ flight_hours_since: '23.0', days_since: 95 })), { level: 'overdue', details: ['23.0 of 25 flight hours', '95 of 90 days'] });
  assert.equal(worstMaintenance([status({}), status({ days_since: 85 })]), 'due-soon');
  assert.equal(worstMaintenance([]), 'ok');
});
