import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BranchContext,
  EMPTY_RETRY_MS,
  useBranchQuery,
  type BranchSettings,
} from '@/features/store/data';
import { FeaturesPage } from './FeaturesPage';
import { FEATURE_KEYS, FEATURES, toFeatures } from './keys';

const rpc = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({
  features: {} as Record<string, boolean>,
  // How many of the next reads come back empty, as for an Owner just before the 2-step counts.
  emptyReads: 0,
  reads: 0,
}));
vi.mock('@/lib/supabase', () => {
  // A live feed that connects and never sends a change.
  const channel = { on: () => channel, subscribe: () => channel };
  const query = {
    select: () => query,
    eq: () => query,
    limit: () => {
      server.reads += 1;
      if (server.emptyReads > 0) {
        server.emptyReads -= 1;
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({
        data: [{ id: 'main', features: { ...server.features } }],
        error: null,
      });
    },
  };
  return {
    env: {},
    supabase: { rpc, from: () => query, channel: () => channel, removeChannel: vi.fn() },
  };
});
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'A1B2' }));

const branch = (features: BranchSettings['features'] = {}) =>
  ({ id: 'main', name: 'Store', features }) as BranchSettings;

const renderPage = (features?: BranchSettings['features']) =>
  render(
    <BranchContext.Provider value={{ data: [branch(features)], loading: false, error: false }}>
      <MemoryRouter>
        <FeaturesPage />
      </MemoryRouter>
    </BranchContext.Provider>,
  );

function Live() {
  return (
    <BranchContext.Provider value={useBranchQuery('main')}>
      <MemoryRouter>
        <FeaturesPage />
      </MemoryRouter>
    </BranchContext.Provider>
  );
}

beforeEach(() => {
  server.emptyReads = 0;
  server.reads = 0;
  rpc.mockReset();
  rpc.mockResolvedValue({ data: {}, error: null });
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

describe('feature switches (the owner, Nov 29, 2026)', () => {
  it('reads only true as on', () => {
    expect(toFeatures({ reports: true, credit: 'yes', payroll: false, nonsense: true })).toEqual({
      reports: true,
    });
    expect(toFeatures(null)).toEqual({});
  });

  it('lists every part, all off at first', () => {
    renderPage();
    for (const key of FEATURE_KEYS) {
      expect(screen.getByRole('switch', { name: FEATURES[key].label })).not.toBeChecked();
    }
  });

  it('turns a part on through the server', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('switch', { name: 'Reports' }));
    expect(rpc).toHaveBeenCalledWith('set_feature', {
      p_key: 'reports',
      p_on: true,
      p_device_tag: 'A1B2',
    });
  });

  it('moves the switch as soon as the save succeeds, even when the live feed is silent', async () => {
    server.features = {};
    rpc.mockImplementation(() => {
      server.features = { reports: true };
      return Promise.resolve({ data: {}, error: null });
    });
    render(<Live />);
    await userEvent.click(await screen.findByRole('switch', { name: 'Reports' }));
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Reports' })).toBeChecked());
  });

  it('shows what is on, and says when a change did not save', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    renderPage({ credit: true });
    expect(screen.getByRole('switch', { name: 'Utang (credit)' })).toBeChecked();
    await userEvent.click(screen.getByRole('switch', { name: 'Utang (credit)' }));
    expect(await screen.findByText(/didn’t save/)).toBeInTheDocument();
  });

  it('needs internet to change', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    renderPage();
    expect(screen.getByText('Needs internet to change.')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Reports' })).toBeDisabled();
  });

  // QA, Dec 21, 2026: opened right after the 2-step sign-in, the store's row once came back
  // empty (the server didn't count the 2-step yet), and the page said it couldn't load.
  it('asks once more when the settings come back empty, showing Loading meanwhile', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      server.emptyReads = 1;
      render(<Live />);
      await waitFor(() => expect(server.reads).toBe(1));
      expect(screen.getByText('Loading…')).toBeInTheDocument();
      expect(screen.queryByText(/Couldn.t load the settings/)).not.toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(EMPTY_RETRY_MS));
      expect(await screen.findByRole('switch', { name: 'Reports' })).toBeInTheDocument();
      expect(server.reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says it could not load when the second answer is empty too', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      server.emptyReads = 5;
      render(<Live />);
      await waitFor(() => expect(server.reads).toBe(1));
      await act(() => vi.advanceTimersByTimeAsync(EMPTY_RETRY_MS));
      expect(await screen.findByText(/Couldn.t load the settings/)).toBeInTheDocument();
      expect(server.reads).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // Hand-off's test of #230, Dec 22, 2026: opened straight from its address, the page showed
  // "Couldn't load the settings" for about 60 ms before the switches. Until the signed-in
  // user's branch is known, and until its first answer, the store's row counts as loading.
  it('counts as loading until the branch is known and its first answer is in', async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: string | undefined }) => useBranchQuery(id),
      {
        initialProps: { id: undefined as string | undefined },
      },
    );
    await act(() => Promise.resolve());
    expect(result.current.loading).toBe(true);
    expect(server.reads).toBe(0);
    rerender({ id: 'main' });
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(result.current.loading).toBe(false);
  });
});
