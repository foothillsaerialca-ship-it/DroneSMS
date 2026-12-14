/**
 * File purpose: Verifies that the app links the signed-in login to matching personnel records and shows which records are linked.
 * Fallback/error behavior: Uses the in-memory Supabase mock; no network or database is touched.
 * Known issues: The email match and membership rules live in link_my_personnel_records and are covered by the database tests.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser } from '../../../../../test/render';

const basePerson = {
  role: 'Remote Pilot in Command',
  email: null,
  phone: null,
  part_107_certificate_number: null,
  part_107_expiration_date: null,
  training_expiration_date: null,
  emergency_contact_name: null,
  emergency_contact_phone: null,
  status: 'Active',
  professional_bio: null,
  certifications_summary: null,
  profile_photo_url: null,
  notes: null,
  updated_at: '2026-01-01T00:00:00.000Z',
  archived_at: null
};

function linkCalls() {
  return supabaseMock.rpcCalls.filter((call) => call.name === 'link_my_personnel_records');
}

function recordCard(name: string) {
  return screen.getByRole('heading', { name }).closest('article') as HTMLElement;
}

beforeEach(() => {
  signInCompletedUser();
  supabaseMock.setTable('personnel', [
    { ...basePerson, id: 'p-1', full_name: 'Linked Pilot', user_id: 'user-1' },
    { ...basePerson, id: 'p-2', full_name: 'Unlinked Pilot', user_id: null }
  ]);
});

describe('Personnel login links', () => {
  it('links the signed-in login once the app knows the company', async () => {
    renderWithRouter('/personnel');
    await screen.findByText('Linked Pilot');
    await waitFor(() => expect(linkCalls()).toHaveLength(1));
  });

  it('finishes linking before pages load personnel, so a fresh link is not shown as unlinked', async () => {
    let linkFinished = false;
    const personnelLoadsBeforeLink: boolean[] = [];
    supabaseMock.respondRpc('link_my_personnel_records', () =>
      new Promise((resolve) => setTimeout(() => { linkFinished = true; resolve({ data: 1, error: null }); }, 50)));
    supabaseMock.respond((call) => {
      if (call.table === 'personnel' && call.operation === 'select') personnelLoadsBeforeLink.push(!linkFinished);
      return undefined;
    });

    renderWithRouter('/personnel');
    await screen.findByText('Linked Pilot');
    expect(personnelLoadsBeforeLink.length).toBeGreaterThan(0);
    expect(personnelLoadsBeforeLink.every((loadedEarly) => !loadedEarly)).toBe(true);
  });

  it('shows which records are linked to a login', async () => {
    renderWithRouter('/personnel');
    await screen.findByText('Linked Pilot');
    expect(within(recordCard('Linked Pilot')).getByText('Login linked')).toBeInTheDocument();
    expect(within(recordCard('Unlinked Pilot')).getByText('No login linked')).toBeInTheDocument();
  });

  it('links right away when someone adds themselves with their login email', async () => {
    renderWithRouter('/personnel');
    const user = userEvent.setup();
    await screen.findByText('Linked Pilot');
    await waitFor(() => expect(linkCalls()).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: '+ Add Personnel' }));
    const form = screen.getByRole('form', { name: 'Add personnel' });
    await user.type(within(form).getByLabelText(/^Full name/), 'Me Myself');
    await user.type(within(form).getByLabelText('Email'), 'Pilot@Example.test');
    await user.click(within(form).getByRole('button', { name: 'Add Personnel' }));

    await waitFor(() => expect(linkCalls()).toHaveLength(2));
  });

  it('does not try to link when adding someone else', async () => {
    renderWithRouter('/personnel');
    const user = userEvent.setup();
    await screen.findByText('Linked Pilot');
    await waitFor(() => expect(linkCalls()).toHaveLength(1));

    await user.click(screen.getByRole('button', { name: '+ Add Personnel' }));
    const form = screen.getByRole('form', { name: 'Add personnel' });
    await user.type(within(form).getByLabelText(/^Full name/), 'Someone Else');
    await user.type(within(form).getByLabelText('Email'), 'someone@example.test');
    await user.click(within(form).getByRole('button', { name: 'Add Personnel' }));

    await waitFor(() => {
      expect(supabaseMock.calls.filter((call) => call.table === 'personnel' && call.operation === 'insert')).toHaveLength(1);
    });
    expect(linkCalls()).toHaveLength(1);
  });
});
