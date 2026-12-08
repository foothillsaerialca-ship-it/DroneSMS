/**
 * File purpose: Verifies the Safety Bulletins page: members read published bulletins; a Safety Manager builds a draft,
 * leaves out and rewrites lessons, and publishes.
 * Fallback/error behavior: Bulletin rows and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: De-identification of published content is covered by supabase/tests/safety_performance_and_bulletins_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';

const totals = { flights: 12, flight_hours: 8.5, safety_events: 1, reports: 3, near_misses: 2, reports_closed: 2, actions_completed: 1 };

function seed(manager: boolean) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: manager, error: null }));
  supabaseMock.setTable('safety_bulletins', [{
    id: 'b1', period_start: '2026-07-01', period_end: '2026-09-30', title: 'Safety Bulletin — Q3 2026', introduction: 'Thanks for reporting.',
    published_at: '2026-10-05T12:00:00Z', withdrawn_at: null, withdraw_reason: null,
    content: { totals, improvements: [], lessons: [{ report_type: 'Near Miss', hazard_categories: ['Wildlife'], contributing_factors: [], lesson: 'Scan for birds before launch.', actions: [] }] },
  }]);
  supabaseMock.respondRpc('safety_bulletin_draft', () => ({ data: {
    period_start: '2026-07-01', period_end: '2026-09-30', totals,
    lessons: [
      { report_id: 'r1', report_type: 'Near Miss', hazard_categories: ['Site or obstacles'], contributing_factors: [], lesson: 'Jane should walk the Smith site first.', actions: [
        { action_id: 'a1', title: 'Brief Jane about the Smith site', action_type: 'Training', status: 'Open' },
        { action_id: 'a2', title: 'Add a site walk to the checklist', action_type: 'Procedure or checklist change', status: 'Complete' },
      ] },
      { report_id: 'r2', report_type: 'Hazard', hazard_categories: [], contributing_factors: [], lesson: 'Use a landing mat.', actions: [] },
    ],
    improvements: [],
  }, error: null }));
}

describe('Safety Bulletins page', () => {
  it('shows a published bulletin to members', async () => {
    seed(false);
    renderWithRouter('/sms/bulletins');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /Safety Bulletin — Q3 2026/ }));
    expect(screen.getByText('Thanks for reporting.')).toBeInTheDocument();
    expect(screen.getByText(/Scan for birds before launch/)).toBeInTheDocument();
    expect(screen.getByText(/12 flights · 8.5 flight hours/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Prepare a bulletin' })).not.toBeInTheDocument();
  });

  it('lets a Safety Manager rewrite and exclude lessons and their actions before publishing', async () => {
    seed(true);
    renderWithRouter('/sms/bulletins');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Prepare a bulletin' }));
    await user.click(screen.getByRole('button', { name: 'Build Draft' }));
    const form = await screen.findByRole('form', { name: 'Bulletin draft' });
    const lesson = within(form).getByRole('textbox', { name: 'Lesson 1' });
    await user.clear(lesson);
    await user.click(within(form).getByRole('button', { name: 'Publish Bulletin' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Lesson 1 is empty. Rewrite it or leave it out.');
    await user.type(lesson, 'Walk the site before launch.');
    await user.click(within(form).getByRole('checkbox', { name: /Brief Jane about the Smith site/ }));
    await user.click(within(form).getByRole('checkbox', { name: /Include lesson 2/ }));
    await user.click(within(form).getByRole('button', { name: 'Publish Bulletin' }));

    const call = supabaseMock.rpcCalls.find((entry) => entry.name === 'publish_safety_bulletin');
    expect(call?.args).toMatchObject({ included_report_ids: ['r1'], included_action_ids: ['a2'], lesson_overrides: { r1: 'Walk the site before launch.' } });
    expect(await screen.findByRole('status')).toHaveTextContent('Safety bulletin published to all members.');
  });
});
