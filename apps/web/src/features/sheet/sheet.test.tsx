import { configure, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { SettingsLayout } from '@/features/settings/SettingsLayout';
import { lastUpdated } from './data';

// The first row takes longer than 1 second on a busy computer.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 30_000 });

const server = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as unknown } }));
const rpc = vi.hoisted(() => vi.fn(() => Promise.resolve(server.answer)));
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));

const now = new Date();
const ok = {
  connected: true,
  folder: 'FOLDER00000000000000000',
  goodAt: now.toISOString(),
  stopped: false,
  missing: null,
};

function open(data: unknown, error: unknown = null) {
  server.answer = { data, error };
  const router = createMemoryRouter([{ path: '/settings', element: <SettingsLayout /> }], {
    initialEntries: ['/settings'],
  });
  return render(<RouterProvider router={router} />);
}
beforeEach(() => rpc.mockClear());

describe('the time of the last update', () => {
  const today = new Date('2027-01-01T15:00:00+08:00');
  test('today: the time only', () =>
    expect(lastUpdated(new Date('2027-01-01T14:45:00+08:00'), today)).toBe('Last updated 2:45 PM'));
  test('another day: the date too, and the year when it is another', () => {
    expect(
      lastUpdated(new Date('2027-01-01T14:45:00+08:00'), new Date('2027-01-02T00:10:00+08:00')),
    ).toBe('Last updated Jan 1, 2:45 PM');
    expect(lastUpdated(new Date('2026-12-31T14:45:00+08:00'), today)).toBe(
      'Last updated Dec 31, 2026, 2:45 PM',
    );
  });
  test('never', () => expect(lastUpdated(null, today)).toBe('Not updated yet'));
});

describe('the Google Sheet row in Settings (SYS-05)', () => {
  test('after Backups, with the time, and it opens the folder in Google', async () => {
    open(ok);
    const row = await screen.findByRole('link', { name: /Google Sheet/ });
    expect(row).toHaveTextContent(/Last updated \d/);
    expect(row).toHaveAttribute(
      'href',
      'https://drive.google.com/drive/folders/FOLDER00000000000000000',
    );
    expect(row).toHaveAttribute('target', '_blank');
    expect(row).toHaveAttribute('rel', 'noreferrer');
    expect(row.previousElementSibling).toHaveTextContent('Backups');
    expect(row.nextElementSibling).toHaveTextContent('Features');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('stopped: one line at the top, and the row keeps its time', async () => {
    open({ ...ok, stopped: true });
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Google Sheet stopped updating$/);
    expect(screen.getByRole('link', { name: /Google Sheet/ })).toHaveTextContent(/Last updated/);
  });

  test('a new year without its files: one line says so', async () => {
    open({ ...ok, missing: 2028 });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^Google Sheet needs its 2028 files$/,
    );
  });

  test('both: only the one that lost updates', async () => {
    open({ ...ok, missing: 2028, stopped: true });
    expect(await screen.findAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('stopped');
  });

  test('no folder saved yet: the row is there but opens nothing', async () => {
    open({ ...ok, folder: null });
    expect(await screen.findByText('Google Sheet')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Google Sheet/ })).toBeNull();
  });

  test.each([
    ['not connected', { connected: false }, null],
    ['offline or an error', null, { message: 'x' }],
  ])('%s: no row and no line', async (_, data, error) => {
    open(data, error);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('sheet_status'));
    await Promise.resolve();
    expect(screen.queryByText('Google Sheet')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
