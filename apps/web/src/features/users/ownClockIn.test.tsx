import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import type { UserRecord } from './data';
import { OwnClockIn } from './OwnClockIn';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'A1B2' }));

const JUN: UserRecord = {
  uid: 's1',
  displayName: 'Jun Reyes',
  email: 'jun@x.co',
  role: 'sales',
  userCode: 'JR',
  active: true,
  ownClockIn: null,
};

const renderBox = (user: UserRecord, features: BranchSettings['features']) =>
  render(
    <BranchContext.Provider
      value={{
        data: [
          {
            id: 'main',
            morningClockIn: '08:00',
            afternoonLine: '12:00',
            features,
          } as BranchSettings,
        ],
        loading: false,
        error: false,
      }}
    >
      <OwnClockIn user={user} onDone={onDone} />
    </BranchContext.Provider>,
  );

const onDone = vi.fn();
beforeEach(() => {
  onDone.mockReset();
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

describe('own latest time in (ATT-08, behind its switch)', () => {
  it('shows nothing while the switch is off', () => {
    const { container } = renderBox(JUN, {});
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for the Admin, even with the switch on', () => {
    const { container } = renderBox({ ...JUN, role: 'owner' }, { ownClockIn: true });
    expect(container).toBeEmptyDOMElement();
  });

  it('saves a time and says from when it counts', async () => {
    renderBox(JUN, { ownClockIn: true });
    expect(screen.getByText('Store: 8:00 AM')).toBeInTheDocument();
    // Nothing to save yet.
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    const input = screen.getByLabelText('Own latest time in');
    await userEvent.clear(input);
    await userEvent.type(input, '07:30');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(rpc).toHaveBeenCalledWith('set_own_clock_in', {
      p_user: 's1',
      p_time: '07:30',
      p_device_tag: 'A1B2',
    });
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith('Latest time in is now 7:30 AM.'));
  });

  it('goes back to the store time, and explains a refused time', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    renderBox({ ...JUN, ownClockIn: '07:00' }, { ownClockIn: true });
    await userEvent.click(screen.getByRole('button', { name: 'Use store time' }));
    expect(rpc).toHaveBeenLastCalledWith('set_own_clock_in', {
      p_user: 's1',
      p_time: null,
      p_device_tag: 'A1B2',
    });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'invalid_input' } });
    await userEvent.type(screen.getByLabelText('Own latest time in'), '13:00');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Choose a morning time before 12:00 PM.')).toBeInTheDocument();
  });
});
