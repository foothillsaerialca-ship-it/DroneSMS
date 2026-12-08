/**
 * File purpose: Verifies "Qualifications to Include" on the proposal form: choosing sections and the warnings shown
 * for missing or expired crew, aircraft, and insurance records.
 * Fallback/error behavior: Records come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: What each section prints is covered by features/jobs/lib/bid-qualifications.test.ts.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { signInCompletedUser } from '../../../../../test/render';
import { localToday } from '../../compliance/lib/authorizations';
import type { QualificationSectionKey } from '../lib/bid-qualifications';
import { ProposalQualifications } from './proposal-qualifications';

const shift = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return localToday(date); };

function Harness({ initial = [] as QualificationSectionKey[] }) {
  const [selected, setSelected] = useState<QualificationSectionKey[]>(initial);
  return (
    <>
      <ProposalQualifications
        selected={selected}
        onChange={setSelected}
        personnel={[{ personnel_id: 'p1', personnel_name: 'Pat Pilot', proposed_role: 'RPIC', qualifications_summary: null }]}
        equipment={[{ equipment_id: 'd1', equipment_name: 'Agras 1', equipment_type: 'Drone', make: 'DJI', model: 'T50', status: 'Available', purpose: '' }]}
        clientName="County Public Works"
      />
      <output aria-label="chosen">{selected.join(',')}</output>
    </>
  );
}

function seed() {
  signInCompletedUser();
  supabaseMock.setTable('personnel', [{ id: 'p1', full_name: 'Pat Pilot', role: 'Remote Pilot in Command', part_107_certificate_number: '', part_107_expiration_date: shift(-3), training_expiration_date: null }]);
  supabaseMock.setTable('equipment', [{ id: 'd1', name: 'Agras 1', make: 'DJI', model: 'T50', serial_number: 'SN-1', faa_registration_number: null, maintenance_due_date: null }]);
  supabaseMock.setTable('insurance_policies', [{ id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: null, aggregate_limit: null, effective_on: shift(-10), expires_on: shift(300), notes: null, archived_at: null, certificate_path: null, certificate_file_name: null, certificate_mime_type: null, certificate_uploaded_at: null }]);
}

describe('Qualifications to Include', () => {
  it('records the chosen sections in print order', async () => {
    seed();
    render(<Harness />);
    const user = userEvent.setup();

    await user.click(screen.getByRole('checkbox', { name: /Insurance/ }));
    await user.click(screen.getByRole('checkbox', { name: /Pilot certificates & currency/ }));
    expect(screen.getByLabelText('chosen')).toHaveTextContent('insurance,pilot_certificates');
    await user.click(screen.getByRole('checkbox', { name: /Insurance/ }));
    expect(screen.getByLabelText('chosen')).toHaveTextContent(/^pilot_certificates$/);
  });

  it('warns about missing certificates, expired training, and unregistered aircraft for the chosen sections only', async () => {
    seed();
    render(<Harness initial={['pilot_certificates', 'aircraft', 'insurance']} />);

    const pilots = await screen.findByRole('list', { name: 'Pilot certificates & currency warnings' });
    expect(within(pilots).getByText('Pat Pilot: Part 107 certificate number not recorded.')).toBeInTheDocument();
    expect(within(pilots).getByText(`Pat Pilot: recurrent training expired ${shift(-3)}.`)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Aircraft registration & maintenance warnings' })).toHaveTextContent('Agras 1: FAA registration number not recorded.');
    const insurance = screen.getByRole('list', { name: 'Insurance warnings' });
    expect(insurance).toHaveTextContent('Aviation liability (AV-9): no certificate uploaded.');
    expect(insurance).toHaveTextContent('County Public Works is not named as additional insured');
    expect(screen.queryByRole('list', { name: 'Training & qualifications warnings' })).not.toBeInTheDocument();
  });
});
