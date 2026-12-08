/**
 * File purpose: Verifies the corrective action register: counts, filters, owner completion with evidence, and Safety Manager verification.
 * Fallback/error behavior: Actions, personnel, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may take each step is enforced by the database and covered by supabase/tests/corrective_actions_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testUserId } from '../../../../../test/render';

const base = {
  source_type: 'Other', safety_report_id: null, safety_event_id: null, assurance_review_id: null, job_id: null,
  description: null, action_type: 'Training', completion_notes: null, completed_at: null, verification_notes: null,
  verified_at: null, cancellation_reason: null, created_at: '2026-12-01T00:00:00.000Z', jobs: null, safety_reports: null,
};

function seed(reviewer: boolean) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: reviewer, error: null }));
  supabaseMock.setTable('personnel', [
    { id: 'p-me', full_name: 'Pat Pilot', user_id: testUserId, archived_at: null },
    { id: 'p-other', full_name: 'Val Observer', user_id: 'user-2', archived_at: null },
  ]);
  supabaseMock.setTable('corrective_actions', [
    { ...base, id: 'a1', action_number: 1, title: 'Brief crews on crane lifts', owner_personnel_id: 'p-me', due_date: '2020-01-01', status: 'Open' },
    { ...base, id: 'a2', action_number: 2, title: 'Replace antenna cable', owner_personnel_id: 'p-other', due_date: null, status: 'Complete', completion_notes: 'Cable replaced', completed_at: '2026-12-02T00:00:00.000Z' },
    { ...base, id: 'a3', action_number: 3, title: 'Old finding', owner_personnel_id: null, due_date: null, status: 'Verified', completion_notes: 'Done', verification_notes: 'Checked' },
  ]);
}

describe('Corrective action register', () => {
  it('counts open, overdue, and awaiting-verification actions and filters to mine', async () => {
    seed(false);
    renderWithRouter('/sms/actions');
    const user = userEvent.setup();

    expect(await screen.findByText(/CA-001 · Brief crews on crane lifts/)).toBeInTheDocument();
    expect(screen.getByText('CA-002 · Replace antenna cable')).toBeInTheDocument();
    expect(screen.queryByText('CA-003 · Old finding')).not.toBeInTheDocument();
    expect(screen.getByText('(overdue)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assigned to me' }));
    expect(screen.getByText(/CA-001/)).toBeInTheDocument();
    expect(screen.queryByText(/CA-002/)).not.toBeInTheDocument();
  });

  it('lets the owner complete their action with evidence', async () => {
    seed(false);
    renderWithRouter('/sms/actions');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /CA-001/ }));
    await user.click(screen.getByRole('button', { name: 'Mark Complete' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Describe what was done as completion evidence.');

    await user.type(screen.getByRole('textbox', { name: /Notes/ }), 'Briefed all three crews');
    await user.click(screen.getByRole('button', { name: 'Mark Complete' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'update_corrective_action_progress')?.args).toEqual({
      target_action_id: 'a1', new_status: 'Complete', notes: 'Briefed all three crews',
    });
    expect(screen.queryByRole('button', { name: 'Cancel Action' })).not.toBeInTheDocument();
  });

  it("does not offer steps on someone else's action to a non-reviewer", async () => {
    seed(false);
    renderWithRouter('/sms/actions');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /CA-002/ }));
    const row = screen.getByRole('button', { name: /CA-002/ }).closest('li') as HTMLElement;
    expect(within(row).getByText(/Waiting for Safety Manager verification/)).toBeInTheDocument();
    expect(within(row).queryByRole('button', { name: 'Verify Effective' })).not.toBeInTheDocument();
  });

  it('lets a Safety Manager verify a completed action', async () => {
    seed(true);
    renderWithRouter('/sms/actions');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Awaiting verification' }));
    await user.click(screen.getByRole('button', { name: /CA-002/ }));
    await user.type(screen.getByRole('textbox', { name: /Notes/ }), 'Flew two test sorties, link solid');
    await user.click(screen.getByRole('button', { name: 'Verify Effective' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'verify_corrective_action')?.args).toEqual({
      target_action_id: 'a2', effective: true, notes: 'Flew two test sorties, link solid',
    });
  });

  it('loads every unfinished action by status and pages closed history only in the All view', async () => {
    seed(false);
    renderWithRouter('/sms/actions');
    const user = userEvent.setup();

    await screen.findByText(/CA-001/);
    const outstanding = supabaseMock.calls.find((call) => call.table === 'corrective_actions');
    expect(outstanding?.filters).toContainEqual({ kind: 'in', column: 'status', value: ['Open', 'In Progress', 'Complete'] });
    expect(screen.queryByText(/CA-003/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(await screen.findByText('CA-003 · Old finding')).toBeInTheDocument();
    expect(screen.getByText(/CA-001/)).toBeInTheDocument();
  });
});
