/**
 * File purpose: Verifies the job flight log: qualification checks, totals, logging a flight, the anomaly prompt, and voiding.
 * Fallback/error behavior: Flights, crew, aircraft, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may log or void flights is enforced by the database and covered by supabase/tests/flight_log_test.sql.
 */
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testUserId } from '../../../../../test/render';
import { JobFlightLog } from './job-flight-log';

function seed({ reviewer = false, aircraftClass = 'Heavy multirotor' as string | null } = {}) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: reviewer, error: null }));
  supabaseMock.setTable('job_personnel', [
    { job_id: 'job-1', personnel_id: 'p1', assigned_role: 'RPIC', personnel: { id: 'p1', full_name: 'Pat Pilot' } },
    { job_id: 'job-1', personnel_id: 'p2', assigned_role: 'Visual Observer', personnel: { id: 'p2', full_name: 'Val Observer' } },
  ]);
  supabaseMock.setTable('job_equipment', [
    { job_id: 'job-1', equipment_id: 'd1', equipment: { id: 'd1', name: 'Agras T50', equipment_type: 'Drone', aircraft_class: aircraftClass, maximum_wind_speed_mph: 22 } },
    { job_id: 'job-1', equipment_id: 'b1', equipment: { id: 'b1', name: 'Battery 1', equipment_type: 'Battery', aircraft_class: null, maximum_wind_speed_mph: null } },
  ]);
  supabaseMock.setTable('pilot_qualifications', [
    { id: 'q1', personnel_id: 'p1', aircraft_class: 'Heavy multirotor', tier: 'Supervised', max_wind_mph: 15, notes: null, granted_at: '2026-11-01T00:00:00Z', revoked_at: null, revoke_reason: null },
  ]);
  const flight = { job_id: 'job-1', pilot_personnel_id: 'p1', aircraft_equipment_id: 'd1', had_anomaly: false, anomaly_description: null, notes: null, void_reason: null };
  supabaseMock.setTable('job_flights', [
    { ...flight, id: 'f1', flight_number: 1, takeoff_at: '2026-12-01T16:00:00Z', landed_at: '2026-12-01T16:25:00Z', duration_minutes: '25.0', logged_by: testUserId, voided_at: null },
    { ...flight, id: 'f2', flight_number: 2, takeoff_at: '2026-12-01T17:00:00Z', landed_at: '2026-12-01T17:40:00Z', duration_minutes: '40.0', logged_by: 'user-2', voided_at: null },
    { ...flight, id: 'f3', flight_number: 3, takeoff_at: '2026-12-01T18:00:00Z', landed_at: '2026-12-01T18:10:00Z', duration_minutes: '10.0', logged_by: 'user-2', voided_at: '2026-12-01T19:00:00Z', void_reason: 'Duplicate' },
  ]);
}

const mount = () => renderWithRouter('/flights', <JobFlightLog jobId="job-1" organizationId="org-1" />);

describe('Job flight log', () => {
  it('totals non-voided flights and checks the RPIC against the aircraft class', async () => {
    seed();
    mount();
    expect(await screen.findByText('2 flights · 1 h 05 min')).toBeInTheDocument();
    expect(screen.getByText(/needs a Qualified or Senior pilot present/)).toBeInTheDocument();
    expect(screen.getByText(/wind limit 15 mph/)).toBeInTheDocument();
    expect(screen.getByText('Voided: Duplicate')).toBeInTheDocument();
    expect(screen.queryByText(/Battery 1/)).not.toBeInTheDocument();
  });

  it('asks for the aircraft class when it is missing', async () => {
    seed({ aircraftClass: null });
    mount();
    expect(await screen.findByText(/set the aircraft class in/)).toBeInTheDocument();
  });

  it('logs a flight with an anomaly and prompts for a safety report', async () => {
    seed();
    mount();
    const user = userEvent.setup();
    await screen.findByText('2 flights · 1 h 05 min');
    await user.click(screen.getByRole('button', { name: 'Log a Flight' }));
    expect(screen.getByRole('combobox', { name: 'Pilot' })).toHaveValue('p1');
    expect(screen.getByRole('combobox', { name: 'Aircraft' })).toHaveValue('d1');

    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Save Flight' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Describe the anomaly.');

    await user.type(screen.getByRole('textbox', { name: 'What happened?' }), 'Lost link for 5 seconds');
    await user.click(screen.getByRole('button', { name: 'Save Flight' }));
    const call = supabaseMock.rpcCalls.find((item) => item.name === 'log_job_flight');
    expect(call?.args).toMatchObject({ target_job_id: 'job-1', pilot_personnel_id_value: 'p1', aircraft_equipment_id_value: 'd1', had_anomaly_value: true, anomaly_description_value: 'Lost link for 5 seconds' });
    expect(await screen.findByRole('link', { name: 'quick safety report' })).toHaveAttribute('href', '/sms/report?job=job-1');
  });

  it('offers voiding only on flights the user logged unless they review safety', async () => {
    seed();
    mount();
    const user = userEvent.setup();
    await screen.findByText('2 flights · 1 h 05 min');
    expect(screen.getAllByRole('button', { name: 'Void this flight' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Void this flight' }));
    await user.click(screen.getByRole('button', { name: 'Void' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason for voiding the flight.');
    await user.type(screen.getByRole('textbox', { name: 'Reason for voiding' }), 'Wrong aircraft');
    await user.click(screen.getByRole('button', { name: 'Void' }));
    expect(supabaseMock.rpcCalls.find((item) => item.name === 'void_job_flight')?.args).toEqual({ target_flight_id: 'f1', reason: 'Wrong aircraft' });
  });

  it('keeps pilot and aircraft names on flights after they leave the job', async () => {
    seed();
    supabaseMock.setTable('job_personnel', []);
    supabaseMock.setTable('job_equipment', []);
    supabaseMock.setTable('job_flights', [{
      job_id: 'job-1', id: 'f9', flight_number: 9, pilot_personnel_id: 'p-gone', aircraft_equipment_id: 'd-gone', takeoff_at: '2026-12-01T16:00:00Z', landed_at: '2026-12-01T16:20:00Z',
      duration_minutes: '20.0', had_anomaly: false, anomaly_description: null, notes: null, logged_by: 'user-2', voided_at: null, void_reason: null,
      pilot: { full_name: 'Former Pilot' }, aircraft: { name: 'Retired Mapper' },
    }]);
    mount();
    expect(await screen.findByText('Flight 9 · Former Pilot · Retired Mapper')).toBeInTheDocument();
  });

  it('lets a Safety Manager void any active flight', async () => {
    seed({ reviewer: true });
    mount();
    await screen.findByText('2 flights · 1 h 05 min');
    expect(await screen.findAllByRole('button', { name: 'Void this flight' })).toHaveLength(2);
  });
});
