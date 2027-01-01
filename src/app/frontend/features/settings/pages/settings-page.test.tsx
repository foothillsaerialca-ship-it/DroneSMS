/**
 * File purpose: Renders Organization Settings to guard uploading, replacing, and removing the organization logo.
 * Fallback/error behavior: Supabase is replaced by the in-memory stand-in from src/test, so no live service is contacted.
 * Known limitation: The database trigger that runs on logo changes is covered by supabase/tests/organization_logo_cleanup_test.sql.
 */
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supabaseMock } from '../../../../../test/supabase-mock';
import { renderWithRouter, signInCompletedUser, testOrganizationId, testUserId } from '../../../../../test/render';

const organization = { id: testOrganizationId, name: 'Test Aerial Co', owner_user_id: testUserId, logo_path: null, logo_url: null };
const oldPath = `${testOrganizationId}/logo-old.png`;
const withLogo = { ...organization, logo_path: oldPath, logo_url: 'https://storage.test/old.png' };

/** A PNG header with 10 x 10 dimensions, which is all the upload check reads. */
function pngFile() {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  bytes[19] = 10;
  bytes[23] = 10;
  return new File([bytes], 'logo.png', { type: 'image/png' });
}

function logoUpdates() {
  return supabaseMock.calls.filter((call) => call.table === 'organizations' && call.operation === 'update');
}

async function openOrganizationEditor() {
  renderWithRouter('/settings');
  const user = userEvent.setup();
  await user.click((await screen.findAllByRole('button', { name: /^edit/i }))[0]);
  return user;
}

beforeEach(() => {
  signInCompletedUser();
  supabaseMock.setTable('organizations', [organization]);
});

describe('Organization logo', () => {
  it('uploads a first logo and saves it to the organization', async () => {
    const user = await openOrganizationEditor();
    await user.upload(screen.getByLabelText('Upload organization logo'), pngFile());

    expect(await screen.findByText('Logo updated.')).toBeInTheDocument();
    const [upload] = supabaseMock.storageCalls;
    expect(upload).toMatchObject({ bucket: 'organization-logos', method: 'upload' });
    expect(logoUpdates()[0].payload).toMatchObject({ logo_path: upload.paths[0] });
    expect(supabaseMock.storageCalls).toHaveLength(1);
    expect(screen.getByRole('img', { name: /logo$/ })).toHaveAttribute('src', expect.stringContaining(upload.paths[0]));
  });

  it('replaces a logo and deletes the previous file', async () => {
    supabaseMock.setTable('organizations', [withLogo]);
    const user = await openOrganizationEditor();
    await user.upload(screen.getByLabelText('Upload organization logo'), pngFile());

    expect(await screen.findByText('Logo updated.')).toBeInTheDocument();
    expect(supabaseMock.storageCalls.at(-1)).toEqual({ bucket: 'organization-logos', method: 'remove', paths: [oldPath] });
  });

  it('removes a logo and its file', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    supabaseMock.setTable('organizations', [withLogo]);
    const user = await openOrganizationEditor();
    await user.click(screen.getByRole('button', { name: 'Remove logo' }));

    expect(await screen.findByText('Logo removed.')).toBeInTheDocument();
    expect(logoUpdates()[0].payload).toMatchObject({ logo_path: null, logo_url: null });
    expect(supabaseMock.storageCalls).toEqual([{ bucket: 'organization-logos', method: 'remove', paths: [oldPath] }]);
    expect(screen.getByText('No logo uploaded')).toBeInTheDocument();
  });

  it('shows the database error and deletes the uploaded file when the logo cannot be saved', async () => {
    supabaseMock.respond((call) =>
      call.table === 'organizations' && call.operation === 'update'
        ? { data: null, error: { message: 'record "old" has no field "deleted_at"' } }
        : undefined
    );
    const user = await openOrganizationEditor();
    await user.upload(screen.getByLabelText('Upload organization logo'), pngFile());

    expect(await screen.findByRole('alert')).toHaveTextContent('record "old" has no field "deleted_at"');
    await waitFor(() => expect(supabaseMock.storageCalls.map((call) => call.method)).toEqual(['upload', 'remove']));
    expect(supabaseMock.storageCalls[1].paths).toEqual(supabaseMock.storageCalls[0].paths);
  });
});
