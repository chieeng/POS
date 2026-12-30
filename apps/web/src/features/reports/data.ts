import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

/**
 * Reports (SRS REP-01 to REP-06), behind the "Reports" switch (the owner's decision of Dec 3,
 * 2026). Worked out on the server for one range of Manila days; read-only, the Owner only.
 * Loaded once per range: no Realtime (SRS 7.1).
 */
export interface Report {
  from: string;
  to: string;
  totals: { count: number; sales: number; discounts: number; refunds: number; net: number };
  profit: {
    goods: number;
    cost: number;
    linesWithoutCost: number;
    returnedRefunds: number;
    returnedCost: number;
    gross: number;
  };
  byDay: { day: string; count: number; sales: number }[];
  byMethod: { method: 'cash' | 'gcash' | 'maya' | 'credit'; count: number; amount: number }[];
  byPerson: { name: string; count: number; sales: number }[];
  items: {
    productId: string;
    name: string;
    unit: string;
    qty: number;
    amount: number;
    cost: number | null;
  }[];
}

export interface StockValue {
  products: number;
  atCost: number;
  atPrice: number;
  withoutCost: number;
}

type Json = Record<string, unknown>;
const num = (value: unknown) => Number(value ?? 0);
const list = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : []);

export function toReport(row: Json): Report {
  const totals = (row.totals ?? {}) as Json;
  const profit = (row.profit ?? {}) as Json;
  return {
    from: String(row.from ?? ''),
    to: String(row.to ?? ''),
    totals: {
      count: num(totals.count),
      sales: num(totals.sales),
      discounts: num(totals.discounts),
      refunds: num(totals.refunds),
      net: num(totals.net),
    },
    profit: {
      goods: num(profit.goods),
      cost: num(profit.cost),
      linesWithoutCost: num(profit.linesWithoutCost),
      returnedRefunds: num(profit.returnedRefunds),
      returnedCost: num(profit.returnedCost),
      gross: num(profit.gross),
    },
    byDay: list(row.byDay).map((d) => ({
      day: String(d.day),
      count: num(d.count),
      sales: num(d.sales),
    })),
    byMethod: list(row.byMethod).map((m) => ({
      method: m.method as 'cash' | 'gcash' | 'maya' | 'credit',
      count: num(m.count),
      amount: num(m.amount),
    })),
    byPerson: list(row.byPerson).map((p) => ({
      name: String(p.name ?? ''),
      count: num(p.count),
      sales: num(p.sales),
    })),
    items: list(row.items).map((i) => ({
      productId: String(i.productId ?? ''),
      name: String(i.name ?? ''),
      unit: String(i.unit ?? ''),
      qty: num(i.qty),
      amount: num(i.amount),
      cost: i.cost === null || i.cost === undefined ? null : num(i.cost),
    })),
  };
}

interface Loaded<T> {
  data: T | null;
  loading: boolean;
  error: boolean;
}

function useRpc<T>(fn: string, args: Record<string, unknown>, key: string, map: (row: Json) => T) {
  const [state, setState] = useState<Loaded<T> & { key: string }>({
    key: '',
    data: null,
    loading: true,
    error: false,
  });
  useEffect(() => {
    let cancelled = false;
    supabase.rpc(fn, args).then(
      ({ data, error }) => {
        if (cancelled) return;
        setState(
          error || !data
            ? { key, data: null, loading: false, error: true }
            : { key, data: map(data as Json), loading: false, error: false },
        );
      },
      () => !cancelled && setState({ key, data: null, loading: false, error: true }),
    );
    return () => {
      cancelled = true;
    };
    // `args` and `map` follow `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, key]);
  // A range that is still loading never shows the last range's numbers.
  return state.key === key ? state : { data: null, loading: true, error: false };
}

export function useReport(from: string, to: string): Loaded<Report> {
  return useRpc('owner_report', { p_from: from, p_to: to }, `${from}|${to}`, toReport);
}

export function useStockValue(): Loaded<StockValue> {
  return useRpc('owner_stock_value', {}, 'now', (row) => ({
    products: num(row.products),
    atCost: num(row.atCost),
    atPrice: num(row.atPrice),
    withoutCost: num(row.withoutCost),
  }));
}

// ---- Days ("YYYY-MM-DD", Manila) --------------------------------------------------------------------

export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

/** The Monday on or before a day. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

export type Range = 'today' | 'yesterday' | 'week' | 'month' | 'custom';

export function rangeDays(range: Exclude<Range, 'custom'>, today: string) {
  switch (range) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week':
      return { from: weekStart(today), to: today };
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
  }
}

export type Grouping = 'day' | 'week' | 'month';

/** REP-02: the days added up by week (from Monday) or by month. */
export function groupDays(
  days: Report['byDay'],
  grouping: Grouping,
): { key: string; count: number; sales: number }[] {
  const groups = new Map<string, { key: string; count: number; cents: number }>();
  for (const { day, count, sales } of days) {
    const key = grouping === 'day' ? day : grouping === 'week' ? weekStart(day) : day.slice(0, 7);
    const group = groups.get(key) ?? { key, count: 0, cents: 0 };
    group.count += count;
    group.cents += Math.round(sales * 100);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ key, count, cents }) => ({ key, count, sales: cents / 100 }));
}
