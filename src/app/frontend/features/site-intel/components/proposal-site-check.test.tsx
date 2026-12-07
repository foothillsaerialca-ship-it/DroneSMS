/**
 * File purpose: Renders the real proposal page to guard the "Check site" panel: suggestions from the site brief for the
 * Airspace Review fields, applying them, and saving the check with the proposal so it carries over to the job.
 * Fallback/error behavior: Supabase is the in-memory stand-in; the brief is built from recorded public-data responses.
 * Known limitation: only the Airspace Review fields are asserted; the rest of the proposal form has its own coverage.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';

let brief: SiteBrief;
const ADDRESS = '650 Capitol Mall, Sacramento, CA 95814';
const PROPOSAL_ID = '42000000-0000-0000-0000-000000000001';

beforeAll(async () => {
  const fixture = loadSiteIntelFixture('sacramento-class-d');
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(fixture.request, now);
  if (!parsed.ok) throw new Error(parsed.error);
  const result = await buildSiteBrief(parsed.value, { fetch: replayFetch(fixture).fetch, now: () => now, userAgent: 'test' });
  if (!result.ok) throw new Error(result.error);
  brief = result.brief;
});

beforeEach(() => {
  signInCompletedUser();
});

function respondWithBrief(saved: boolean) {
  supabaseMock.respondFunction('site-intel', () => ({
    data: { ...brief, snapshot: saved ? { id: 'snap-1', createdAt: new Date().toISOString(), reused: false } : null },
    error: null
  }));
}

describe('Check site on the proposal', () => {
  it('suggests the airspace answers for a new proposal and saves the check with the proposal', async () => {
    const user = userEvent.setup();
    respondWithBrief(false);
    supabaseMock.respond((call) => (call.table === 'proposals' && call.operation === 'insert' ? { data: { id: PROPOSAL_ID }, error: null } : undefined));
    renderWithRouter('/proposals/new');

    const panel = await screen.findByRole('region', { name: 'Site check' });
    expect(within(panel).getByRole('button', { name: 'Check site' })).toBeDisabled();
    await user.type(screen.getByLabelText('Site Address'), ADDRESS);
    await user.click(within(panel).getByRole('button', { name: 'Check site' }));

    expect(await within(panel).findByRole('listitem', { name: 'Suggestion for Airspace Classification' })).toHaveTextContent('Airspace Classification: Class D');
    expect(supabaseMock.functionCalls).toEqual([{ name: 'site-intel', body: { obstacleRadiusNm: 1, address: ADDRESS, refresh: true } }]);
    expect(within(panel).getByLabelText('Site check result')).toHaveTextContent('It will be saved with the proposal when you save it.');
    // Nothing changes until a suggestion is applied.
    expect(screen.getByLabelText('Airspace Classification')).toHaveValue('Not reviewed');

    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));
    expect(screen.getByLabelText('Airspace Classification')).toHaveValue('Class D');
    expect(screen.getByLabelText('LAANC Required')).toHaveValue('Yes');
    expect(screen.getByLabelText('Additional Authorization Required')).toHaveValue('No');
    expect((screen.getByLabelText('Relevant Airport / Heliport') as HTMLInputElement).value).toMatch(/\(SAC\)/);
    expect(within(panel).getAllByText('Applied').length).toBeGreaterThanOrEqual(4);

    await user.type(screen.getByLabelText('Client Name'), 'State of California');
    await user.type(screen.getByLabelText('Proposal Name'), 'Capitol Mall roof survey');
    await user.click(screen.getByRole('button', { name: 'Save Proposal' }));

    await vi.waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(2));
    expect(supabaseMock.functionCalls[1]).toEqual({ name: 'site-intel', body: { proposalId: PROPOSAL_ID, obstacleRadiusNm: 1, address: ADDRESS } });
    const insert = supabaseMock.writes().find((call) => call.table === 'proposals' && call.operation === 'insert');
    expect(insert?.payload).toMatchObject({ airspace_class: 'Class D', laanc_required: true, additional_authorization_required: false, organization_id: testOrganizationId, user_id: testUserId });
  });

  it('opens the saved proposal with a warning when its site check could not be saved with it', async () => {
    const user = userEvent.setup();
    let calls = 0;
    supabaseMock.respondFunction('site-intel', () => {
      calls += 1;
      return calls === 1 ? { data: { ...brief, snapshot: null }, error: null } : { data: null, error: { message: 'Edge Function returned a non-2xx status code' } };
    });
    supabaseMock.respond((call) => (call.table === 'proposals' && call.operation === 'insert' ? { data: { id: PROPOSAL_ID }, error: null } : undefined));
    renderWithRouter('/proposals/new');

    const panel = await screen.findByRole('region', { name: 'Site check' });
    await user.type(screen.getByLabelText('Site Address'), ADDRESS);
    await user.click(within(panel).getByRole('button', { name: 'Check site' }));
    await within(panel).findByLabelText('Site check result');
    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));
    await user.type(screen.getByLabelText('Client Name'), 'State of California');
    await user.type(screen.getByLabelText('Proposal Name'), 'Capitol Mall roof survey');
    // The saved proposal, as the edit page will load it.
    supabaseMock.setTable('proposals', [{
      id: PROPOSAL_ID, organization_id: testOrganizationId, user_id: testUserId, client_name: 'State of California', proposal_name: 'Capitol Mall roof survey',
      service_type: 'Other', site_address: ADDRESS, status: 'Draft', hazard_assessment: [], proposal_equipment: [], proposal_personnel: [], laanc_required: true, additional_authorization_required: false
    }]);
    await user.click(screen.getByRole('button', { name: 'Save Proposal' }));

    await vi.waitFor(() => expect(screen.getByTestId('current-location')).toHaveTextContent(`/proposals/${PROPOSAL_ID}/edit`));
    const reopened = await screen.findByRole('region', { name: 'Site check' });
    expect(await within(reopened).findByRole('alert')).toHaveTextContent('The proposal was saved, but its site check was not: The site brief could not be loaded.');
  });

  it('shows the saved check on an existing proposal, saves each new check, and flags a changed address', async () => {
    const user = userEvent.setup();
    supabaseMock.setTable('proposals', [{
      id: PROPOSAL_ID, organization_id: testOrganizationId, user_id: testUserId, client_name: 'State of California', proposal_name: 'Capitol Mall roof survey',
      service_type: 'Other', site_address: ADDRESS, status: 'Draft', hazard_assessment: [], proposal_equipment: [], proposal_personnel: [], laanc_required: false, additional_authorization_required: false
    }]);
    supabaseMock.setTable('site_intel_snapshots', [{
      id: 'snap-0', proposal_id: PROPOSAL_ID, job_id: null, created_at: '2026-12-04T20:00:00.000Z', obstacle_radius_nm: 1,
      request_key: `v1|address:${ADDRESS.toLowerCase()}|date:today|r:1`, brief
    }]);
    respondWithBrief(true);
    renderWithRouter(`/proposals/${PROPOSAL_ID}/edit`);

    const panel = await screen.findByRole('region', { name: 'Site check' });
    expect(await within(panel).findByLabelText('Site check result')).toHaveTextContent('Saved with this proposal; it carries over to the job.');
    expect(within(panel).queryByRole('note', { name: 'Site check out of date' })).not.toBeInTheDocument();

    const address = screen.getByLabelText('Site Address');
    await user.clear(address);
    await user.type(address, '1 Main St, Fresno, CA');
    expect(within(panel).getByRole('note', { name: 'Site check out of date' })).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: 'Check site' }));
    await vi.waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(1));
    expect(supabaseMock.functionCalls[0].body).toEqual({ proposalId: PROPOSAL_ID, obstacleRadiusNm: 1, address: '1 Main St, Fresno, CA', refresh: true });
    await vi.waitFor(() => expect(within(panel).queryByRole('note', { name: 'Site check out of date' })).not.toBeInTheDocument());
  });

  it('explains a failed check and leaves the fields alone', async () => {
    const user = userEvent.setup();
    supabaseMock.respondFunction('site-intel', () => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code' } }));
    renderWithRouter('/proposals/new');
    const panel = await screen.findByRole('region', { name: 'Site check' });
    await user.type(screen.getByLabelText('Site Address'), ADDRESS);
    await user.click(within(panel).getByRole('button', { name: 'Check site' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('The site brief could not be loaded.');
    expect(screen.getByLabelText('Airspace Classification')).toHaveValue('Not reviewed');
  });
});
