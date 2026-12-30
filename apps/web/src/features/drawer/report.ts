import { BOM, csvCell } from '@/features/catalog/export';
import { useEffect, useState } from 'react';
import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { formatPeso } from '@/lib/money';
import { reloadTable } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import { REASON_LABELS, type EntryReason, type EntryType } from './data';
import { shortDay, timeLabel } from './format';

/** SHIFT-04: one day's drawer, as the Owner reads it (Row Level Security: the Owner only). */
export interface DrawerRecord {
  id: string;
  businessDate: string;
  status: 'open' | 'closed' | 'not_counted';
  openedByName: string;
  openedAt: Date;
  openingCash: number;
  /**
   * The opening count by denomination ({"1000": 2, ...}); null for a drawer opened before
   * Nov 27, 2026, when the opening was one typed amount.
   */
  openingCounts: Record<string, number> | null;
  /** The last real count the opening was compared with. */
  prefillCash: number | null;
  prefillDifference: number | null;
  openingReason: string | null;
  closedByName: string | null;
  closedAt: Date | null;
  countedCash: number | null;
  expectedCash: number | null;
  overShort: number | null;
  closingNote: string | null;
}

export interface DrawerEntryRecord {
  id: string;
  type: EntryType;
  amount: number;
  reason: EntryReason;
  note: string | null;
  userName: string;
  createdAt: Date;
}

/** A close or reopen of one drawer, from the audit log: a reopen clears the drawer's closing. */
export interface DrawerEvent {
  id: string;
  kind: 'closed' | 'reopened';
  at: Date;
  by: string;
  counted: number | null;
  overShort: number | null;
  /** The closing note, or the reason for the reopen. */
  note: string | null;
  /** A late count: today's cash sales made before it, waiting for today's drawer. */
  waitingCash?: number;
}

type Row = Record<string, unknown>;

const money = (value: unknown) => (value === null || value === undefined ? null : Number(value));
const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
const when = (value: unknown) => (value ? new Date(String(value)) : null);

const toCounts = (value: unknown): Record<string, number> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([bill, count]) => [
          bill,
          Number(count ?? 0),
        ]),
      )
    : null;

const toRecord = (row: Row): DrawerRecord => ({
  id: String(row.id),
  businessDate: String(row.business_date),
  status: row.status as DrawerRecord['status'],
  openedByName: String(row.opened_by_name ?? ''),
  openedAt: new Date(String(row.opened_at)),
  openingCash: Number(row.opening_cash ?? 0),
  openingCounts: toCounts(row.opening_counts),
  prefillCash: money(row.prefill_cash),
  prefillDifference: money(row.prefill_difference),
  openingReason: text(row.opening_reason),
  closedByName: text(row.closed_by_name),
  closedAt: when(row.closed_at),
  countedCash: money(row.counted_cash),
  expectedCash: money(row.expected_cash),
  overShort: money(row.over_short),
  closingNote: text(row.closing_note),
});

const toEntry = (row: Row): DrawerEntryRecord => ({
  id: String(row.id),
  type: row.type as EntryType,
  amount: Number(row.amount ?? 0),
  reason: row.reason as EntryReason,
  note: text(row.note),
  userName: String(row.user_name ?? ''),
  createdAt: new Date(String(row.created_at)),
});

const SESSION_COLUMNS =
  'id, business_date, status, opened_by_name, opened_at, opening_cash, opening_counts, prefill_cash, prefill_difference, opening_reason, closed_by_name, closed_at, counted_cash, expected_cash, over_short, closing_note';

/** The drawer of one business day ("YYYY-MM-DD"), live. */
export function useDrawerDay(day: string) {
  return useLiveRows({
    table: 'drawer_sessions',
    queryKey: day,
    load: () =>
      supabase.from('drawer_sessions').select(SESSION_COLUMNS).eq('business_date', day).limit(1),
    map: toRecord,
    filter: `business_date=eq.${day}`,
  });
}

/** The store's latest drawer: only it can be reopened. */
export function useLatestDrawer() {
  return useLiveRows({
    table: 'drawer_sessions',
    queryKey: 'latest',
    load: () =>
      supabase
        .from('drawer_sessions')
        .select('id, business_date, status')
        .order('business_date', { ascending: false })
        .limit(1),
    map: (row: Row) => ({ id: String(row.id), businessDate: String(row.business_date) }),
  });
}

/** One drawer's cash in and out, oldest first, live. */
export function useDrawerEntries(sessionId: string | undefined) {
  return useLiveRows({
    table: 'drawer_entries',
    queryKey: sessionId ?? '',
    load: () =>
      sessionId
        ? supabase
            .from('drawer_entries')
            .select('id, type, amount, reason, note, user_name, created_at')
            .eq('session_id', sessionId)
            .order('created_at')
            .limit(300)
        : Promise.resolve({ data: [], error: null }),
    map: toEntry,
    filter: sessionId ? `session_id=eq.${sessionId}` : undefined,
  });
}

const toEvent = (row: Row): DrawerEvent => {
  const after = (row.after ?? {}) as Row;
  const actor = (row.actor ?? {}) as Row;
  return {
    id: String(row.id),
    kind: row.action === 'drawer.reopen' ? 'reopened' : 'closed',
    at: new Date(String(row.created_at)),
    by: String(actor.display_name ?? ''),
    counted: money(after.counted),
    overShort: money(after.overShort),
    note: text(row.reason),
    waitingCash: Number(after.waitingCash ?? 0),
  };
};

/**
 * Every close and reopen of one drawer, oldest first. Reads the audit log, and loads again
 * when the drawer's own row changes: each close and reopen changes it in the same transaction.
 */
export function useDrawerEvents(sessionId: string | undefined) {
  return useLiveRows({
    table: 'drawer_sessions',
    queryKey: sessionId ?? '',
    load: () =>
      sessionId
        ? supabase
            .from('audit_logs')
            .select('id, action, after, reason, created_at, actor:profiles!actor_id(display_name)')
            .eq('target_type', 'drawer')
            .eq('target_id', sessionId)
            .in('action', ['drawer.close', 'drawer.reopen'])
            .order('created_at')
            .limit(100)
        : Promise.resolve({ data: [], error: null }),
    map: toEvent,
    filter: sessionId ? `id=eq.${sessionId}` : undefined,
  });
}

export type SaleFlag =
  | 'price_changed'
  | 'settings_changed'
  | 'product_inactive'
  | 'discount_changed'
  | 'deal_changed'
  | 'stock_negative'
  | 'duplicate_reference'
  | 'late'
  | 'clock_ahead';

/** What each flag tells the Owner (POS-09, POS-13, POS-14). */
export const FLAG_LABELS: Record<SaleFlag, string> = {
  late: 'Late: made on an earlier day',
  price_changed: "Price differed from the store's",
  settings_changed: 'Rounding or VAT setting differed',
  product_inactive: 'Product was turned off',
  discount_changed: 'Discount differed from the preset',
  deal_changed: 'Deal no longer added up',
  stock_negative: 'Stock went below zero',
  duplicate_reference: 'Reference used on another sale',
  clock_ahead: "Phone's clock was ahead",
};

export interface FlaggedSale {
  id: string;
  receiptNo: string;
  salesperson: string;
  /** By the phone's clock. */
  madeAt: Date;
  /** When the store got it. */
  syncedAt: Date;
  total: number;
  flags: SaleFlag[];
  madeOffline: boolean;
  /** Pesos below the store's price (below zero: above it); null when the price wasn't flagged. */
  less: number | null;
}

/** POS-10: a sale of this drawer that was voided. */
export interface DrawerVoid {
  id: string;
  receiptNo: string;
  salesperson: string;
  total: number;
  /** Cash given back from the drawer, and GCash/Maya sent back by the Owner. */
  cash: number;
  ewallet: number;
  /** Taken off what this customer owes; no money moved. */
  credit: number;
  customer: string | null;
  refundReference: string | null;
  at: Date;
  by: string;
  reason: string;
}

/** POS-10: a return whose cash left this drawer, or a GCash/Maya return of its day. */
export interface DrawerReturn {
  id: string;
  receiptNo: string;
  salesperson: string;
  at: Date;
  by: string;
  reason: string;
  refund: number;
  method: 'cash' | 'gcash' | 'maya' | 'credit';
  cashRefund: number | null;
  refundReference: string | null;
  defective: boolean;
  items: {
    name: string;
    unit: string;
    qty: number;
    refund: number;
    condition: 'stock' | 'damaged';
    unitCost: number;
  }[];
}

/** POS-11: a correction whose cash moved in this drawer, or one without cash on its day. */
export interface DrawerCorrection {
  id: string;
  /** The original sale. */
  receiptNo: string;
  salesperson: string;
  at: Date;
  by: string;
  reason: string;
  totalBefore: number;
  totalAfter: number;
  /** Into the drawer (+) or out of it (−). */
  cash: number;
  ewallet: { method: 'gcash' | 'maya'; amount: number; reference: string | null }[];
  items: { name: string; unit: string; from: number; to: number }[];
  /** What customers owe changed by this much; nothing here without a utang part. */
  credit?: number;
  customerBefore?: string | null;
  customerAfter?: string | null;
}

/** CRED-03: a payment on a customer's utang, on this drawer's day. */
export interface UtangPayment {
  id: string;
  at: Date;
  customer: string;
  method: 'cash' | 'gcash' | 'maya';
  amount: number;
  reference: string | null;
  by: string;
}

/** SHIFT-04: one drawer's sales, summed on the server (the Owner only). */
export interface DrawerSales {
  count: number;
  total: number;
  /** What the package deals and the preset discounts took off together (POS-03). */
  discounts: number;
  /** The package deals' part of it, shown apart as on the cart and the slip. */
  dealDiscounts: number;
  /** The Owner's preset discounts' part of it. */
  presetDiscounts: number;
  /** Cash handed back from this drawer for returns (POS-10). */
  cashRefunds: number;
  /** Cash that corrections of sales put in (+) or took out (−) (POS-11). */
  cashCorrections: number;
  corrections: DrawerCorrection[];
  voids: DrawerVoid[];
  returns: DrawerReturn[];
  /** Cash is what went into the drawer; a split sale counts under each of its methods. */
  methods: { method: 'cash' | 'gcash' | 'maya' | 'credit'; count: number; amount: number }[];
  /** Utang payments: the cash is in this drawer, GCash and Maya are not (CRED-03). */
  utangCash: number;
  utangPayments: UtangPayment[];
  /** Utang money the store owed and gave back (Dec 23, 2026): the cash came out of this drawer. */
  utangBackCash: number;
  utangBack: UtangPayment[];
  salespeople: { name: string; count: number; total: number }[];
  flaggedCount: number;
  /** The first 200 flagged sales, oldest first. */
  flagged: FlaggedSale[];
}

const toUtangList = (part: Row): UtangPayment[] =>
  ((part.list as Row[] | undefined) ?? []).map((p) => ({
    id: String(p.id),
    at: new Date(String(p.at)),
    customer: String(p.customer ?? ''),
    method: p.method as UtangPayment['method'],
    amount: Number(p.amount ?? 0),
    reference: text(p.reference),
    by: String(p.by ?? ''),
  }));

const toDrawerSales = (row: Row): DrawerSales => ({
  count: Number(row.count ?? 0),
  total: Number(row.total ?? 0),
  discounts: Number(row.discounts ?? 0),
  dealDiscounts: Number(row.dealDiscounts ?? 0),
  presetDiscounts: Number(row.presetDiscounts ?? 0),
  cashRefunds: Number(row.cashRefunds ?? 0),
  cashCorrections: Number(row.cashCorrections ?? 0),
  corrections: ((row.corrections ?? []) as Row[]).map((c) => ({
    id: String(c.id),
    receiptNo: String(c.receiptNo ?? ''),
    salesperson: String(c.salesperson ?? ''),
    at: new Date(String(c.at)),
    by: String(c.by ?? ''),
    reason: String(c.reason ?? ''),
    totalBefore: Number(c.totalBefore ?? 0),
    totalAfter: Number(c.totalAfter ?? 0),
    cash: Number(c.cash ?? 0),
    ewallet: ((c.ewallet ?? []) as Row[]).map((e) => ({
      method: e.method === 'maya' ? ('maya' as const) : ('gcash' as const),
      amount: Number(e.amount ?? 0),
      reference: text(e.reference),
    })),
    items: ((c.items ?? []) as Row[]).map((i) => ({
      name: String(i.name ?? ''),
      unit: String(i.unit ?? ''),
      from: Number(i.from ?? 0),
      to: Number(i.to ?? 0),
    })),
    credit: Number(c.credit ?? 0),
    customerBefore: text(c.customerBefore),
    customerAfter: text(c.customerAfter),
  })),
  voids: ((row.voids ?? []) as Row[]).map((v) => ({
    id: String(v.id),
    receiptNo: String(v.receiptNo ?? ''),
    salesperson: String(v.salesperson ?? ''),
    total: Number(v.total ?? 0),
    cash: Number(v.cash ?? 0),
    ewallet: Number(v.ewallet ?? 0),
    credit: Number(v.credit ?? 0),
    customer: text(v.customer),
    refundReference: text(v.refundReference),
    at: new Date(String(v.at)),
    by: String(v.by ?? ''),
    reason: String(v.reason ?? ''),
  })),
  returns: ((row.returns ?? []) as Row[]).map((r) => ({
    id: String(r.id),
    receiptNo: String(r.receiptNo ?? ''),
    salesperson: String(r.salesperson ?? ''),
    at: new Date(String(r.at)),
    by: String(r.by ?? ''),
    reason: String(r.reason ?? ''),
    refund: Number(r.refund ?? 0),
    method: (r.method ?? 'cash') as DrawerReturn['method'],
    cashRefund: money(r.cashRefund),
    refundReference: text(r.refundReference),
    defective: r.defective === true,
    items: ((r.items ?? []) as Row[]).map((i) => ({
      name: String(i.name ?? ''),
      unit: String(i.unit ?? ''),
      qty: Number(i.qty ?? 0),
      refund: Number(i.refund ?? 0),
      condition: i.condition === 'damaged' ? ('damaged' as const) : ('stock' as const),
      unitCost: Number(i.unitCost ?? 0),
    })),
  })),
  methods: ((row.methods ?? []) as Row[]).map((m) => ({
    method: m.method as DrawerSales['methods'][number]['method'],
    count: Number(m.count ?? 0),
    amount: Number(m.amount ?? 0),
  })),
  utangCash: Number(((row.utangPaid ?? {}) as Row).cash ?? 0),
  utangPayments: toUtangList((row.utangPaid ?? {}) as Row),
  utangBackCash: Number(((row.utangBack ?? {}) as Row).cash ?? 0),
  utangBack: toUtangList((row.utangBack ?? {}) as Row),
  salespeople: ((row.salespeople ?? []) as Row[]).map((p) => ({
    name: String(p.name ?? ''),
    count: Number(p.count ?? 0),
    total: Number(p.total ?? 0),
  })),
  flaggedCount: Number(row.flaggedCount ?? 0),
  flagged: ((row.flagged ?? []) as Row[]).map((f) => ({
    id: String(f.id),
    receiptNo: String(f.receiptNo ?? ''),
    salesperson: String(f.salesperson ?? ''),
    madeAt: new Date(String(f.madeAt)),
    syncedAt: new Date(String(f.syncedAt)),
    total: Number(f.total ?? 0),
    flags: (f.flags ?? []) as SaleFlag[],
    madeOffline: f.madeOffline === true,
    less: money(f.less),
  })),
});

/** GCash or Maya given back for returns on this drawer's day (sent by the Owner, POS-10). */
export const refundedBy = (sales: DrawerSales | null, method: 'gcash' | 'maya') =>
  Math.round(
    (sales?.returns ?? [])
      .filter((ret) => ret.method === method)
      .reduce((sum, ret) => sum + ret.refund, 0) * 100,
  ) / 100;

/** GCash or Maya that corrections added (+) or took off (−) on this drawer's day (POS-11). */
export const correctedBy = (sales: DrawerSales | null, method: 'gcash' | 'maya') =>
  Math.round(
    (sales?.corrections ?? [])
      .flatMap((fix) => fix.ewallet)
      .filter((each) => each.method === method)
      .reduce((sum, each) => sum + each.amount, 0) * 100,
  ) / 100;

/** What stayed in GCash or Maya: paid, less refunds, with corrections. */
export const keptBy = (sales: DrawerSales | null, method: 'gcash' | 'maya') =>
  Math.round(
    (paidBy(sales, method) - refundedBy(sales, method) + correctedBy(sales, method)) * 100,
  ) / 100;

const signedPeso = (amount: number) => `${amount < 0 ? '−' : '+'}${formatPeso(Math.abs(amount))}`;

/** "Chips Classic 2 → 3, Cola 0 → 1", and the money: "+₱130.00 cash", "−₱45.00 GCash, ref GC1". */
export const correctionWords = (fix: DrawerCorrection) => ({
  items: fix.items.map((item) => `${item.name} ${item.from} → ${item.to}`).join(', '),
  money:
    [
      fix.cash !== 0 ? `${signedPeso(fix.cash)} cash` : null,
      ...fix.ewallet.map(
        (each) =>
          `${signedPeso(each.amount)} ${METHOD_NAMES[each.method]}${each.reference ? `, ref ${each.reference}` : ''}`,
      ),
      fix.customerBefore && fix.customerAfter && fix.customerBefore !== fix.customerAfter
        ? `utang moved from ${fix.customerBefore} to ${fix.customerAfter}`
        : null,
      fix.credit
        ? `${signedPeso(fix.credit)} utang${!fix.customerBefore || !fix.customerAfter || fix.customerBefore === fix.customerAfter ? ` (${fix.customerAfter ?? fix.customerBefore ?? ''})` : ''}`
        : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'No money moved',
});

/** The same flags in a few words, for the one line on the Cash drawer screen. */
const FLAG_WORDS: Record<SaleFlag, string> = {
  late: 'made on an earlier day',
  price_changed: 'old price',
  settings_changed: 'rounding or VAT differed',
  product_inactive: 'product turned off',
  discount_changed: 'old discount',
  deal_changed: 'old deal',
  stock_negative: 'stock below zero',
  duplicate_reference: 'reference used twice',
  clock_ahead: 'phone clock ahead',
};

/** "old price, ₱3.00 less, stock below zero". */
export const flagWords = (sale: FlaggedSale) =>
  sale.flags
    .map((flag) =>
      flag === 'price_changed' && sale.less
        ? `${FLAG_WORDS[flag]}, ${formatPeso(Math.abs(sale.less))} ${sale.less > 0 ? 'less' : 'more'}`
        : FLAG_WORDS[flag],
    )
    .join(', ');

/** The amount paid by one method, 0 when none. */
export const paidBy = (
  sales: DrawerSales | null,
  method: DrawerSales['methods'][number]['method'],
) => sales?.methods.find((m) => m.method === method)?.amount ?? 0;

/**
 * One drawer's sales summary, loaded again whenever one of its sales arrives or changes (a sale
 * made offline joins when it syncs). One small answer from `drawer_sales`, not every sale.
 */
export function useDrawerSales(sessionId: string | undefined) {
  return useLiveRows({
    table: 'sales',
    queryKey: sessionId ?? '',
    load: () =>
      sessionId
        ? supabase
            .rpc('drawer_sales', { p_session_id: sessionId })
            .then(({ data, error }) => ({ data: data ? [data as Row] : null, error }))
        : Promise.resolve({ data: [], error: null }),
    map: toDrawerSales,
    filter: sessionId ? `session_id=eq.${sessionId}` : undefined,
  });
}

export interface SaleListRow {
  kind: 'sale' | 'return';
  id: string;
  /** The sale the row opens; for a return, the sale it came from. */
  saleId: string;
  /** As the server sent it: the next page starts after it, to the microsecond. */
  at: string;
  salesperson: string;
  /** What was sold, or what went back for a return. */
  total: number;
  status: 'completed' | 'voided' | 'corrected' | 'returned';
  methods: DrawerSales['methods'][number]['method'][];
  /** The first products; `lines` is how many there are. */
  items: { name: string; unit: string; qty: number }[];
  lines: number;
}

export interface SaleListPage {
  rows: SaleListRow[];
  hasMore: boolean;
}

const toSaleListPage = (row: Row): SaleListPage => ({
  hasMore: row.hasMore === true,
  rows: ((row.rows ?? []) as Row[]).map((sale) => ({
    kind: sale.kind === 'return' ? ('return' as const) : ('sale' as const),
    id: String(sale.id),
    saleId: String(sale.saleId),
    at: String(sale.at),
    salesperson: String(sale.salesperson ?? ''),
    total: Number(sale.total ?? 0),
    status: sale.status as SaleListRow['status'],
    methods: (sale.methods ?? []) as SaleListRow['methods'],
    items: ((sale.items ?? []) as Row[]).map((item) => ({
      name: String(item.name ?? ''),
      unit: String(item.unit ?? ''),
      qty: Number(item.qty ?? 0),
    })),
    lines: Number(sale.lines ?? 0),
  })),
});

/**
 * The first page loaded again, with the older pages already on screen kept under it. They are
 * dropped when the new page no longer reaches them, so a gap is never hidden.
 */
export function withFirstPage(shown: SaleListPage | null, first: SaleListPage): SaleListPage {
  const last = first.rows[first.rows.length - 1];
  if (!shown || !last || !first.hasMore) return first;
  const at = shown.rows.findIndex((row) => row.id === last.id);
  const older = at < 0 ? [] : shown.rows.slice(at + 1);
  return older.length === 0 ? first : { rows: [...first.rows, ...older], hasMore: shown.hasMore };
}

/**
 * One drawer's sales and returns, newest first, 50 at a time. Only the first page loads again
 * when a sale arrives (Free plan egress); `loadMore` adds the next one.
 */
export function useDrawerSaleList(sessionId: string) {
  const first = useLiveRows({
    table: 'sales',
    queryKey: `list:${sessionId}`,
    load: () =>
      supabase
        .rpc('drawer_sale_list', { p_session_id: sessionId })
        .then(({ data, error }) => ({ data: data ? [data as Row] : null, error })),
    map: toSaleListPage,
    filter: `session_id=eq.${sessionId}`,
  });
  const page = first.data[0] ?? null;
  const [seen, setSeen] = useState<SaleListPage | null>(null);
  const [shown, setShown] = useState<SaleListPage | null>(null);
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');
  if (page && page !== seen) {
    setSeen(page);
    setShown(withFirstPage(shown, page));
  }

  const loadMore = async () => {
    const last = shown?.rows[shown.rows.length - 1];
    if (!last) return;
    setMore('loading');
    const { data, error } = await supabase.rpc('drawer_sale_list', {
      p_session_id: sessionId,
      p_before: last.at,
      p_before_id: last.id,
    });
    if (error || !data) return setMore('failed');
    const next = toSaleListPage(data as Row);
    setShown((now) =>
      // The list was cut back meanwhile: this page would leave a gap.
      now && now.rows[now.rows.length - 1]?.id === last.id
        ? { rows: [...now.rows, ...next.rows], hasMore: next.hasMore }
        : now,
    );
    setMore('idle');
  };

  return { list: shown, loading: first.loading, error: first.error, more, loadMore };
}

/** Returns and utang payments don't change a sale, so the figures also load again this often. */
export const SLOW_RELOAD_MS = 2 * 60_000;

/** Keeps an open drawer's figures right while its screen stays open. */
export function useSlowReload(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reloadTable('sales');
    }, SLOW_RELOAD_MS);
    return () => clearInterval(timer);
  }, [on]);
}

/** POS-14: how many sales wait for the next drawer to open. Never their pesos. */
export function useWaitingSales(on: boolean): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!on) return;
    let current = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      void supabase
        .from('sales')
        .select('id', { count: 'exact', head: true })
        .is('session_id', null)
        .eq('status', 'completed')
        .then(({ count: waiting }) => {
          if (current && waiting !== null) setCount(waiting);
        });
    };
    load();
    const timer = setInterval(load, SLOW_RELOAD_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      current = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [on]);
  return on ? count : 0;
}

/**
 * Opening + cash sales + utang paid in cash − utang cash given back + cash in − cash out − cash
 * refunds ± corrections:
 * what the drawer should hold, as the server works it out.
 */
export function expectedFrom(
  record: DrawerRecord,
  entries: DrawerEntryRecord[],
  cashSales = 0,
  cashRefunds = 0,
  cashCorrections = 0,
  utangCash = 0,
  utangBackCash = 0,
) {
  const cashIn = entries.filter((e) => e.type === 'cash_in').reduce((s, e) => s + e.amount, 0);
  const cashOut = entries.filter((e) => e.type === 'cash_out').reduce((s, e) => s + e.amount, 0);
  return {
    cashIn,
    cashOut,
    cashSales,
    cashRefunds,
    cashCorrections,
    expected:
      record.openingCash +
      cashSales +
      utangCash -
      utangBackCash +
      cashIn -
      cashOut -
      cashRefunds +
      cashCorrections,
  };
}

/** The Owner only, with a reason: the latest drawer opens again (SHIFT-01). */
export async function reopenDrawer(sessionId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc('reopen_drawer', {
    p_session_id: sessionId,
    p_reason: reason,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

export interface Movement {
  at: Date | null;
  kind: 'opened' | EntryType | 'closed' | 'reopened' | 'not_counted';
  type: string;
  note: string;
  by: string;
  /** Pesos, signed for cash in and out; null when there is no amount. */
  amount: number | null;
}

const closeResult = (overShort: number | null) =>
  overShort === null
    ? ''
    : overShort === 0
      ? 'Exact'
      : `${overShort < 0 ? 'Short' : 'Over'} ${formatPeso(Math.abs(overShort))}`;

/**
 * A reopened drawer nobody recounted: the result of its last count, so a shortage doesn't
 * drop out of the headline. Null for any other drawer.
 */
export function earlierCount(record: DrawerRecord, events: DrawerEvent[]): string | null {
  if (record.status !== 'not_counted') return null;
  const last = events.filter((event) => event.kind === 'closed').pop();
  if (!last || last.overShort === null) return null;
  return `Earlier count before the reopen: ${closeResult(last.overShort).toLowerCase()}`;
}

const noteOf = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ');

/**
 * A count by denomination as words, largest bill first, leaving out what wasn't there:
 * "₱1,000 × 2, ₱100 × 1, ₱20 × 2", or "nothing" for an empty drawer.
 */
export function countsText(counts: Readonly<Record<string, number>>): string {
  const parts = Object.entries(counts)
    .filter(([, count]) => count > 0)
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([bill, count]) => `₱${Number(bill).toLocaleString('en-PH')} × ${count}`);
  return parts.length > 0 ? parts.join(', ') : 'nothing';
}

const METHOD_NAMES = { cash: 'cash', gcash: 'GCash', maya: 'Maya', credit: 'utang' } as const;

/** "Chips Classic × 2 damaged, Rice × 1.25 kg back to stock". */
export const returnItemsText = (items: DrawerReturn['items']) =>
  items
    .map(
      (item) =>
        `${item.name} × ${item.qty}${item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : ''} ${item.condition === 'damaged' ? 'damaged' : 'back to stock'}`,
    )
    .join(', ');

/** "₱45.00 cash from the drawer", "₱45.00 GCash, ref GC777". */
export const refundWords = (ret: DrawerReturn) =>
  ret.method === 'cash'
    ? `${formatPeso(ret.cashRefund ?? ret.refund)} cash from the drawer${ret.cashRefund !== null && ret.cashRefund !== ret.refund ? ` (${formatPeso(ret.refund)} rounded)` : ''}`
    : ret.method === 'credit'
      ? `${formatPeso(ret.refund)} off the utang`
      : `${formatPeso(ret.refund)} ${METHOD_NAMES[ret.method]}${ret.refundReference ? `, ref ${ret.refundReference}` : ''}`;

/** POS-10: damaged items written off, at their cost when sold. */
export function damagedItems(sales: DrawerSales | null) {
  return (sales?.returns ?? []).flatMap((ret) =>
    ret.items
      .filter((item) => item.condition === 'damaged')
      .map((item) => ({
        name: item.name,
        unit: item.unit,
        qty: item.qty,
        receiptNo: ret.receiptNo,
        cost: Math.round(item.qty * item.unitCost * 100) / 100,
      })),
  );
}

const manilaDay = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

/**
 * "Counted later (Nov 18, 1:37 PM)": a drawer counted on a later day than its own, before that
 * day's drawer opened (the owner's decision of Nov 13, 2026). It may be days later, or in the
 * afternoon, so the words name the day and time. Null otherwise.
 */
export function countedLater(businessDate: string, at: Date | null): string | null {
  if (!at) return null;
  const day = manilaDay(at);
  return day > businessDate ? `Counted later (${shortDay(day)}, ${timeLabel(at)})` : null;
}

/** "₱45.00 in cash sales were made Nov 18 before this count": cash that may sit in the count. */
export function waitingNote(at: Date | null, waitingCash: number): string | null {
  if (!at || waitingCash <= 0) return null;
  return `${formatPeso(waitingCash)} in cash sales were made ${shortDay(manilaDay(at))} before this count`;
}

/** The movement's own day, "YYYY-MM-DD": a late count happens on a later day than the drawer's. */
export const movementDay = (at: Date | null, businessDate: string) =>
  at ? manilaDay(at) : businessDate;

/** "Closed when Test Special 5 opened Nov 13's drawer": who closed it, without counting it. */
function notCountedNote(record: DrawerRecord): string {
  if (!record.closedByName) return 'Closed when the next drawer opened';
  const day = record.closedAt
    ? record.closedAt.toLocaleDateString('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
      })
    : null;
  return day
    ? `Closed when ${record.closedByName} opened ${day}'s drawer`
    : `Closed when ${record.closedByName} opened the next drawer`;
}

/**
 * The day in time order, as the report's table and the CSV show it: every close and reopen
 * included, so a count that a reopen set aside stays visible.
 */
export function movements(
  record: DrawerRecord,
  entries: DrawerEntryRecord[],
  events: DrawerEvent[] = [],
): Movement[] {
  const list: Movement[] = [
    {
      at: record.openedAt,
      kind: 'opened',
      type: 'Opened',
      note: noteOf(
        record.openingCounts ? `Counted ${countsText(record.openingCounts)}` : null,
        record.openingReason,
      ),
      by: record.openedByName,
      amount: record.openingCash,
    },
    ...entries.map((entry) => ({
      at: entry.createdAt,
      kind: entry.type,
      type: entry.type === 'cash_in' ? 'Cash in' : 'Cash out',
      note: [REASON_LABELS[entry.reason], entry.note].filter(Boolean).join(' · '),
      by: entry.userName,
      amount: entry.type === 'cash_in' ? entry.amount : -entry.amount,
    })),
    ...events.map((event) =>
      event.kind === 'reopened'
        ? {
            at: event.at,
            kind: event.kind,
            type: 'Reopened',
            note: event.note ? `Reason: ${event.note}` : '',
            by: event.by,
            amount: null,
          }
        : {
            at: event.at,
            kind: event.kind,
            type: 'Closed',
            note: noteOf(
              closeResult(event.overShort),
              countedLater(record.businessDate, event.at),
              waitingNote(event.at, event.waitingCash ?? 0),
              event.note,
            ),
            by: event.by,
            amount: event.counted,
          },
    ),
  ];
  // The events are still loading or failed: the drawer's own row still shows its closing.
  if (record.status === 'closed' && !events.some((event) => event.kind === 'closed')) {
    list.push({
      at: record.closedAt,
      kind: 'closed',
      type: 'Closed',
      note: noteOf(
        closeResult(record.overShort),
        countedLater(record.businessDate, record.closedAt),
        record.closingNote,
      ),
      by: record.closedByName ?? '',
      amount: record.countedCash,
    });
  } else if (record.status === 'not_counted') {
    list.push({
      at: record.closedAt,
      kind: 'not_counted',
      type: 'Not counted',
      // Nobody counted it: the person named here only opened the next day's drawer.
      note: notCountedNote(record),
      by: '',
      amount: null,
    });
  }
  return list.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

export const DRAWER_CSV_HEADERS = ['Date', 'Time', 'Type', 'Reason / note', 'By', 'Amount'];

/**
 * What the sales took off, "Deals" and "Discount" apart as on the cart and the slip (the
 * Tester, Nov 29, 2026). A report without the split shows the one total, as before.
 */
export function discountLines(
  sales: DrawerSales,
): { label: string; note: string; amount: number }[] {
  if (sales.dealDiscounts > 0 || sales.presetDiscounts > 0) {
    return [
      ...(sales.dealDiscounts > 0
        ? [{ label: 'Deals', note: 'Package deals', amount: sales.dealDiscounts }]
        : []),
      ...(sales.presetDiscounts > 0
        ? [{ label: 'Discount', note: 'Preset discounts', amount: sales.presetDiscounts }]
        : []),
    ];
  }
  return sales.discounts > 0
    ? [{ label: 'Discounts given', note: 'Preset discounts and deals', amount: sales.discounts }]
    : [];
}

/** The CSV's closing lines: expected, counted and over/short, so the file reads on its own. */
export function drawerSummary(
  record: DrawerRecord,
  entries: DrawerEntryRecord[],
  events: DrawerEvent[] = [],
  sales: DrawerSales | null = null,
): { type: string; note: string; amount: number | null }[] {
  const expected =
    record.expectedCash ??
    expectedFrom(
      record,
      entries,
      paidBy(sales, 'cash'),
      sales?.cashRefunds ?? 0,
      sales?.cashCorrections ?? 0,
      sales?.utangCash ?? 0,
      sales?.utangBackCash ?? 0,
    ).expected;
  const counted = record.status === 'closed' ? record.countedCash : null;
  const overShort = record.status === 'closed' ? record.overShort : null;
  const missing =
    record.status === 'not_counted' ? 'Not counted' : record.status === 'open' ? 'Still open' : '';
  const salesLines = sales
    ? [
        {
          type: 'Sales',
          note: `${sales.count} ${sales.count === 1 ? 'sale' : 'sales'}`,
          amount: sales.total,
        },
        ...discountLines(sales).map(({ label, note, amount }) => ({ type: label, note, amount })),
        {
          type: 'Cash sales',
          note:
            sales.voids.length > 0 ? 'In the drawer; voided sales not counted' : 'In the drawer',
          amount: paidBy(sales, 'cash'),
        },
        { type: 'GCash', note: 'Not in the drawer', amount: paidBy(sales, 'gcash') },
        ...(refundedBy(sales, 'gcash') > 0
          ? [
              {
                type: 'GCash refunds',
                note: `Sent back by the Owner; GCash kept ${formatPeso(keptBy(sales, 'gcash'))}`,
                amount: -refundedBy(sales, 'gcash'),
              },
            ]
          : []),
        { type: 'Maya', note: 'Not in the drawer', amount: paidBy(sales, 'maya') },
        ...(refundedBy(sales, 'maya') > 0
          ? [
              {
                type: 'Maya refunds',
                note: `Sent back by the Owner; Maya kept ${formatPeso(keptBy(sales, 'maya'))}`,
                amount: -refundedBy(sales, 'maya'),
              },
            ]
          : []),
        ...(paidBy(sales, 'credit') > 0
          ? [
              {
                type: 'Utang',
                note: 'Owed by customers, not in the drawer',
                amount: paidBy(sales, 'credit'),
              },
            ]
          : []),
        ...sales.utangPayments.map((payment) => ({
          type: `Utang paid by ${payment.customer}`,
          note: noteOf(
            payment.method === 'cash' ? 'cash, into the drawer' : METHOD_NAMES[payment.method],
            payment.reference && `ref ${payment.reference}`,
            `taken by ${payment.by}`,
          ),
          amount: payment.amount,
        })),
        ...sales.utangBack.map((back) => ({
          type: `Utang money given back to ${back.customer}`,
          note: noteOf(
            back.method === 'cash' ? 'cash, out of the drawer' : METHOD_NAMES[back.method],
            back.reference && `ref ${back.reference}`,
            `approved by ${back.by}`,
          ),
          amount: -back.amount,
        })),
        ...sales.salespeople.map((person) => ({
          type: `Sold by ${person.name}`,
          note: `${person.count} ${person.count === 1 ? 'sale' : 'sales'}`,
          amount: person.total,
        })),
        ...sales.flagged.map((sale) => ({
          type: `Check ${sale.receiptNo}`,
          note: noteOf(sale.salesperson, sale.flags.map((flag) => FLAG_LABELS[flag]).join(', ')),
          amount: sale.total,
        })),
        ...sales.voids.map((sale) => ({
          type: `Voided ${sale.receiptNo}`,
          note: noteOf(
            sale.salesperson,
            `by ${sale.by}`,
            sale.cash > 0 ? `${formatPeso(sale.cash)} cash back` : null,
            sale.ewallet > 0
              ? `${formatPeso(sale.ewallet)} GCash/Maya sent back${sale.refundReference ? `, ref ${sale.refundReference}` : ''}`
              : null,
            sale.credit > 0
              ? `${formatPeso(sale.credit)} off what ${sale.customer ?? 'the customer'} owes`
              : null,
            `Reason: ${sale.reason}`,
            'already left out of the sales above',
          ),
          amount: -sale.total,
        })),
        ...sales.returns.map((ret) => ({
          type: `Return ${ret.receiptNo}`,
          note: noteOf(
            returnItemsText(ret.items),
            refundWords(ret),
            ret.defective ? 'defective' : null,
            `by ${ret.by}`,
            `Reason: ${ret.reason}`,
          ),
          amount: -ret.refund,
        })),
        ...sales.corrections.map((fix) => {
          const words = correctionWords(fix);
          return {
            type: `Corrected ${fix.receiptNo}`,
            note: noteOf(
              fix.salesperson,
              `${formatPeso(fix.totalBefore)} → ${formatPeso(fix.totalAfter)}`,
              words.items || null,
              words.money,
              `by ${fix.by}`,
              `Reason: ${fix.reason}`,
            ),
            amount: Math.round((fix.totalAfter - fix.totalBefore) * 100) / 100,
          };
        }),
        ...(sales.cashCorrections !== 0
          ? [
              {
                type: 'Cash from corrections',
                note: sales.cashCorrections > 0 ? 'Into the drawer' : 'Out of the drawer',
                amount: sales.cashCorrections,
              },
            ]
          : []),
        ...(sales.cashRefunds > 0
          ? [{ type: 'Cash refunds', note: 'Out of the drawer', amount: -sales.cashRefunds }]
          : []),
        ...damagedItems(sales).map((item) => ({
          type: `Damaged ${item.name}`,
          note: `${item.qty}${item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : ''} from ${item.receiptNo}, written off at cost`,
          amount: -item.cost,
        })),
      ]
    : [];
  return [
    ...salesLines,
    { type: 'Expected', note: record.status === 'open' ? 'So far' : '', amount: expected },
    { type: 'Counted', note: counted === null ? missing : '', amount: counted },
    {
      type: 'Over/short',
      note:
        overShort === null
          ? noteOf(missing, earlierCount(record, events))
          : overShort === 0
            ? 'Exact'
            : overShort < 0
              ? 'Short'
              : 'Over',
      amount: overShort,
    },
  ];
}

/** SHIFT-04: the day's movements as CSV for Excel, like the product export. */
export function drawerCsv(
  record: DrawerRecord,
  entries: DrawerEntryRecord[],
  events: DrawerEvent[] = [],
  sales: DrawerSales | null = null,
): string {
  const summary = drawerSummary(record, entries, events, sales).map((line) =>
    [
      csvCell(record.businessDate),
      '',
      csvCell(line.type),
      csvCell(line.note),
      '',
      line.amount === null ? '' : line.amount.toFixed(2),
    ].join(','),
  );
  const rows = movements(record, entries, events).map((move) =>
    [
      csvCell(movementDay(move.at, record.businessDate)),
      csvCell(
        move.at
          ? move.at.toLocaleTimeString('en-PH', {
              hour: 'numeric',
              minute: '2-digit',
              timeZone: 'Asia/Manila',
            })
          : '',
      ),
      csvCell(move.type),
      csvCell(move.note),
      csvCell(move.by),
      move.amount === null ? '' : move.amount.toFixed(2),
    ].join(','),
  );
  return `${BOM}${[DRAWER_CSV_HEADERS.join(','), ...rows, ...summary].join('\r\n')}\r\n`;
}
