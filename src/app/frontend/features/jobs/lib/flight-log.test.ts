import assert from 'node:assert/strict';
import test from 'node:test';
import { blankFlight, flightRpcArgs, formatDuration, localInputToIso, totalFlightMinutes, validateFlight } from './flight-log.ts';

const now = new Date('2026-12-09T20:00:00.000Z');
const ready = { ...blankFlight, pilotPersonnelId: 'p', aircraftEquipmentId: 'a', takeoffLocal: '2026-12-09T09:00', landedLocal: '2026-12-09T09:25' };

test('a complete flight is valid', () => {
  assert.equal(validateFlight(ready, now), null);
});

test('flight rules', () => {
  assert.equal(validateFlight({ ...ready, pilotPersonnelId: '' }, now), 'Choose the pilot.');
  assert.equal(validateFlight({ ...ready, landedLocal: '2026-12-09T08:59' }, now), 'Landing must be after takeoff.');
  assert.equal(validateFlight({ ...ready, takeoffLocal: 'soon' }, now), 'Record the takeoff and landing times.');
  assert.equal(validateFlight({ ...ready, landedLocal: '2026-12-11T09:00' }, new Date('2026-12-12T00:00:00Z')), 'A single flight cannot be longer than 24 hours.');
  assert.equal(validateFlight({ ...ready, hadAnomaly: true }, now), 'Describe the anomaly.');
});

test('times are sent as instants and optional fields are left out', () => {
  const args = flightRpcArgs('job', ready);
  assert.equal(args.takeoff_at_value, localInputToIso('2026-12-09T09:00'));
  assert.equal(args.anomaly_description_value, undefined);
  assert.equal(args.notes_value, undefined);
  assert.equal(localInputToIso('not a time'), null);
});

test('durations and totals', () => {
  assert.equal(formatDuration(25), '25 min');
  assert.equal(formatDuration('65.4'), '1 h 05 min');
  assert.equal(totalFlightMinutes([{ duration_minutes: '30.0', voided_at: null }, { duration_minutes: 20, voided_at: '2026-12-09' }, { duration_minutes: 15, voided_at: null }]), 45);
});
