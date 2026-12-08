/**
 * File purpose: Verifies the Safety Manager's safety report queue loads every open report and pages closed history separately, and
 * shows a refused close beside the report's own buttons.
 * Fallback/error behavior: Reports come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: Reviewer-only access is enforced by the database and covered by supabase/tests/safety_reports_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId } from '../../../../../test/render';
import { SafetyReportsArea } from './safety-reports-area';

const report = {
  organization_id: testOrganizationId, report_type: 'Hazard', what_we_should_know: 'Mark it', hazard_categories: [],
  occurred_on: null, job_id: null, location_description: null, is_anonymous: true, reporter_user_id: null,
  acknowledgment_message: null, acknowledged_at: null, closure_summary: null, closed_at: null, root_cause: null,
  contributing_factors: [], jobs: null,
};

describe('Safety report review queue', () => {
  it('filters to open reports in the query and loads closed reports only on request', async () => {
    signInCompletedUser();
    supabaseMock.setTable('safety_reports', [
      { ...report, id: 'old-open', report_number: 1, what_happened: 'Old loose guy wire', status: 'New', created_at: '2025-01-01T00:00:00.000Z' },
      { ...report, id: 'closed', report_number: 2, what_happened: 'Fixed fence gap', status: 'Closed', acknowledgment_message: 'Thanks',
        closure_summary: 'Fence repaired', closed_at: '2026-12-01T00:00:00.000Z', created_at: '2026-11-01T00:00:00.000Z' },
    ]);
    renderWithRouter('/', <SafetyReportsArea organizationId={testOrganizationId} canReview />);
    const user = userEvent.setup();

    expect(await screen.findByText(/SR-001 · Hazard/)).toBeInTheDocument();
    expect(screen.getByText('1 waiting for acknowledgment')).toBeInTheDocument();
    expect(screen.queryByText(/SR-002/)).not.toBeInTheDocument();
    const openQuery = supabaseMock.calls.find((call) => call.table === 'safety_reports');
    expect(openQuery?.filters).toContainEqual({ kind: 'in', column: 'status', value: ['New', 'Acknowledged', 'Investigating'] });

    await user.click(screen.getByRole('checkbox', { name: 'Show closed' }));
    expect(await screen.findByText(/SR-002 · Hazard/)).toBeInTheDocument();
    expect(screen.getByText(/SR-001 · Hazard/)).toBeInTheDocument();
  });

  it('shows a refused close inside the open report, next to Close Report', async () => {
    signInCompletedUser();
    supabaseMock.setTable('safety_reports', [
      { ...report, id: 'investigating', report_number: 3, what_happened: 'Loose gravel pad', status: 'Investigating', acknowledgment_message: 'Thanks',
        created_at: '2026-12-01T00:00:00.000Z' },
    ]);
    supabaseMock.setTable('corrective_actions', []);
    supabaseMock.respondRpc('close_safety_report', () => ({ data: null, error: { message: 'Verify or cancel every corrective action before closing the report.' } }));
    renderWithRouter('/', <SafetyReportsArea organizationId={testOrganizationId} canReview />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: /SR-003/ }));
    const item = screen.getByRole('button', { name: /SR-003/ }).closest('li') as HTMLElement;
    await user.click(within(item).getByRole('button', { name: 'Close Report' }));
    expect(within(item).getByRole('alert')).toHaveTextContent('Summarize what was done before closing the report.');
    await user.type(within(item).getByRole('textbox', { name: /Closure summary/ }), 'Bought landing mats.');
    await user.click(within(item).getByRole('button', { name: 'Close Report' }));
    expect(await within(item).findByRole('alert')).toHaveTextContent('Verify or cancel every corrective action before closing the report.');
  });
});
