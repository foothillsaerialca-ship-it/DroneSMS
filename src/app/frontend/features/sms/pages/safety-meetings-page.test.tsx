/**
 * File purpose: Verifies the Safety Meetings page: schedule status, former members' names in past meetings, recording a meeting with active attendees, and voiding a record.
 * Fallback/error behavior: Meeting rows and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may record or void meetings is enforced by the database and covered by supabase/tests/internal_audits_and_safety_meetings_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';
import { localToday } from '../../compliance/lib/authorizations';

const daysAgo = (days: number) => { const date = new Date(); date.setDate(date.getDate() - days); return localToday(date); };

function seed() {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: true, error: null }));
  supabaseMock.setTable('organizations', [{ id: 'org-1', safety_meeting_interval_days: 30 }]);
  supabaseMock.setTable('personnel', [
    { id: 'p1', full_name: 'Pat Pilot', status: 'Active' },
    { id: 'p2', full_name: 'Val Observer', status: 'Active' },
    { id: 'p3', full_name: 'Sam Former', status: 'Inactive' },
  ]);
  supabaseMock.setTable('jobs', [{ id: 'j1', name: 'Roof survey' }]);
  supabaseMock.setTable('safety_meetings', [
    { id: 'm1', held_on: daysAgo(40), meeting_type: 'Regular safety meeting', topics: 'Wind limits', notes: null, led_by_personnel_id: 'p1', job_id: null, recorded_by: 'someone-else', voided_at: null, void_reason: null, safety_meeting_attendees: [{ personnel_id: 'p1' }, { personnel_id: 'p2' }, { personnel_id: 'p3' }], jobs: null },
  ]);
}

describe('Safety Meetings page', () => {
  it('shows an overdue regular meeting and records a new one', async () => {
    seed();
    renderWithRouter('/sms/meetings');
    const user = userEvent.setup();

    expect(await screen.findByText(/The regular safety meeting is overdue/)).toBeInTheDocument();
    expect(screen.getByText(/Attended: Pat Pilot, Val Observer, Sam Former · Led by Pat Pilot/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Record a meeting' }));
    const form = screen.getByRole('form', { name: 'Safety meeting' });
    await user.type(within(form).getByRole('textbox', { name: 'Topics covered' }), 'Q3 bulletin review');
    await user.click(within(form).getByRole('button', { name: 'Save Meeting' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Record who attended.');

    expect(within(form).queryByRole('checkbox', { name: 'Sam Former' })).not.toBeInTheDocument();
    await user.click(within(form).getByRole('checkbox', { name: 'Val Observer' }));
    await user.click(within(form).getByRole('button', { name: 'Save Meeting' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'record_safety_meeting')?.args).toMatchObject({
      meeting_type_value: 'Regular safety meeting', topics_value: 'Q3 bulletin review', attendee_ids: ['p2'],
    });
  });

  it('lets a Safety Manager void a record with a reason', async () => {
    seed();
    renderWithRouter('/sms/meetings');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Void record' }));
    await user.type(screen.getByRole('textbox', { name: 'Reason for voiding' }), 'Entered twice');
    await user.click(screen.getByRole('button', { name: 'Confirm Void' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'void_safety_meeting')?.args).toEqual({ target_meeting_id: 'm1', reason: 'Entered twice' });
  });
});
