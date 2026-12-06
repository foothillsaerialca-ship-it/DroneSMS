/**
 * File purpose: Renders the real JHA page to guard site brief suggestions in the Site Conditions and Airspace steps.
 * Fallback/error behavior: Supabase is the in-memory stand-in; the saved brief is built from recorded public-data responses.
 * Known limitation: only the fields the suggestions touch are asserted; the rest of the JHA is covered by its own tests.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

function saveBrief(planningDate = '2026-12-04') {
  supabaseMock.setTable('site_intel_snapshots', [{ id: 'snap-1', job_id: jhaJob.id, created_at: '2026-12-04T20:45:00.000Z', brief: { ...brief, planningDate } }]);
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

beforeEach(() => {
  signInCompletedUser();
  supabaseMock.setTable('jobs', [{ ...jhaJob, planned_date: '2026-12-04' }]);
  supabaseMock.setTable('jha_assessments', [savedAssessment]);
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

  it('flags a brief run for a different date than the job', async () => {
    const user = userEvent.setup();
    saveBrief('2026-11-30');
    await openStep(user, 'Site Conditions');
    expect(await screen.findByRole('note')).toHaveTextContent('This brief is for Nov 30, 2026, but the job is planned for Dec 4, 2026.');
  });

  it('points to the site brief page when no brief is saved', async () => {
    const user = userEvent.setup();
    await openStep(user, 'Airspace');
    const link = await screen.findByRole('link', { name: 'site brief' });
    expect(link).toHaveAttribute('href', `/jobs/${jhaJob.id}/site-intel`);
    expect(screen.queryByRole('region', { name: 'Site brief suggestions' })).not.toBeInTheDocument();
  });
});
