/**
 * File purpose: Smoke-tests the proposal PDF with bid qualification sections end to end against the in-memory Supabase
 * stand-in: the chosen sections print after the acceptance page for the proposal's crew and aircraft, unchosen ones do
 * not, and a certificate of insurance that cannot be downloaded is listed as available on request.
 * Fallback/error behavior: The PDF blob is captured from the download; no file is written and no credentials are used.
 * Known limitation: Checks text content only, not layout. Appending a real certificate is checked in a browser.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';
import { localToday } from '../../compliance/lib/authorizations';
import { generateProposalPdf } from './proposal-pdf';

afterEach(() => vi.restoreAllMocks());

async function pdfText(blob: Blob) {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  return Array.from(raw.matchAll(/<([0-9a-f]*)> Tj/g)).map((match) => match[1].replace(/../g, (pair) => String.fromCharCode(parseInt(pair, 16)))).join(' ');
}

const shift = (days: number) => { const date = new Date(); date.setDate(date.getDate() + days); return localToday(date); };

describe('Proposal PDF qualifications', () => {
  it('prints the chosen qualification sections and lists an unavailable certificate', async () => {
    signInCompletedUser();
    supabaseMock.setTable('proposals', [{
      id: 'prop-1', organization_id: testOrganizationId, user_id: testUserId, proposal_number: 'PRO-1', proposal_name: 'Bridge survey', client_name: 'County Public Works',
      service_type: 'Other', site_address: '1 Main St', deleted_at: null, proposal_amount: 4800, hazard_assessment: [],
      proposal_personnel: [{ personnel_id: 'p1', personnel_name: 'Pat Pilot', proposed_role: 'RPIC', qualifications_summary: null }],
      proposal_equipment: [{ equipment_id: 'd1', equipment_name: 'Agras 1', equipment_type: 'Drone', make: 'DJI', model: 'T50', status: 'Available', purpose: 'Survey' }],
      qualification_sections: ['insurance', 'pilot_certificates', 'aircraft'],
    }]);
    supabaseMock.setTable('personnel', [{ id: 'p1', full_name: 'Pat Pilot', role: 'Remote Pilot in Command', part_107_certificate_number: '4012345', part_107_expiration_date: shift(400), training_expiration_date: null }]);
    supabaseMock.setTable('equipment', [{ id: 'd1', name: 'Agras 1', make: 'DJI', model: 'T50', serial_number: 'SN-77', faa_registration_number: 'FA3XYZ', maintenance_due_date: null }]);
    supabaseMock.setTable('insurance_policies', [{
      id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: 2000000, aggregate_limit: 2000000,
      effective_on: shift(-30), expires_on: shift(300), notes: null, archived_at: null,
      certificate_path: `${testOrganizationId}/pol1/coi.pdf`, certificate_file_name: 'coi.pdf', certificate_mime_type: 'application/pdf', certificate_uploaded_at: '2026-12-01T00:00:00Z',
    }]);
    supabaseMock.setTable('insurance_additional_insureds', []);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let captured: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { captured = blob as Blob; return 'blob:proposal'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    await generateProposalPdf('prop-1');
    expect(captured).not.toBeNull();
    const text = await pdfText(captured as unknown as Blob);
    const acceptance = text.indexOf('ACCEPTANCE');
    const qualifications = text.indexOf('QUALIFICATIONS');
    expect(acceptance).toBeGreaterThan(-1);
    expect(qualifications).toBeGreaterThan(acceptance);
    for (const expected of [
      'PILOT CERTIFICATES & CURRENCY', 'Pat Pilot (RPIC)', '4012345', 'AIRCRAFT REGISTRATION & MAINTENANCE', 'SN-77', 'FA3XYZ',
      'INSURANCE', '$2,000,000 per occurrence', 'County Public Works can be provided on award.', 'CERTIFICATE OF INSURANCE', 'Could not be attached; available on request.',
    ]) expect(text).toContain(expected);
    for (const absent of ['TRAINING & QUALIFICATIONS', 'SAFETY RECORD', 'WAIVERS & AUTHORIZATIONS']) expect(text).not.toContain(absent);
  });
});
