/**
 * File purpose: Verifies the authorization and insurance register: status badges, hiding past records, Safety Manager edits, revoking, additional insureds,
 * and certificate of insurance upload, view, replace, and remove.
 * Fallback/error behavior: Register rows and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Who may change the register is enforced by the database and covered by supabase/tests/authorizations_and_insurance_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';
import { localToday } from '../lib/authorizations';

const shift = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return localToday(date); };
const base = { issued_by: 'FAA', waived_regulations: '107.39', conditions: 'Category 2 only', revoked_at: null, revoke_reason: null, operating_authorization_pilots: [{ personnel_id: 'p1' }], operating_authorization_aircraft: [] };

function seed(manager: boolean) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: manager, error: null }));
  supabaseMock.setTable('operating_authorizations', [
    { ...base, id: 'a1', register_number: 1, authorization_type: 'Part 107 waiver', reference_number: '107W-001', title: 'Operations over people', effective_on: shift(-100), expires_on: shift(10) },
    { ...base, id: 'a2', register_number: 2, authorization_type: 'COA', reference_number: 'COA-OLD', title: 'Old COA', effective_on: shift(-400), expires_on: shift(-5) },
  ]);
  supabaseMock.setTable('insurance_policies', [
    { id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: '1000000', aggregate_limit: null, effective_on: shift(-10), expires_on: shift(300), notes: null, archived_at: null },
  ]);
  supabaseMock.setTable('insurance_additional_insureds', [{ id: 'i1', policy_id: 'pol1', client_name: 'Caltrans District 3', endorsement_reference: 'CG 20 26', removed_at: null }]);
  supabaseMock.setTable('personnel', [{ id: 'p1', full_name: 'Pat Pilot', role: 'Remote Pilot in Command', archived_at: null }]);
  supabaseMock.setTable('equipment', [{ id: 'd1', name: 'Sprayer 1', equipment_type: 'Drone' }]);
}

describe('Authorizations & Insurance register', () => {
  it('shows current records with their status and hides expired ones until asked', async () => {
    seed(false);
    renderWithRouter('/compliance');
    const user = userEvent.setup();

    const item = (await screen.findByText('107W-001 · Operations over people')).closest('li') as HTMLElement;
    expect(within(item).getByText('Expiring')).toBeInTheDocument();
    expect(within(item).getByText(/Pilots: Pat Pilot · Aircraft: any/)).toBeInTheDocument();
    expect(screen.queryByText(/COA-OLD/)).not.toBeInTheDocument();
    expect(screen.getByText(/\$1,000,000 per occurrence/)).toBeInTheDocument();
    expect(screen.getByText(/Caltrans District 3 \(CG 20 26\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add authorization' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Show expired/ }));
    expect(screen.getByText('COA-OLD · Old COA')).toBeInTheDocument();
  });

  it('lets a Safety Manager add an authorization with approved pilots and aircraft', async () => {
    seed(true);
    renderWithRouter('/compliance');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Add authorization' }));
    const form = screen.getByRole('form', { name: 'Authorization' });
    await user.click(within(form).getByRole('button', { name: 'Add to Register' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the authorization or waiver number.');

    await user.type(within(form).getByRole('textbox', { name: 'Number' }), '107W-2026-77');
    await user.type(within(form).getByRole('textbox', { name: 'Title' }), 'Night and BVLOS');
    await user.type(within(form).getByLabelText('Effective'), '2026-12-01');
    await user.click(within(form).getByRole('checkbox', { name: 'Pat Pilot' }));
    await user.click(within(form).getByRole('checkbox', { name: 'Sprayer 1' }));
    await user.click(within(form).getByRole('button', { name: 'Add to Register' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'save_operating_authorization')?.args).toMatchObject({
      target_authorization_id: null, authorization_type_value: 'Part 107 waiver', reference_number_value: '107W-2026-77', title_value: 'Night and BVLOS',
      effective_on_value: '2026-12-01', expires_on_value: undefined, issued_by_value: 'FAA', pilot_ids: ['p1'], aircraft_ids: ['d1'],
    });
  });

  it('requires a reason to revoke and records additional insureds', async () => {
    seed(true);
    renderWithRouter('/compliance');
    const user = userEvent.setup();

    const item = (await screen.findByText('107W-001 · Operations over people')).closest('li') as HTMLElement;
    await user.click(within(item).getByRole('button', { name: 'Revoke' }));
    await user.click(within(item).getByRole('button', { name: 'Revoke' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason');
    await user.type(within(item).getByRole('textbox', { name: 'Reason for revoking' }), 'Superseded');
    await user.click(within(item).getByRole('button', { name: 'Revoke' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'revoke_operating_authorization')?.args).toEqual({ target_authorization_id: 'a1', reason: 'Superseded' });

    await user.click(screen.getByRole('button', { name: '+ Additional insured' }));
    await user.type(screen.getByRole('textbox', { name: 'Client name' }), 'Sutter Farms LLC');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'set_additional_insured')?.args).toEqual({
      target_policy_id: 'pol1', client_name_value: 'Sutter Farms LLC', endorsement_reference_value: undefined,
    });
  });

  it('lets a Safety Manager upload and attach a certificate of insurance', async () => {
    seed(true);
    supabaseMock.respondRpc('set_insurance_certificate', () => ({ data: null, error: null }));
    renderWithRouter('/compliance');
    const user = userEvent.setup();

    const group = await screen.findByRole('group', { name: 'Certificate of insurance for AV-9' });
    expect(within(group).getByText(/Not uploaded/)).toBeInTheDocument();
    const file = new File(['%PDF-1.7 certificate'], 'ACORD 25.pdf', { type: 'application/pdf' });
    await user.upload(within(group).getByLabelText('Upload certificate for AV-9'), file);

    expect(await screen.findByRole('status')).toHaveTextContent('Certificate attached to Global Aerospace AV-9.');
    const upload = supabaseMock.storageCalls.find((call) => call.method === 'upload');
    expect(upload?.bucket).toBe('insurance-certificates');
    expect(upload?.paths[0]).toMatch(/^org-1\/pol1\/.+-ACORD-25\.pdf$/);
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'set_insurance_certificate')?.args).toEqual({
      target_policy_id: 'pol1', storage_path_value: upload?.paths[0], file_name_value: 'ACORD 25.pdf', mime_type_value: 'application/pdf',
    });
  });

  it('removes the uploaded file when attaching the certificate fails, and refuses other file types', async () => {
    seed(true);
    supabaseMock.respondRpc('set_insurance_certificate', () => ({ data: null, error: { message: 'Policy not found, or it has been archived.' } }));
    renderWithRouter('/compliance');
    const user = userEvent.setup({ applyAccept: false });

    const group = await screen.findByRole('group', { name: 'Certificate of insurance for AV-9' });
    await user.upload(within(group).getByLabelText('Upload certificate for AV-9'), new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/PNG, JPEG, and WebP/);
    expect(supabaseMock.storageCalls).toEqual([]);

    await user.upload(within(group).getByLabelText('Upload certificate for AV-9'), new File(['%PDF-1.7'], 'coi.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Policy not found, or it has been archived.');
    const [upload, remove] = supabaseMock.storageCalls;
    expect(remove).toEqual({ bucket: 'insurance-certificates', method: 'remove', paths: upload.paths });
  });

  it('shows an attached certificate with view, replace, and remove actions', async () => {
    seed(true);
    supabaseMock.setTable('insurance_policies', [
      { id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: '1000000', aggregate_limit: null, effective_on: shift(-10), expires_on: shift(300), notes: null, archived_at: null,
        certificate_path: 'org-1/pol1/x-coi.pdf', certificate_file_name: 'coi.pdf', certificate_mime_type: 'application/pdf', certificate_uploaded_at: '2026-12-01T10:00:00Z' },
    ]);
    renderWithRouter('/compliance');
    const user = userEvent.setup();

    const group = await screen.findByRole('group', { name: 'Certificate of insurance for AV-9' });
    expect(within(group).getByText('coi.pdf (uploaded 2026-12-01)')).toBeInTheDocument();
    expect(within(group).getByLabelText('Replace certificate for AV-9')).toBeInTheDocument();
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
    await user.click(within(group).getByRole('button', { name: 'View' }));
    expect(opened).toHaveBeenCalledWith('https://storage.test/insurance-certificates/org-1/pol1/x-coi.pdf?signed', '_blank', 'noopener');
    opened.mockRestore();
    await user.click(within(group).getByRole('button', { name: 'Remove' }));
    expect(supabaseMock.rpcCalls.find((call) => call.name === 'set_insurance_certificate')?.args).toEqual({ target_policy_id: 'pol1' });
  });
});
