/**
 * File purpose: Verifies the pilot record page: currency status, training steps, qualification grants, and flight time.
 * Fallback/error behavior: Personnel, training, qualification, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may take each step is enforced by the database and covered by supabase/tests/training_and_qualifications_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';

const record = { personnel_id: 'p1', aircraft_class: null, due_date: null, completed_on: null, completion_evidence: null, expires_on: null, validated_at: null, created_at: '2026-11-01T00:00:00Z' };

function seed({ reviewer = false, self = false, recurrentDue = '2099-01-01' } = {}) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: reviewer, error: null }));
  supabaseMock.setTable('personnel', [{
    id: 'p1', organization_id: testOrganizationId, user_id: self ? testUserId : 'user-2', full_name: 'Pat Pilot', role: 'Remote Pilot in Command', status: 'Active',
    part_107_certificate_number: '1234567', part_107_expiration_date: recurrentDue, training_expiration_date: null, archived_at: null,
  }]);
  supabaseMock.setTable('training_records', [
    { ...record, id: 'r1', course_name: 'Agras T50 type training', training_category: 'Aircraft type', status: 'Completed', completed_on: '2026-11-20', completion_evidence: 'Signed by instructor' },
    { ...record, id: 'r2', course_name: 'CPR refresher', training_category: 'First aid / CPR', status: 'Assigned', due_date: '2099-02-01' },
    { ...record, id: 'r3', course_name: 'FAA ALC-677', training_category: 'Part 107 recurrent', status: 'Assigned', due_date: '2099-03-01' },
  ]);
  supabaseMock.setTable('training_record_events', [
    { id: 'e1', training_record_id: 'r1', event: 'Assigned', note: null, created_at: '2026-11-01T00:00:00Z' },
    { id: 'e2', training_record_id: 'r1', event: 'Completed', note: 'Signed by instructor', created_at: '2026-11-20T00:00:00Z' },
  ]);
  supabaseMock.setTable('pilot_qualifications', [
    { id: 'q1', personnel_id: 'p1', aircraft_class: 'Small multirotor', tier: 'Qualified', max_wind_mph: null, notes: null, granted_at: '2026-10-01T00:00:00Z', revoked_at: null, revoke_reason: null },
    { id: 'q0', personnel_id: 'p1', aircraft_class: 'Small multirotor', tier: 'Supervised', max_wind_mph: null, notes: null, granted_at: '2026-09-01T00:00:00Z', revoked_at: '2026-10-01T00:00:00Z', revoke_reason: 'Superseded by a new grant' },
  ]);
  supabaseMock.setTable('job_flights', [
    { id: 'f1', flight_number: 1, job_id: 'job-1', pilot_personnel_id: 'p1', takeoff_at: '2026-12-01T16:00:00Z', duration_minutes: '25.0', had_anomaly: true, voided_at: null, jobs: { name: 'Vineyard spray' }, equipment: { name: 'Agras T50' } },
  ]);
  supabaseMock.setTable('pilot_flight_hours', [{ personnel_id: 'p1', flight_count: 1, flight_hours: '0.42', last_flight_at: '2026-12-01T16:25:00Z' }]);
}

describe('Pilot record page', () => {
  it('shows currency, qualifications, training history, and flight time', async () => {
    seed();
    renderWithRouter('/personnel/p1');
    const user = userEvent.setup();

    const status = await screen.findByRole('article', { name: 'Currency status' });
    expect(within(status).getByText('Attention')).toBeInTheDocument();
    expect(within(status).getByText('Agras T50 type training: waiting for validation')).toBeInTheDocument();
    expect(screen.getByText('Small multirotor · Qualified')).toBeInTheDocument();
    expect(screen.getByText(/Past qualifications \(1\)/)).toBeInTheDocument();
    expect(screen.getByText(/0\.4 h over 1 flight/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vineyard spray' })).toHaveAttribute('href', '/jobs/job-1/hub#flight-log');

    expect(screen.queryByRole('button', { name: '+ Assign training' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Agras T50 type training/ }));
    expect(screen.getByText('Signed by instructor', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument();
  });

  it('lets a Safety Manager validate, return with a note, and assign training', async () => {
    seed({ reviewer: true });
    renderWithRouter('/personnel/p1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /Agras T50 type training/ }));
    await user.click(screen.getByRole('button', { name: 'Return' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Explain what is missing before returning the training.');
    await user.click(screen.getByRole('button', { name: 'Validate' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'validate_training')?.args).toEqual({ target_record_id: 'r1', accepted: true, note: undefined });

    await user.click(screen.getByRole('button', { name: '+ Assign training' }));
    await user.type(screen.getByRole('textbox', { name: 'Course' }), 'FAA ALC-677');
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'assign_training')?.args).toEqual({
      target_personnel_id: 'p1', course_name_value: 'FAA ALC-677', training_category_value: 'Part 107 recurrent', due_date_value: undefined, aircraft_class_value: undefined,
    });
  });

  it('lets a Safety Manager grant a qualification with a wind limit', async () => {
    seed({ reviewer: true });
    renderWithRouter('/personnel/p1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Grant qualification' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Aircraft class' }), 'Heavy multirotor');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Tier' }), 'Supervised');
    await user.type(screen.getByRole('spinbutton', { name: 'Wind limit (mph)' }), '15');
    await user.click(screen.getByRole('button', { name: 'Grant' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'grant_pilot_qualification')?.args).toEqual({
      target_personnel_id: 'p1', aircraft_class_value: 'Heavy multirotor', tier_value: 'Supervised', max_wind_mph_value: 15, notes_value: undefined,
    });
  });

  it("lets the trainee complete their assigned training but not grant or validate their own", async () => {
    seed({ reviewer: true, self: true });
    renderWithRouter('/personnel/p1');
    const user = userEvent.setup();

    expect(await screen.findByText('Another Safety Manager must grant your own qualifications.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Grant qualification' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Revoke' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /CPR refresher/ }));
    await user.click(screen.getByRole('button', { name: 'Mark Complete' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the date the training was completed.');
    await user.type(screen.getByLabelText('Completed on'), '2026-12-05');
    await user.type(screen.getByRole('textbox', { name: 'Evidence' }), 'Red Cross card 998');
    await user.click(screen.getByRole('button', { name: 'Mark Complete' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'complete_training')?.args).toEqual({
      target_record_id: 'r2', completed_on_value: '2026-12-05', evidence: 'Red Cross card 998', expires_on_value: undefined,
    });

    await user.click(screen.getByRole('button', { name: /Agras T50 type training/ }));
    expect(screen.queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument();
    expect(screen.getByText('Another Safety Manager must validate your own training.')).toBeInTheDocument();
  });

  it('lists lapsed items first and items that are only coming up under their own heading', async () => {
    seed({ recurrentDue: '2020-01-01' });
    renderWithRouter('/personnel/p1');

    const status = await screen.findByRole('article', { name: 'Currency status' });
    const [lapsed, comingUp] = within(status).getAllByRole('list');
    expect(within(status).getByRole('heading', { name: 'Coming up' })).toBeInTheDocument();
    expect(within(lapsed).getAllByRole('listitem').map((item) => item.textContent)).not.toContain('Agras T50 type training: waiting for validation');
    expect(within(comingUp).getByText('Agras T50 type training: waiting for validation')).toBeInTheDocument();
  });

  it('fills in the 24-month expiry when Part 107 recurrent training is completed, unless it was edited', async () => {
    seed({ self: true });
    renderWithRouter('/personnel/p1');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /FAA ALC-677/ }));
    expect(screen.getByText(/24 calendar months after completion/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Completed on'), '2026-12-08');
    expect(screen.getByLabelText(/Expires on/)).toHaveValue('2028-12-31');

    await user.clear(screen.getByLabelText(/Expires on/));
    await user.type(screen.getByLabelText(/Expires on/), '2028-06-30');
    await user.clear(screen.getByLabelText('Completed on'));
    await user.type(screen.getByLabelText('Completed on'), '2026-11-01');
    expect(screen.getByLabelText(/Expires on/)).toHaveValue('2028-06-30');

    await user.type(screen.getByRole('textbox', { name: 'Evidence' }), 'FAA certificate 1');
    await user.click(screen.getByRole('button', { name: 'Mark Complete' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'complete_training')?.args).toEqual({
      target_record_id: 'r3', completed_on_value: '2026-11-01', evidence: 'FAA certificate 1', expires_on_value: '2028-06-30',
    });
  });
});
