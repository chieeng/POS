import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UpdateBanner } from './UpdateBanner';

const pwa = vi.hoisted(() => ({ needRefresh: false, update: vi.fn() }));
const outbox = vi.hoisted(() => ({ waiting: 0, needsAttention: 0 }));

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({
    needRefresh: [pwa.needRefresh, vi.fn()],
    offlineReady: [false, vi.fn()],
    updateServiceWorker: pwa.update,
  }),
}));

vi.mock('@/features/outbox/useOutboxCounts', () => ({
  useOutboxCounts: () => ({ ...outbox }),
}));

beforeEach(() => {
  pwa.needRefresh = false;
  pwa.update.mockReset();
  outbox.waiting = 0;
  outbox.needsAttention = 0;
});

describe('new version bar', () => {
  it('shows nothing while the app is up to date', () => {
    render(<UpdateBanner />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('one small line; waits for the user, then reloads into the new version', async () => {
    pwa.needRefresh = true;
    render(<UpdateBanner />);
    expect(screen.getByRole('status')).toHaveTextContent('New version ready');
    expect(pwa.update).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Reload' }));
    expect(pwa.update).toHaveBeenCalledWith(true);
  });

  it('never offers a reload while sales are still on this phone (the owner, Nov 29)', () => {
    pwa.needRefresh = true;
    outbox.waiting = 1;
    render(<UpdateBanner />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'New version ready · after your sales are sent',
    );
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();
    expect(pwa.update).not.toHaveBeenCalled();
  });

  // The review of Dec 19, 2026 (A4): the update may be what a refused sale needs.
  it('sales the store refused do not hold back the reload; they stay on the phone', () => {
    pwa.needRefresh = true;
    outbox.needsAttention = 2;
    render(<UpdateBanner />);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });
});
