/**
 * File purpose: Renders the real JHA page to guard site brief suggestions in the Site Conditions and Airspace steps.
 * Fallback/error behavior: Supabase is the in-memory stand-in; the saved brief is built from recorded public-data responses.
 * Known limitation: only the fields the suggestions touch are asserted; the rest of the JHA is covered by its own tests.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildSiteBrief } from '../../../../../../supabase/functions/site-intel/lib/brief.ts';
import { parseSiteBriefRequest } from '../../../../../../supabase/functions/site-intel/lib/request.ts';
import type { SiteBrief } from '../../../../../../supabase/functions/site-intel/lib/types.ts';
import { loadSiteIntelFixture, replayFetch } from '../../../../../test/site-intel-replay';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';
import { jhaJob, savedAssessment } from '../../../../../test/fixtures/hazard-assessment';

type User = ReturnType<typeof userEvent.setup>;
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

const ADDRESS = '100 Example Way, Fresno, CA';

/** Saves a brief to the test job; by default it was run just now, for the job's date and address. */
function saveBrief(options: { planningDate?: string; createdAt?: string; address?: string; radiusNm?: number; brief?: SiteBrief } = {}) {
  const planningDate = options.planningDate ?? '2026-12-04';
  const radius = options.radiusNm ?? 1;
  supabaseMock.setTable('site_intel_snapshots', [{
    id: 'snap-1', job_id: jhaJob.id, created_at: options.createdAt ?? new Date().toISOString(), obstacle_radius_nm: radius,
    request_key: `v1|address:${(options.address ?? ADDRESS).toLowerCase()}|date:${planningDate}|r:${radius}`, brief: { ...(options.brief ?? brief), planningDate }
  }]);
}

async function openStep(user: User, step: 'Site Conditions' | 'Airspace') {
  renderWithRouter(`/jobs/${jhaJob.id}/templates/jha`);
  await screen.findByRole('heading', { name: 'Job Hazard Analysis' });
  await user.click(within(screen.getByRole('navigation', { name: 'JHA progress' })).getByRole('button', { name: new RegExp(step) }));
  await screen.findByRole('heading', { level: 2, name: step });
}

function jhaWrites() {
  return supabaseMock.writes().filter((call) => call.table === 'jha_assessments');
}

// The job is planned for 2026-12-04. Pin "now" the day before it so the date stays within what the site-intel function
// accepts (past week to about a year ahead); otherwise a refresh correctly leaves out a long-past date and the
// assertions below would depend on the day the suite runs. Only Date is faked; userEvent and waitFor keep real timers.
const NOW = '2026-12-03T18:00:00.000Z';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  signInCompletedUser();
  supabaseMock.setTable('jobs', [{ ...jhaJob, planned_date: '2026-12-04' }]);
  supabaseMock.setTable('jha_assessments', [savedAssessment]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('JHA suggestions from the site brief', () => {
  it('suggests site conditions and applies one only when asked, without saving', async () => {
    const user = userEvent.setup();
    saveBrief();
    await openStep(user, 'Site Conditions');

    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });
    const savesBefore = jhaWrites().length;
    const windSuggestion = within(panel).getByRole('listitem', { name: 'Suggestion for Wind speed (MPH)' });
    const expectedWind = String(brief.sections.weather.data?.forecast.maxWindMph);
    expect(windSuggestion).toHaveTextContent(`Wind speed (MPH): ${expectedWind}`);
    expect(screen.getByLabelText(/^Wind speed \(MPH\)/)).toHaveValue(null);

    await user.click(within(windSuggestion).getByRole('button', { name: `Apply Wind speed (MPH): ${expectedWind}` }));
    expect(screen.getByLabelText(/^Wind speed \(MPH\)/)).toHaveValue(Number(expectedWind));
    expect(within(windSuggestion).getByText('Applied')).toBeInTheDocument();
    expect(jhaWrites()).toHaveLength(savesBefore);
  });

  it('applies all airspace suggestions with the answers the Part 107 checks expect', async () => {
    const user = userEvent.setup();
    saveBrief();
    await openStep(user, 'Airspace');

    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });
    const savesBefore = jhaWrites().length;
    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));

    expect(screen.getByLabelText(/^FAA Airspace Class/)).toHaveValue('D');
    expect(screen.getByLabelText(/^LAANC Required/)).toHaveValue('Yes');
    expect(screen.getByLabelText(/^Additional Authorization Required/)).toHaveValue('No');
    expect((screen.getByLabelText(/^Relevant Airport \/ Heliport/) as HTMLInputElement).value).toMatch(/^Sacramento Exec \(SAC\), 3\.\d nm SW; heliport /);
    expect(screen.getByLabelText(/^Known Airspace Restrictions/)).toHaveValue('None found in FAA data. TFRs and NOTAMs to be checked before flight.');
    expect(within(panel).queryByRole('button', { name: /^Apply all/ })).not.toBeInTheDocument();
    expect(jhaWrites()).toHaveLength(savesBefore);
  });

  it('records which saved brief was applied when the JHA is saved, so the job packet can show it', async () => {
    const user = userEvent.setup();
    saveBrief();
    await openStep(user, 'Airspace');
    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });

    await user.click(screen.getByRole('button', { name: 'Save Progress' }));
    await vi.waitFor(() => expect(jhaWrites().length).toBeGreaterThan(0));
    expect(jhaWrites().at(-1)?.payload).toMatchObject({ site_brief_snapshot_id: null });

    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));
    const savesBefore = jhaWrites().length;
    await user.click(screen.getByRole('button', { name: 'Save Progress' }));
    await vi.waitFor(() => expect(jhaWrites()).toHaveLength(savesBefore + 1));
    expect(jhaWrites().at(-1)?.payload).toMatchObject({ site_brief_snapshot_id: 'snap-1', faa_airspace_class: 'D' });
  });

  it('clears the recorded brief when suggestions come from a refresh that could not be saved', async () => {
    const user = userEvent.setup();
    saveBrief();
    const windier = structuredClone(brief);
    windier.sections.weather.data!.forecast.maxWindMph = 18;
    supabaseMock.respondFunction('site-intel', () => ({ data: { ...windier, snapshot: null, snapshotError: 'The brief could not be saved to this job.' }, error: null }));
    await openStep(user, 'Site Conditions');
    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });

    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));
    await user.click(screen.getByRole('button', { name: 'Save Progress' }));
    await vi.waitFor(() => expect(jhaWrites().at(-1)?.payload).toMatchObject({ site_brief_snapshot_id: 'snap-1' }));

    await user.click(within(panel).getByRole('button', { name: 'Refresh' }));
    await within(panel).findByText(/^Brief refreshed but not saved/);
    await user.click(within(within(panel).getByRole('listitem', { name: 'Suggestion for Wind speed (MPH)' })).getByRole('button', { name: /^Apply/ }));
    const savesBefore = jhaWrites().length;
    await user.click(screen.getByRole('button', { name: 'Save Progress' }));
    await vi.waitFor(() => expect(jhaWrites()).toHaveLength(savesBefore + 1));
    expect(jhaWrites().at(-1)?.payload).toMatchObject({ wind_speed: 18, site_brief_snapshot_id: null });
  });

  it('does not flag a brief run recently for the job\'s date and address', async () => {
    const user = userEvent.setup();
    saveBrief();
    await openStep(user, 'Site Conditions');
    await screen.findByRole('region', { name: 'Site brief suggestions' });
    expect(screen.queryByRole('note', { name: 'Brief needs refresh' })).not.toBeInTheDocument();
  });

  it('flags a brief that is old, for another date, or for another address, with the reasons', async () => {
    const user = userEvent.setup();
    saveBrief({ planningDate: '2026-11-30', createdAt: new Date(Date.now() - 30 * 3600000).toISOString(), address: '1 Other St, Fresno, CA' });
    await openStep(user, 'Site Conditions');
    const note = await screen.findByRole('note', { name: 'Brief needs refresh' });
    expect(note).toHaveTextContent('It was run 30 hours ago; briefs older than 24 hours should be refreshed.');
    expect(note).toHaveTextContent('It is for Nov 30, 2026, but the job is now planned for Dec 4, 2026.');
    expect(note).toHaveTextContent('The job site address has changed since it was run.');
  });

  it('refreshes with the job\'s current address and date, then marks the suggestions that changed', async () => {
    const user = userEvent.setup();
    saveBrief({ planningDate: '2026-11-30', createdAt: new Date(Date.now() - 30 * 3600000).toISOString() });
    const windier = structuredClone(brief);
    windier.sections.weather.data!.forecast.maxWindMph = 18;
    supabaseMock.respondFunction('site-intel', () => ({ data: { ...windier, snapshot: { id: 'snap-2', createdAt: new Date().toISOString(), reused: false } }, error: null }));
    await openStep(user, 'Site Conditions');

    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });
    const savesBefore = jhaWrites().length;
    await user.click(within(panel).getByRole('button', { name: 'Refresh' }));

    expect(await within(panel).findByText('Brief refreshed. Review the suggestions; changed values are marked.')).toBeInTheDocument();
    expect(supabaseMock.functionCalls).toEqual([{ name: 'site-intel', body: { jobId: jhaJob.id, obstacleRadiusNm: 1, address: ADDRESS, date: '2026-12-04', refresh: true } }]);
    const wind = within(panel).getByRole('listitem', { name: 'Suggestion for Wind speed (MPH)' });
    expect(wind).toHaveTextContent('Wind speed (MPH): 18');
    expect(within(wind).getByText('Changed')).toBeInTheDocument();
    expect(wind).toHaveTextContent(`Previous brief: ${brief.sections.weather.data?.forecast.maxWindMph}`);
    expect(within(panel).getByRole('listitem', { name: 'Suggestion for Visibility' })).not.toHaveTextContent('Changed');
    expect(screen.queryByRole('note', { name: 'Brief needs refresh' })).not.toBeInTheDocument();
    // Refreshing only updates the suggestions; the JHA fields wait for Apply.
    expect(screen.getByLabelText(/^Wind speed \(MPH\)/)).toHaveValue(null);
    expect(jhaWrites()).toHaveLength(savesBefore);

    await user.click(within(panel).getByRole('button', { name: /^Apply all/ }));
    expect(screen.getByLabelText(/^Wind speed \(MPH\)/)).toHaveValue(18);
  });

  it('keeps the saved obstacle radius on refresh when the obstacle data was unavailable', async () => {
    const user = userEvent.setup();
    const noObstacles = structuredClone(brief);
    noObstacles.sections.obstacles = { ...noObstacles.sections.obstacles, status: 'unavailable', data: undefined, error: 'The FAA obstacle file could not be reached.' };
    saveBrief({ radiusNm: 3, brief: noObstacles });
    supabaseMock.respondFunction('site-intel', () => ({ data: { ...noObstacles, snapshot: { id: 'snap-2', createdAt: new Date().toISOString(), reused: false } }, error: null }));
    await openStep(user, 'Airspace');
    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });

    await user.click(within(panel).getByRole('button', { name: 'Refresh' }));
    await within(panel).findByText('Brief refreshed. Review the suggestions; changed values are marked.');
    // A second refresh uses the radius the first refresh asked for, not a default.
    await user.click(within(panel).getByRole('button', { name: 'Refresh' }));
    await vi.waitFor(() => expect(supabaseMock.functionCalls).toHaveLength(2));
    expect(supabaseMock.functionCalls.map((call) => (call.body as { obstacleRadiusNm: number }).obstacleRadiusNm)).toEqual([3, 3]);
  });

  it('keeps the earlier suggestions and explains when a refresh fails', async () => {
    const user = userEvent.setup();
    saveBrief();
    supabaseMock.respondFunction('site-intel', () => ({ data: null, error: { message: 'Edge Function returned a non-2xx status code' } }));
    await openStep(user, 'Airspace');
    const panel = await screen.findByRole('region', { name: 'Site brief suggestions' });
    await user.click(within(panel).getByRole('button', { name: 'Refresh' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('The site brief could not be loaded.');
    expect(within(panel).getByRole('listitem', { name: 'Suggestion for FAA Airspace Class' })).toHaveTextContent('FAA Airspace Class: D');
  });

  it('points to the site brief page when no brief is saved', async () => {
    const user = userEvent.setup();
    await openStep(user, 'Airspace');
    const link = await screen.findByRole('link', { name: 'site brief' });
    expect(link).toHaveAttribute('href', `/jobs/${jhaJob.id}/site-intel`);
    expect(screen.queryByRole('region', { name: 'Site brief suggestions' })).not.toBeInTheDocument();
  });
});
