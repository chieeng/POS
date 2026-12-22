import 'fake-indexeddb/auto';
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { clearOfflineCache, listCache } from '@/lib/offlineCache';
import { useSession } from '@/stores/session';
import { rememberedSettings } from './checkout';
import { KeepSellReady } from './KeepSellReady';

const rows = vi.hoisted<Record<string, Record<string, unknown>[]>>(() => ({
  products: [
    {
      id: 'p1',
      sku: 'W-500',
      name: 'Water 500 ml',
      category_id: 'c1',
      unit: 'pc',
      sell_price: 15,
      stock_qty: 40,
      reorder_level: 5,
      active: true,
      photo_key: null,
    },
  ],
  categories: [{ id: 'c1', name: 'Drinks', active: true }],
  payment_accounts: [
    { id: 'a1', provider: 'gcash', label: 'Store GCash', number: '0917', active: true },
  ],
  discounts: [],
  deals: [],
}));
const watched = vi.hoisted(() => ({ count: 0 }));

// Every query builder method returns the builder; awaiting it gives the table's rows.
vi.mock('@/lib/supabase', () => ({
  env: {},
  supabase: {
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        then: (resolve: (value: unknown) => void) =>
          resolve({ data: rows[table] ?? [], error: null }),
      };
      for (const method of ['select', 'order', 'range', 'limit', 'eq'])
        builder[method] = () => builder;
      return builder;
    },
  },
}));
vi.mock('@/lib/realtime', () => ({
  watchTable: () => {
    watched.count++;
    return () => undefined;
  },
}));

const branch = {
  id: 'main',
  name: 'Corner Store',
  address: null,
  contact: null,
  tin: null,
  receiptFooter: null,
  vatRegistered: false,
  vatRate: 12,
  roundCash: true,
} as BranchSettings;

beforeEach(async () => {
  await clearOfflineCache();
  localStorage.clear();
  watched.count = 0;
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u2',
      email: 'two@x.co',
      displayName: 'Test Two',
      role: 'sales',
      branchId: 'main',
      secondFactor: false,
    },
  });
});

describe('the sale data saved when the app opens (NFR-02)', () => {
  it('saves products, categories and checkout settings before Sell is opened', async () => {
    render(
      <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
        <KeepSellReady />
      </BranchContext.Provider>,
    );
    const who = { uid: 'u2', branchId: 'main' };
    await waitFor(async () => {
      expect((await listCache('products', who).read())?.items).toHaveLength(1);
    });
    expect((await listCache('categories', who).read())?.items).toHaveLength(1);
    await waitFor(() => expect(rememberedSettings().name).toBe('Corner Store'));
    expect(rememberedSettings().accounts.map((account) => account.label)).toEqual(['Store GCash']);
    // Loaded once: no Realtime watch (SRS 7.1).
    expect(watched.count).toBe(0);
  });
});
