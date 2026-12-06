/**
 * File purpose: Renders the real router and site brief page to guard running, saving, reusing and viewing site briefs.
 * Fallback/error behavior: Supabase is the in-memory stand-in; the function response is a brief built from recorded
 * public-data responses, so no live service is contacted.
 * Known limitation: geolocation is not exercised; browsers ask the user before sharing a location.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId } from '../../../../../test/render';

const JOB_ID = 'b1000000-0000-0000-0000-000000000001';
const job = {
  id: JOB_ID, organization_id: testOrganizationId, name: 'Capitol Mall roof survey', service_type: 'Other',
  location: 'Sacramento, CA', site_address: '650 Capitol Mall, Sacramento, CA 95814', planned_date: null, status: 'Planned'
};

let brief: SiteBrief;

beforeAll(async () => {
  const fixture = loadSiteIntelFixture('sacramento-class-d');
  const now = Date.parse(fixture.recordedAt);
  const parsed = parseSiteBriefRequest(fixture.request, now);
  if (!parsed.ok) throw new Error(parsed.error);
  const result = await buildSiteBrief(parsed.value, { fetch: replayFetch(fixture).fetch, now: () => now, userAgent: 'test' });
  if (!result.ok) throw new Error(result.error);
  brief = result.brief;
});

const snapshot = { id: 'snap-1', createdAt: '2026-12-04T20:45:00.000Z', reused: false };
const summaryRow = {
  id: 'snap-1', job_id: JOB_ID, created_at: '2026-12-04T20:45:00.000Z', planning_date: '2026-12-04', time_zone: 'America/Los_Angeles',
  authorization_status: 'laanc_likely', matched_address: '650 CAPITOL MALL, SACRAMENTO, CA, 95814', latitude: 38.578, longitude: -121.4996, obstacle_radius_nm: 1
};

function respondWithBrief(extra: Record<string, unknown> = { snapshot }) {
  supabaseMock.respondFunction('site-intel', () => ({ data: { ...brief, ...extra, correlationId: 'c-1' }, error: null }));
}

async function openPage() {
  renderWithRouter(`/jobs/${JOB_ID}/site-intel`);
  await screen.findByRole('heading', { level: 1, name: job.name });
}

beforeEach(() => {
  signInCompletedUser();
  supabaseMock.setTable('jobs', [job]);
});

describe('Site brief page', () => {
  it('is reached from the job page and starts with the job site address', async () => {
    const user = userEvent.setup();
    renderWithRouter(`/jobs/${JOB_ID}`);
    await user.click(await screen.findByRole('link', { name: 'Site Brief' }));
    expect(await screen.findByRole('heading', { level: 1, name: job.name })).toBeInTheDocument();
    expect(screen.getByLabelText('Site address')).toHaveValue(job.site_address);
    expect(screen.getByLabelText('Planned flight date')).toHaveValue('');
    expect(await screen.findByText('No briefs saved yet. Run a site brief to save one.')).toBeInTheDocument();
  });

  it('runs a brief for the job, shows it, and confirms it was saved', async () => {
    const user = userEvent.setup();
    respondWithBrief();
    await openPage();
    supabaseMock.setTable('site_intel_snapshots', [{ ...summaryRow, brief }]);

    await user.click(screen.getByRole('button', { name: 'Run site brief' }));

    const summary = await screen.findByRole('region', { name: 'Authorization summary' });
    expect(summary).toHaveTextContent('LAANC likely available up to 400 ft AGL');
    expect(summary).toHaveTextContent('Authorization is required before flight');
    expect(supabaseMock.functionCalls).toEqual([{ name: 'site-intel', body: { jobId: JOB_ID, obstacleRadiusNm: 1, address: job.site_address } }]);
    expect(screen.getByText('Brief saved to this job.')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Warnings' })).getAllByText(/Caution:/).length).toBeGreaterThan(0);
    expect(within(screen.getByRole('region', { name: 'Sunrise and sunset' })).getByText('4:45 PM')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Check before flight' })).getByText(/TFRs and NOTAMs/)).toBeInTheDocument();
    expect(screen.getByText(/Planning aid only/)).toBeInTheDocument();
    // The history list reloads after a new save.
    expect(await within(screen.getByRole('region', { name: 'Saved briefs' })).findByText(/650 CAPITOL MALL/)).toBeInTheDocument();
  });

  it('sends coordinates, the planning date and the radius when they are chosen', async () => {
    const user = userEvent.setup();
    respondWithBrief();
    await openPage();

    await user.click(screen.getByRole('radio', { name: 'Coordinates' }));
    await user.type(screen.getByLabelText('Latitude'), '38.578163');
    await user.type(screen.getByLabelText('Longitude'), '-121.499555');
    await user.type(screen.getByLabelText('Planned flight date'), '2026-12-10');
    await user.selectOptions(screen.getByLabelText('Obstacle search radius'), '2');
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));

    await screen.findByRole('region', { name: 'Authorization summary' });
    expect(supabaseMock.functionCalls[0].body).toEqual({ jobId: JOB_ID, obstacleRadiusNm: 2, latitude: 38.578163, longitude: -121.499555, date: '2026-12-10' });
  });

  it('checks the location before calling the function', async () => {
    const user = userEvent.setup();
    await openPage();
    await user.clear(screen.getByLabelText('Site address'));
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the site address');

    await user.click(screen.getByRole('radio', { name: 'Coordinates' }));
    await user.type(screen.getByLabelText('Latitude'), '95');
    await user.type(screen.getByLabelText('Longitude'), '-121');
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));
    expect(screen.getByRole('alert')).toHaveTextContent('latitude from -90 to 90');
    expect(supabaseMock.functionCalls).toHaveLength(0);
  });

  it('shows the brief but explains when it could not be saved', async () => {
    const user = userEvent.setup();
    respondWithBrief({ snapshot: null, snapshotError: 'Your organization role is read-only for this operation.' });
    await openPage();
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));
    expect(await screen.findByText('Brief not saved: Your organization role is read-only for this operation.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Authorization summary' })).toBeInTheDocument();
  });

  it('shows the function\'s own message when the brief cannot be built', async () => {
    const user = userEvent.setup();
    supabaseMock.respondFunction('site-intel', () => ({
      data: null,
      error: Object.assign(new Error('Edge Function returned a non-2xx status code'), {
        context: new Response(JSON.stringify({ error: 'No match was found for that address. Check the spelling, try a nearby street address, or enter coordinates.' }), { status: 422 })
      }) as unknown as { message: string }
    }));
    await openPage();
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No match was found for that address.');
    expect(screen.queryByRole('region', { name: 'Authorization summary' })).not.toBeInTheDocument();
  });

  it('marks sections that could not be checked', async () => {
    const user = userEvent.setup();
    const withOutage: SiteBrief = { ...brief, sections: { ...brief.sections, obstacles: { status: 'unavailable', source: brief.sections.obstacles.source, fetchedAt: brief.generatedAt, error: 'The source returned HTTP 500.' } } };
    supabaseMock.respondFunction('site-intel', () => ({ data: { ...withOutage, snapshot }, error: null }));
    await openPage();
    await user.click(screen.getByRole('button', { name: 'Run site brief' }));
    const obstacles = await screen.findByRole('region', { name: 'Obstacles' });
    expect(obstacles).toHaveTextContent('Could not be checked (The source returned HTTP 500.). Check it manually.');
  });

  it('opens a saved brief and can fetch fresh data for it', async () => {
    const user = userEvent.setup();
    supabaseMock.setTable('site_intel_snapshots', [{ ...summaryRow, brief }]);
    respondWithBrief({ snapshot: { ...snapshot, id: 'snap-2' } });
    await openPage();

    const history = screen.getByRole('region', { name: 'Saved briefs' });
    expect(await within(history).findByText('LAANC likely')).toBeInTheDocument();
    await user.click(within(history).getByRole('button', { name: 'View' }));

    expect(await screen.findByText(/^Saved brief from Dec 4, 2026/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Authorization summary' })).toHaveTextContent('LAANC likely available up to 400 ft AGL');
    expect(supabaseMock.functionCalls).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Get fresh data' }));
    await waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(1));
    expect(supabaseMock.functionCalls[0].body).toMatchObject({ jobId: JOB_ID, refresh: true });
    expect(await screen.findByText('Brief saved to this job.')).toBeInTheDocument();
  });

  it('refreshes a saved brief with its own location, date and radius, not the form\'s', async () => {
    const user = userEvent.setup();
    const otherSite = { ...summaryRow, id: 'snap-9', matched_address: null, latitude: 38.5126, longitude: -121.4934, planning_date: '2026-12-10', obstacle_radius_nm: 2 };
    supabaseMock.setTable('site_intel_snapshots', [{ ...otherSite, brief }]);
    respondWithBrief();
    await openPage();

    await user.click(await within(screen.getByRole('region', { name: 'Saved briefs' })).findByRole('button', { name: 'View' }));
    await screen.findByText(/^Saved brief from/);
    expect(screen.getByLabelText('Latitude')).toHaveValue('38.5126');
    expect(screen.getByLabelText('Longitude')).toHaveValue('-121.4934');
    expect(screen.getByLabelText('Planned flight date')).toHaveValue('2026-12-10');
    expect(screen.getByLabelText('Obstacle search radius')).toHaveValue('2');

    await user.click(screen.getByRole('button', { name: 'Get fresh data' }));
    await waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(1));
    expect(supabaseMock.functionCalls[0].body).toEqual({ jobId: JOB_ID, obstacleRadiusNm: 2, latitude: 38.5126, longitude: -121.4934, date: '2026-12-10', refresh: true });
  });

  it('flags an old saved brief and refreshes it with the job\'s current address in one tap', async () => {
    const user = userEvent.setup();
    const old = { ...summaryRow, created_at: new Date(Date.now() - 40 * 3600000).toISOString(), request_key: 'v1|address:650 capitol mall, sacramento, ca 95814|date:today|r:1', brief };
    supabaseMock.setTable('site_intel_snapshots', [old]);
    respondWithBrief({ snapshot: { ...snapshot, id: 'snap-3' } });
    await openPage();

    const note = await screen.findByRole('note', { name: 'Brief needs refresh' });
    expect(note).toHaveTextContent('It was run 40 hours ago; briefs older than 24 hours should be refreshed.');
    await user.click(within(note).getByRole('button', { name: 'Refresh' }));

    await waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(1));
    expect(supabaseMock.functionCalls[0].body).toEqual({ jobId: JOB_ID, obstacleRadiusNm: 1, address: job.site_address, refresh: true });
    expect(await screen.findByText('Brief saved to this job.')).toBeInTheDocument();
  });

  it('does not flag a saved brief run in the last 24 hours for the same address', async () => {
    supabaseMock.setTable('site_intel_snapshots', [{ ...summaryRow, created_at: new Date(Date.now() - 2 * 3600000).toISOString(), request_key: 'v1|address:650 capitol mall, sacramento, ca 95814|date:today|r:1', brief }]);
    await openPage();
    expect(await within(screen.getByRole('region', { name: 'Saved briefs' })).findByText('LAANC likely')).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: 'Brief needs refresh' })).not.toBeInTheDocument();
  });

  it('shows a refresh note on the job page only when the latest brief needs one', async () => {
    supabaseMock.setTable('site_intel_snapshots', [{ ...summaryRow, created_at: new Date(Date.now() - 2 * 3600000).toISOString(), request_key: 'v1|address:1 old site rd, sacramento, ca|date:today|r:1' }]);
    renderWithRouter(`/jobs/${JOB_ID}`);
    const note = await screen.findByRole('note', { name: 'Site brief needs refresh' });
    expect(note).toHaveTextContent('The job site address has changed since it was run.');
    expect(within(note).getByRole('link', { name: 'Refresh site brief' })).toHaveAttribute('href', `/jobs/${JOB_ID}/site-intel`);
  });

  it('shows no job page note for a current brief', async () => {
    supabaseMock.setTable('site_intel_snapshots', [{ ...summaryRow, created_at: new Date(Date.now() - 2 * 3600000).toISOString(), request_key: 'v1|address:650 capitol mall, sacramento, ca 95814|date:today|r:1' }]);
    renderWithRouter(`/jobs/${JOB_ID}`);
    await screen.findByRole('link', { name: 'Site Brief' });
    await waitFor(() => expect(supabaseMock.calls.some((call) => call.table === 'site_intel_snapshots')).toBe(true));
    expect(screen.queryByRole('note', { name: 'Site brief needs refresh' })).not.toBeInTheDocument();
  });

  it('reports a job that does not exist or is not visible', async () => {
    renderWithRouter('/jobs/b1000000-0000-0000-0000-0000000000ff/site-intel');
    expect(await screen.findByRole('heading', { name: 'Unable to load site brief' })).toBeInTheDocument();
    expect(screen.getByText('Job not found, or you do not have access to it.')).toBeInTheDocument();
  });
});
