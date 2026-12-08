/**
 * File purpose: Verifies the job's authorizations and insurance panel: Ready to Operate problem preview, linking, the JHA prompt, and coverage for the job date.
 * Fallback/error behavior: Register, job, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: The database check at Ready to Operate is covered by supabase/tests/authorizations_and_insurance_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';
import { localToday } from '../../compliance/lib/authorizations';
import { JobAuthorizations } from './job-authorizations';

const shift = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return localToday(date); };
const base = { issued_by: null, waived_regulations: null, conditions: null, revoked_at: null, revoke_reason: null, effective_on: shift(-30), expires_on: shift(200) };

function seed({ linked = true, required = 'No', insured = true } = {}) {
  signInCompletedUser();
  supabaseMock.setTable('operating_authorizations', [
    { ...base, id: 'a1', register_number: 1, authorization_type: 'Part 107 waiver', reference_number: '107W-001', title: 'Over people', conditions: 'Category 2 only',
      operating_authorization_pilots: [{ personnel_id: 'p-other' }], operating_authorization_aircraft: [{ equipment_id: 'd1' }] },
    { ...base, id: 'a2', register_number: 2, authorization_type: 'COA', reference_number: 'COA-9', title: 'Night', operating_authorization_pilots: [], operating_authorization_aircraft: [] },
  ]);
  supabaseMock.setTable('job_authorizations', linked ? [{ job_id: 'job-1', authorization_id: 'a1' }] : []);
  supabaseMock.setTable('job_personnel', [{ job_id: 'job-1', personnel_id: 'p1', assigned_role: 'RPIC' }]);
  supabaseMock.setTable('job_equipment', [
    { job_id: 'job-1', equipment_id: 'd1', equipment: { id: 'd1', name: 'Sprayer 1', equipment_type: 'Drone' } },
    { job_id: 'job-1', equipment_id: 'd2', equipment: { id: 'd2', name: 'Mapper 2', equipment_type: 'Drone' } },
  ]);
  supabaseMock.setTable('jha_assessments', [{ job_id: 'job-1', additional_authorization_required: required }]);
  supabaseMock.setTable('insurance_policies', [
    { id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: 1000000, aggregate_limit: null, effective_on: shift(-10), expires_on: shift(300), notes: null, archived_at: null },
  ]);
  supabaseMock.setTable('insurance_additional_insureds', insured ? [{ id: 'i1', policy_id: 'pol1', client_name: 'SUTTER FARMS, LLC', endorsement_reference: 'CG 20 26', removed_at: null }] : []);
}

const mount = (onLinksChanged?: () => void) => renderWithRouter('/jobs/job-1/hub', <JobAuthorizations jobId="job-1" clientName="Sutter Farms LLC" plannedDate={null} onLinksChanged={onLinksChanged} />);

describe('Job authorizations and insurance', () => {
  it('previews the Ready to Operate problems for a linked authorization', async () => {
    seed();
    mount();
    const item = (await screen.findByText('107W-001 · Over people')).closest('li') as HTMLElement;
    expect(within(item).getByText('The assigned RPIC is not an approved pilot on 107W-001.')).toBeInTheDocument();
    expect(within(item).getByText('Mapper 2 is not an approved aircraft on 107W-001.')).toBeInTheDocument();
    expect(within(item).queryByText(/Sprayer 1 is not/)).not.toBeInTheDocument();
    expect(screen.getByText(/Aviation liability: Global Aerospace AV-9/)).toBeInTheDocument();
    expect(screen.getByText('Sutter Farms LLC is named as additional insured (CG 20 26).')).toBeInTheDocument();
  });

  it('prompts when the JHA needs an authorization and links one from the register', async () => {
    seed({ linked: false, required: 'Yes', insured: false });
    const onLinksChanged = vi.fn();
    mount(onLinksChanged);
    const user = userEvent.setup();
    expect(await screen.findByText(/The JHA says additional authorization is required/)).toBeInTheDocument();
    expect(screen.getByText(/Sutter Farms LLC is not named as additional insured/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose an authorization from the register.');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Authorization to link' }), 'a2');
    await user.click(screen.getByRole('button', { name: 'Link' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'set_job_authorization')?.args).toEqual({ target_job_id: 'job-1', target_authorization_id: 'a2', linked: true });
    expect(onLinksChanged).toHaveBeenCalledTimes(1);
  });
});
