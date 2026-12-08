/**
 * File purpose: Verifies the quick safety report form: required prompts, anonymous submission, and the reporter's own status list.
 * Fallback/error behavior: Reports, jobs, and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Database rules (anonymity, reviewer-only actions) are covered by supabase/tests/safety_reports_test.sql.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testUserId } from '../../../../../test/render';

describe('Quick safety report', () => {
  it('requires both prompts before sending', async () => {
    signInCompletedUser();
    renderWithRouter('/sms/report');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: 'Send Report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Describe what happened.');
    expect(supabaseMock.rpcCalls.map((call) => call.name)).not.toContain('submit_safety_report');
  });

  it('sends an anonymous report without following it', async () => {
    signInCompletedUser();
    supabaseMock.respondRpc('submit_safety_report', () => ({ data: { id: 'r1', report_number: 7, is_anonymous: true }, error: null }));
    renderWithRouter('/sms/report');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('radio', { name: /Hazard/ }));
    await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Loose guy wire near launch point');
    await user.type(screen.getByRole('textbox', { name: /What should we know/ }), 'Could snag the aircraft on climb-out');
    await user.click(screen.getByRole('checkbox', { name: 'Site or obstacles' }));
    await user.click(screen.getByRole('checkbox', { name: /Send anonymously/ }));
    await user.click(screen.getByRole('button', { name: 'Send Report' }));

    expect(await screen.findByRole('heading', { name: /SR-007 was sent/ })).toBeInTheDocument();
    expect(screen.getByText(/sent anonymously/)).toBeInTheDocument();
    const call = supabaseMock.rpcCalls.find((entry) => entry.name === 'submit_safety_report');
    expect(call?.args).toMatchObject({
      report_type_value: 'Hazard',
      what_happened_value: 'Loose guy wire near launch point',
      hazard_categories_value: ['Site or obstacles'],
      submit_anonymously: true,
    });
  });

  it("lists the reporter's named reports with the Safety Manager's reply", async () => {
    signInCompletedUser();
    supabaseMock.setTable('safety_reports', [{
      id: 'r2', report_number: 12, report_type: 'Near Miss', what_happened: 'Manned helicopter crossed at 300 ft',
      status: 'Acknowledged', acknowledgment_message: 'Thanks — adding a NOTAM check to the briefing.', closure_summary: null,
      created_at: '2026-12-01T15:00:00.000Z', reporter_user_id: testUserId,
    }]);
    renderWithRouter('/sms/report');

    expect(await screen.findByText(/SR-012 · Near Miss/)).toBeInTheDocument();
    expect(screen.getByText(/adding a NOTAM check/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/Reviewed by the Safety Manager/)).toBeInTheDocument());
  });
});
