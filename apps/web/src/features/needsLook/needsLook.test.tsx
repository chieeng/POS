import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NeedsALookCard } from './NeedsALookCard';

const server = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  error: null as unknown,
  calls: [] as string[],
}));

vi.mock('@/lib/supabase', () => ({
  env: {},
  supabase: {
    rpc: (fn: string) => {
      server.calls.push(fn);
      return Promise.resolve({ data: server.error ? null : server.rows, error: server.error });
    },
  },
}));
vi.mock('@/lib/realtime', () => ({ watchTable: () => () => undefined }));

beforeEach(() => {
  server.rows = [];
  server.error = null;
  server.calls = [];
});

const renderCard = () =>
  render(
    <MemoryRouter>
      <NeedsALookCard />
    </MemoryRouter>,
  );

describe('Needs a look on the Owner home (SEC-14)', () => {
  it('shows nothing when there is nothing to look at', async () => {
    const { container } = renderCard();
    await vi.waitFor(() => expect(server.calls).toEqual(['owner_needs_a_look']));
    expect(container).toBeEmptyDOMElement();
  });

  it('lists each item in plain words, newest first, with links', async () => {
    server.rows = [
      {
        kind: 'manyRequests',
        at: '2026-11-29T09:40:00Z',
        name: 'Test Two',
        day: '2026-11-29',
        count: 3,
      },
      { kind: 'newDevice', at: '2026-11-29T08:10:00Z', name: 'Owner', deviceTag: 'Z9Z9' },
      {
        kind: 'roleChange',
        at: '2026-11-28T02:05:00Z',
        name: 'Test Two',
        before: 'sales',
        after: 'special_sales',
        by: 'Owner',
      },
    ];
    renderCard();
    // One short row on the home; it opens the list (the owner, Dec 6, 2026).
    await userEvent.setup().click(await screen.findByRole('button', { name: '3 security alerts' }));
    const card = within(await screen.findByRole('region', { name: 'Needs a look · 3' }));
    expect(card.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Test Two asked for 3 voids or returns on Sun, Nov 29.Sun, Nov 29, 5:40 PM',
      'Owner signed in on a new device (Z9Z9).Sun, Nov 29, 4:10 PM',
      "Test Two's role changed from Sales to Special Sales (by Owner).Sat, Nov 28, 10:05 AM",
    ]);
    expect(card.getByRole('link', { name: 'Open the audit log' })).toHaveAttribute(
      'href',
      '/settings/audit-log',
    );
    expect(card.getByRole('link', { name: 'Open Approvals' })).toHaveAttribute(
      'href',
      '/approvals',
    );
  });

  it('lists offline sales at another price, each opening the sales (POS-14)', async () => {
    const day = { kind: 'salePrice', userId: 'u3', day: '2026-12-26' };
    server.rows = [
      { ...day, at: '2026-12-26T09:40:00Z', name: 'Test Two', count: 2, saleId: null, less: 10 },
      { ...day, at: '2026-12-26T08:10:00Z', name: 'Test One', count: 1, saleId: 's9', less: 0 },
    ];
    renderCard();
    await userEvent.setup().click(await screen.findByRole('button', { name: '2 security alerts' }));
    const card = within(await screen.findByRole('region', { name: 'Needs a look · 2' }));
    expect(
      card.getByRole('link', {
        name: /^Test Two: 2 offline sales, changed price ?₱10.00 less · Sat, Dec 26, 5:40 PM$/,
      }),
    ).toHaveAttribute('href', '/sales?day=2026-12-26&by=u3');
    expect(
      card.getByRole('link', {
        name: /^Test One: 1 offline sale, changed price ?Sat, Dec 26, 4:10 PM$/,
      }),
    ).toHaveAttribute('href', '/sales/s9');
  });

  it('stays quiet when it cannot load (offline)', async () => {
    server.error = new Error('offline');
    const { container } = renderCard();
    await vi.waitFor(() => expect(server.calls).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
  });
});
