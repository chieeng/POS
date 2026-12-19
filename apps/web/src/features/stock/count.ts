import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { STOCK_COUNT_KEY } from '@/lib/deviceNotes';
import { supabase } from '@/lib/supabase';
import { useSession } from '@/stores/session';

/**
 * INV-07: the physical count being typed, kept on this phone until it is sent, so a closed app
 * doesn't lose an hour of counting. Each number keeps the moment it was typed: the server works
 * out the expected stock at that moment, so a sale made afterwards is not a difference.
 */
export const MAX_COUNTED = 300;
/** The server refuses a number older than this (12 hours). */
export const COUNT_HOURS = 12;

export interface CountedLine {
  counted: number;
  at: number;
}

interface CountState {
  uid: string | null;
  lines: Record<string, CountedLine>;
  /** null takes the product off the count. */
  set: (uid: string, productId: string, counted: number | null) => void;
  clear: () => void;
}

export const countFor = (state: Pick<CountState, 'uid' | 'lines'>, uid: string | undefined) =>
  uid && state.uid === uid ? state.lines : {};

export const useStockCount = create<CountState>()(
  persist(
    (set) => ({
      uid: null,
      lines: {},
      set: (uid, productId, counted) =>
        set((state) => {
          const lines = { ...countFor(state, uid) };
          if (counted === null) delete lines[productId];
          else lines[productId] = { counted, at: Date.now() };
          return { uid, lines };
        }),
      clear: () => set({ lines: {} }),
    }),
    {
      name: STOCK_COUNT_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ uid: state.uid, lines: state.lines }),
    },
  ),
);

// Signing out deletes it here too, not only in storage (forgetDeviceNotes).
useSession.subscribe((state) => {
  if (state.status !== 'signedOut' || useStockCount.getState().uid === null) return;
  useStockCount.setState({ uid: null, lines: {} });
  useStockCount.persist.clearStorage();
});

/** Sends the count to the Owner as one request. The answer never says what differed (blind). */
export async function submitStockCount(
  lines: Record<string, CountedLine>,
  note: string,
): Promise<void> {
  const now = Date.now();
  const { error } = await supabase.rpc('submit_stock_count', {
    p_lines: Object.entries(lines).map(([productId, line]) => ({
      productId,
      counted: line.counted,
      age: Math.max(0, Math.round((now - line.at) / 1000)),
    })),
    p_note: note.trim() || null,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

export function describeCountError(error: unknown): string {
  const { code, message, details } = (error ?? {}) as Record<string, unknown>;
  switch (message) {
    case 'feature_off':
      return 'Physical count is off. The Owner turns it on in Settings > Features.';
    case 'count_pending': {
      let name = 'One of these products';
      try {
        name = String((JSON.parse(String(details)) as { product?: string }).product ?? name);
      } catch {
        // The name is only a help.
      }
      return `${name} is in an earlier count the Owner hasn’t decided yet. Take it off this count, or wait.`;
    }
    case 'count_too_old':
      return `Some of these were counted more than ${COUNT_HOURS} hours ago. Count them again.`;
    case 'count_whole_units':
      return 'Products sold by kg or L can’t be counted here.';
    case 'product_inactive':
    case 'not_found':
      return 'A product on this count is no longer sold. Reload the page.';
    case 'invalid_input':
      return 'Type whole numbers, 0 or more.';
  }
  if (code === '42501') return 'This account cannot do that.';
  return 'The count wasn’t sent. Check the connection and try again.';
}

export interface CountItem {
  productId: string;
  name: string;
  unit: string;
  expected: number;
  counted: number;
  difference: number;
}

/** What the Owner decides on: every product of one count. Row Level Security: the Owner only. */
export function useCountItems(countId: string) {
  return useLiveRows({
    table: 'stock_count_items',
    queryKey: countId,
    live: false,
    load: () =>
      supabase
        .from('stock_count_items')
        .select('product_id, product_name, unit, expected, counted, difference')
        .eq('count_id', countId)
        .order('product_name')
        .limit(MAX_COUNTED),
    map: (row: Record<string, unknown>): CountItem => ({
      productId: String(row.product_id ?? ''),
      name: String(row.product_name ?? ''),
      unit: String(row.unit ?? ''),
      expected: Number(row.expected ?? 0),
      counted: Number(row.counted ?? 0),
      difference: Number(row.difference ?? 0),
    }),
  });
}
