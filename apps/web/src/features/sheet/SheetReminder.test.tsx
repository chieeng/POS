import { act, configure, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { SheetReminder } from './SheetReminder';

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 15_000 });

const server = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as unknown } }));
const rpc = vi.hoisted(() => vi.fn(() => Promise.resolve(server.answer)));
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));

const ok = { connected: true, folder: null, goodAt: null, stopped: false, missing: null };

const open = async (data: unknown, error: unknown = null) => {
  server.answer = { data, error };
  render(
    <MemoryRouter>
      <SheetReminder />
    </MemoryRouter>,
  );
  await act(async () => {});
};
beforeEach(() => rpc.mockClear());

describe('the Google Sheet row in "Needs you" (SYS-05)', () => {
  test.each([
    ['stopped', { ...ok, stopped: true }, 'Google Sheet stopped'],
    ['a new year without its files', { ...ok, missing: 2028 }, 'Google Sheet needs its 2028 files'],
    ['both: stopped wins', { ...ok, stopped: true, missing: 2028 }, 'Google Sheet stopped'],
  ])('%s: one row that opens Settings', async (_, data, name) => {
    await open(data);
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/settings');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('sheet_status');
  });

  test.each([
    ['all is well', ok, null],
    ['not connected', { connected: false }, null],
    ['offline or an error', null, { message: 'x' }],
  ])('%s: nothing at all', async (_, data, error) => {
    await open(data, error);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
