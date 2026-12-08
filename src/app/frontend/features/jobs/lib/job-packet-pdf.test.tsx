/**
 * File purpose: Smoke-tests the job packet PDF end to end against the in-memory Supabase stand-in: it builds, downloads, and prints the
 * crew training, flight log, authorization, insurance, post-incident checklist, and corrective action sections.
 * Fallback/error behavior: The PDF blob is captured from the download; no file is written and no credentials are used.
 * Known limitation: Checks text content only, not layout.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';
import { generateJobPacketPdf } from './proposal-pdf';

afterEach(() => vi.restoreAllMocks());

/** Text drawn in the PDF; each string is a hex operand of a Tj operator. */
async function pdfText(blob: Blob) {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  return Array.from(raw.matchAll(/<([0-9a-f]*)> Tj/g)).map((match) => match[1].replace(/../g, (pair) => String.fromCharCode(parseInt(pair, 16)))).join(' ');
}

describe('Job packet PDF', () => {
  it('prints the Phase 2 and Phase 3 sections', async () => {
    signInCompletedUser();
    supabaseMock.setTable('jobs', [{ id: 'job-1', organization_id: testOrganizationId, user_id: testUserId, name: 'Vineyard spray', service_type: 'Agricultural spraying', location: 'Lodi', planned_date: '2026-12-01', status: 'Complete', source_proposal_id: null, source_proposal_number: null, client_name: 'Sutter Farms LLC', site_address: '1 Vine Rd' }]);
    supabaseMock.setTable('job_personnel', [{ job_id: 'job-1', assigned_role: 'RPIC', personnel: { id: 'p1', full_name: 'Pat Pilot', role: 'Remote Pilot in Command', part_107_certificate_number: '4012345', part_107_expiration_date: '2099-01-01', training_expiration_date: null, status: 'Active' } }]);
    supabaseMock.setTable('pilot_qualifications', [{ id: 'q1', personnel_id: 'p1', aircraft_class: 'Heavy multirotor', tier: 'Qualified', max_wind_mph: '20', notes: null, granted_at: 'x', revoked_at: null, revoke_reason: null }]);
    supabaseMock.setTable('job_flights', [{ job_id: 'job-1', flight_number: 7, takeoff_at: '2026-12-01T16:00:00Z', duration_minutes: '25.0', had_anomaly: true, anomaly_description: 'Lost link 5 s', voided_at: null, pilot: { full_name: 'Pat Pilot' }, aircraft: { name: 'Sprayer 1' } }]);
    supabaseMock.setTable('job_safety_events', [{ job_id: 'job-1', category: 'Equipment', description: 'Lost link', immediate_actions_taken: 'RTH', outcome: 'Resolved', created_at: '2026-12-01T17:00:00Z', occurred_at: '2026-12-01T16:10:00Z', faa_report_deadline: null, faa_reported_at: null, faa_report_reference: null, post_incident_checklist: { scene_made_safe: 'done' }, post_incident_notes: null }]);
    supabaseMock.setTable('corrective_actions', [{ job_id: 'job-1', action_number: 4, title: 'Move ground station higher', status: 'Open', due_date: '2026-12-20', verified_at: null, cancelled_at: null }]);
    supabaseMock.setTable('job_authorizations', [{ job_id: 'job-1', operating_authorizations: { reference_number: '107W-001', authorization_type: 'Part 107 waiver', title: 'Over people', conditions: 'Category 2 only', effective_on: '2026-01-01', expires_on: '2027-01-01', revoked_at: null } }]);
    supabaseMock.setTable('insurance_policies', [{ id: 'pol1', coverage_type: 'Aviation liability', carrier: 'Global Aerospace', policy_number: 'AV-9', per_occurrence_limit: 1000000, aggregate_limit: 2000000, effective_on: '2026-01-01', expires_on: '2026-12-31', notes: null, archived_at: '2026-12-20T12:00:00Z' }]);
    // Archived and removed after the job date: the packet still shows the coverage the job had.
    supabaseMock.setTable('insurance_additional_insureds', [{ id: 'i1', policy_id: 'pol1', client_name: 'Sutter Farms, LLC', endorsement_reference: 'CG 20 26', removed_at: '2026-12-15T12:00:00Z' }]);

    let captured: Blob | null = null;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { captured = blob as Blob; return 'blob:packet'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    await generateJobPacketPdf('job-1');
    expect(captured).not.toBeNull();
    const text = await pdfText(captured as unknown as Blob);
    for (const expected of [
      'CREW TRAINING & QUALIFICATIONS', 'Heavy multirotor: Qualified (max wind 20 mph)', 'FLIGHT LOG', 'Lost link 5 s', 'AUTHORIZATIONS', '107W-001', 'Category 2 only',
      'INSURANCE', 'Global Aerospace AV-9 - $1,000,000 per occurrence', 'Sutter Farms LLC named (CG 20 26)', '1 of 8 addressed', 'CORRECTIVE ACTIONS', 'CA-004', 'Move ground station higher',
    ]) expect(text).toContain(expected);
  });
});
