import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, useBranchQuery, type BranchSettings } from '@/features/store/data';
import { FeaturesPage } from './FeaturesPage';
import { FEATURE_KEYS, FEATURES, toFeatures } from './keys';

const rpc = vi.hoisted(() => vi.fn());
const server = vi.hoisted(() => ({ features: {} as Record<string, boolean> }));
vi.mock('@/lib/supabase', () => {
  // A live feed that connects and never sends a change.
  const channel = { on: () => channel, subscribe: () => channel };
  const query = {
    select: () => query,
    eq: () => query,
    limit: () =>
      Promise.resolve({ data: [{ id: 'main', features: { ...server.features } }], error: null }),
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

beforeEach(() => {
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
    function Live() {
      return (
        <BranchContext.Provider value={useBranchQuery('main')}>
          <MemoryRouter>
            <FeaturesPage />
          </MemoryRouter>
        </BranchContext.Provider>
      );
    }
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
});
