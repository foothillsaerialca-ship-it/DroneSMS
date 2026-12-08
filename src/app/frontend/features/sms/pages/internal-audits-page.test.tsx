/**
 * File purpose: Verifies the Internal Audits page: the yearly audit reminder, planning an audit, recording a finding, and
 * that an audit cannot be completed while a nonconformity has no corrective action.
 * Fallback/error behavior: Audit rows and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: The completion rule is enforced by the database and covered by supabase/tests/internal_audits_and_safety_meetings_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';

function seed() {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: true, error: null }));
  supabaseMock.setTable('personnel', [{ id: 'p1', full_name: 'Pat Pilot', status: 'Active', user_id: null, archived_at: null }]);
  supabaseMock.setTable('internal_audits', [
    { id: 'ia1', audit_number: 3, title: 'Annual SMS audit', scope: null, areas: ['Training and qualifications'], planned_on: '2026-12-01', auditor_personnel_id: 'p1', status: 'In Progress', summary: null, completed_on: null, cancel_reason: null },
  ]);
  supabaseMock.setTable('internal_audit_findings', [
    { id: 'f1', audit_id: 'ia1', finding_type: 'Nonconformity', area: 'Training and qualifications', description: 'Recurrent training expired for two pilots.', created_at: '2026-12-01T10:00:00Z' },
  ]);
  supabaseMock.setTable('corrective_actions', []);
}

describe('Internal Audits page', () => {
  it('reminds about the yearly audit and blocks completion while a nonconformity has no action', async () => {
    seed();
    renderWithRouter('/sms/audits');
    const user = userEvent.setup();

    expect(await screen.findByText(/No internal audit has been completed yet/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /IA-003 · Annual SMS audit/ }));
    expect(await screen.findByText('Recurrent training expired for two pilots.')).toBeInTheDocument();
    expect(screen.getByText('1 nonconformity needs a corrective action before the audit can be completed.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete Audit' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Cancel Audit' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Add corrective action' }));
    await user.type(screen.getByRole('textbox', { name: /What will change/ }), 'Schedule recurrent training');
    await user.click(screen.getByRole('button', { name: 'Add Action' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'raise_audit_finding_action')?.args).toMatchObject({ target_finding_id: 'f1', title_value: 'Schedule recurrent training' });
  });

  it('counts only actions raised on this audit\'s findings', async () => {
    seed();
    const action = { id: 'ca1', organization_id: 'org-1', action_number: 7, source_type: 'Internal Audit', safety_report_id: null, job_safety_event_id: null, audit_finding_id: 'f1',
      title: 'Schedule recurrent training', description: null, action_type: 'Training', status: 'Open', owner_personnel_id: null, due_date: '2026-12-20',
      completion_notes: null, completed_at: null, verified_at: null, verification_notes: null, cancel_reason: null, created_at: '2026-12-02T10:00:00Z' };
    supabaseMock.setTable('corrective_actions', [action, { ...action, id: 'ca2', action_number: 8, audit_finding_id: 'other-finding', status: 'Cancelled' }]);
    renderWithRouter('/sms/audits');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /IA-003 · Annual SMS audit/ }));
    expect(await screen.findByText('Recurrent training expired for two pilots.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Complete Audit' })).toBeEnabled();
    expect(screen.queryByText(/needs a corrective action/)).not.toBeInTheDocument();
  });

  it('plans an audit and records a finding', async () => {
    seed();
    renderWithRouter('/sms/audits');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Plan an audit' }));
    const form = screen.getByRole('form', { name: 'Internal audit' });
    await user.type(within(form).getByRole('textbox', { name: 'Audit' }), 'Records audit');
    await user.click(within(form).getByRole('checkbox', { name: 'Flight log and records' }));
    await user.click(within(form).getByRole('button', { name: 'Save Audit' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'save_internal_audit')?.args).toMatchObject({ title_value: 'Records audit', areas_value: ['Flight log and records'] });

    await user.click(await screen.findByRole('button', { name: /IA-003 · Annual SMS audit/ }));
    const findingForm = await screen.findByRole('form', { name: 'Audit finding' });
    await user.selectOptions(within(findingForm).getByRole('combobox', { name: 'Finding' }), 'Observation');
    await user.type(within(findingForm).getByRole('textbox', { name: 'What was found' }), 'Checklists are stored in two places.');
    await user.click(within(findingForm).getByRole('button', { name: 'Record Finding' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'record_audit_finding')?.args).toMatchObject({ finding_type_value: 'Observation', area_value: 'Training and qualifications' });
  });
});
