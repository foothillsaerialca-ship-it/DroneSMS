/**
 * File purpose: Verifies the equipment record page: maintenance due status, setting intervals, recording and voiding maintenance, and change history.
 * Fallback/error behavior: Equipment, maintenance, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may take each step is enforced by the database and covered by supabase/tests/equipment_history_and_maintenance_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';

function seed(reviewer: boolean) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: reviewer, error: null }));
  supabaseMock.setTable('equipment', [{
    id: 'd1', organization_id: testOrganizationId, name: 'Sprayer 1', equipment_type: 'Drone', make: 'DJI', model: 'Agras T50',
    serial_number: 'SN1', faa_registration_number: 'FA222', status: 'Available', aircraft_class: 'Heavy multirotor',
  }]);
  supabaseMock.setTable('maintenance_interval_status', [{
    interval_id: 'i1', equipment_id: 'd1', task_name: 'Motor inspection', interval_flight_hours: '25.0', interval_flights: null, interval_days: 90,
    last_performed_on: '2026-09-01', counting_from: '2026-09-01', flight_hours_since: '26.5', flights_since: 40, days_since: 98,
  }]);
  supabaseMock.setTable('maintenance_records', [
    { id: 'r1', equipment_id: 'd1', interval_id: 'i1', performed_on: '2026-09-01', description: 'Replaced motor 3', performed_by_name: 'Shop', aircraft_hours_at_service: '110.0', recorded_by: testUserId, voided_at: null, void_reason: null },
  ]);
  supabaseMock.setTable('equipment_history', [
    { id: 'h2', equipment_id: 'd1', change_type: 'FAA registration', old_value: 'FA111', new_value: 'FA222', changed_at: '2026-11-01T00:00:00Z' },
    { id: 'h1', equipment_id: 'd1', change_type: 'Added', old_value: null, new_value: 'Available', changed_at: '2026-01-01T00:00:00Z' },
  ]);
  supabaseMock.setTable('aircraft_flight_hours', [{ equipment_id: 'd1', flight_count: 120, flight_hours: '136.5', last_flight_at: '2026-12-01T00:00:00Z' }]);
  supabaseMock.setTable('operating_authorization_aircraft', [{ equipment_id: 'd1', operating_authorizations: { id: 'a1', reference_number: '107W-001', title: 'Over people', expires_on: '2027-06-01', revoked_at: null } }]);
}

describe('Equipment record page', () => {
  it('shows overdue maintenance, flight time, authorizations, and history', async () => {
    seed(false);
    renderWithRouter('/equipment/d1');
    const item = (await screen.findByText('Motor inspection')).closest('li') as HTMLElement;
    expect(within(item).getByText('Overdue')).toBeInTheDocument();
    expect(within(item).getByText('26.5 of 25 flight hours · 98 of 90 days')).toBeInTheDocument();
    expect(screen.getByText(/136\.5 h over 120 flights/)).toBeInTheDocument();
    expect(screen.getByText(/107W-001 · Over people/)).toBeInTheDocument();
    expect(screen.getByText(/: FA111 → FA222/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Set interval' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retire interval' })).not.toBeInTheDocument();
  });

  it('lets a member record maintenance against an interval and void their own record', async () => {
    seed(false);
    renderWithRouter('/equipment/d1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Record maintenance' }));
    const form = screen.getByRole('form', { name: 'Maintenance record' });
    await user.click(within(form).getByRole('button', { name: 'Save Record' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Describe the maintenance performed.');
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Task' }), 'i1');
    await user.type(within(form).getByRole('textbox', { name: 'What was done' }), 'Inspected all motors');
    await user.click(within(form).getByRole('button', { name: 'Save Record' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'record_maintenance')?.args).toMatchObject({
      target_equipment_id: 'd1', description_value: 'Inspected all motors', target_interval_id: 'i1', performed_by_name_value: undefined,
    });

    await user.click(screen.getByRole('button', { name: 'Void this record' }));
    await user.type(screen.getByRole('textbox', { name: 'Reason for voiding' }), 'Wrong aircraft');
    await user.click(screen.getByRole('button', { name: 'Void' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'void_maintenance_record')?.args).toEqual({ target_record_id: 'r1', reason: 'Wrong aircraft' });
  });

  it('lets a Safety Manager set an interval in any combination of limits', async () => {
    seed(true);
    renderWithRouter('/equipment/d1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Set interval' }));
    const form = screen.getByRole('form', { name: 'Maintenance interval' });
    await user.type(within(form).getByRole('textbox', { name: 'Task' }), 'Spray system flush');
    await user.click(within(form).getByRole('button', { name: 'Save Interval' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Set an interval in flight hours, flights, or days.');
    await user.type(within(form).getByRole('spinbutton', { name: 'Every … flights' }), '50');
    await user.click(within(form).getByRole('button', { name: 'Save Interval' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'save_maintenance_interval')?.args).toEqual({
      target_equipment_id: 'd1', task_name_value: 'Spray system flush', interval_flight_hours_value: undefined, interval_flights_value: 50, interval_days_value: undefined, notes_value: undefined,
    });
  });
});
