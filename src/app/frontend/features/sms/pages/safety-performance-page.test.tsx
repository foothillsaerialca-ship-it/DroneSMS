/**
 * File purpose: Verifies the Safety Performance page: indicator tiles, per-aircraft rates, objective status, and adding an objective.
 * Fallback/error behavior: Indicator data and RPC results come from the in-memory Supabase stand-in; no credentials are used.
 * Known limitation: The counts behind the indicators are covered by supabase/tests/safety_performance_and_bulletins_test.sql.
 */
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';

const performance = {
  period_start: '2026-10-01', period_end: '2026-12-31',
  flights: [{ job_id: 'j1', service_type: 'Inspection', aircraft_id: 'a1', aircraft_name: 'Mapper 1', flights: 6, minutes: 300, anomalies: 1 }],
  jobs: [{ job_id: 'j1', service_type: 'Inspection', safety_events: 1, near_misses: 1, reports: 2 }],
  unlinked: { reports: 0, near_misses: 0 },
  corrective_actions: { due_in_period: 2, completed_on_time: 1, overdue_now: 1 },
};

function seed(manager: boolean) {
  signInCompletedUser();
  supabaseMock.respondRpc('is_organization_safety_manager', () => ({ data: manager, error: null }));
  supabaseMock.respondRpc('safety_performance_data', () => ({ data: performance, error: null }));
  supabaseMock.setTable('safety_objectives', [
    { id: 'o1', title: 'Keep events rare', description: null, indicator: 'Safety events per 100 flight hours', comparison: 'At most', target_value: '25', review_period: 'Quarter', retired_at: null },
    { id: 'o2', title: 'No overdue actions', description: null, indicator: 'Overdue corrective actions', comparison: 'At most', target_value: '0', review_period: 'Year', retired_at: null },
  ]);
}

describe('Safety Performance page', () => {
  it('shows indicators, rates by aircraft, and whether objectives are met', async () => {
    seed(false);
    renderWithRouter('/sms/performance');

    const met = (await screen.findByText('Keep events rare')).closest('li') as HTMLElement;
    expect(await within(met).findByText('Met')).toBeInTheDocument();
    expect(within(met).getByText('20')).toBeInTheDocument();
    const missed = screen.getByText('No overdue actions').closest('li') as HTMLElement;
    expect(within(missed).getByText('Not met')).toBeInTheDocument();

    const indicators = screen.getByRole('article', { name: 'Safety performance indicators' });
    expect(within(indicators).getByText('5')).toBeInTheDocument();
    expect(within(indicators).getByText('50%')).toBeInTheDocument();
    const aircraftRow = screen.getByRole('rowheader', { name: 'Mapper 1' }).closest('tr') as HTMLElement;
    expect(within(aircraftRow).getAllByText('20')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: '+ Add objective' })).not.toBeInTheDocument();
  });

  it('lets a Safety Manager add an objective', async () => {
    seed(true);
    renderWithRouter('/sms/performance');
    const user = userEvent.setup();

    await user.click(await screen.findByRole('button', { name: '+ Add objective' }));
    const form = screen.getByRole('form', { name: 'Safety objective' });
    await user.click(within(form).getByRole('button', { name: 'Save Objective' }));
    expect(within(form).getByRole('alert')).toHaveTextContent('Name the safety objective.');

    await user.type(within(form).getByRole('textbox', { name: 'Objective' }), 'Report more near misses');
    await user.selectOptions(within(form).getByRole('combobox', { name: 'Indicator' }), 'Safety reports submitted');
    expect(within(form).getByRole('combobox', { name: 'Comparison' })).toHaveValue('At least');
    await user.type(within(form).getByRole('spinbutton', { name: 'Target value' }), '6');
    await user.click(within(form).getByRole('button', { name: 'Save Objective' }));

    expect(supabaseMock.rpcCalls.find((call) => call.name === 'save_safety_objective')?.args).toMatchObject({
      title_value: 'Report more near misses', indicator_value: 'Safety reports submitted', comparison_value: 'At least', target_value_value: 6, review_period_value: 'Quarter',
    });
  });
});
