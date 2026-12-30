import { useEffect, useRef, useState } from 'react';
import { timeText } from '@/features/attendance/clock';
import { useOnline } from '@/hooks/useOnline';
import { formatPeso } from '@/lib/money';
import { supabase } from '@/lib/supabase';

/**
 * AUTH-06: the view-only Owner's five reads. The server works every number out and refuses this
 * role everywhere else; nothing here is kept on the device, and no table is watched live.
 */
export type ViewRange = 'today' | 'week' | 'month';
export type DayState = 'none' | 'not_in' | 'rest' | 'absent' | 'in' | 'done' | 'no_out';

interface Dates {
  today: string;
  from: string;
  to: string;
}
export interface StoreView extends Dates {
  sales: number;
  /** The same stretch a week or a month earlier; null when there is nothing that old. */
  before: number | null;
  profit: number;
  noCost: boolean;
  days: { day: string; sales: number }[];
  drawer: {
    state: 'none' | 'open' | 'not_counted' | 'matched' | 'short' | 'over';
    amount: number | null;
  };
  lowOrOut: number;
  best: { name: string; amount: number }[];
}
export interface StockLine {
  name: string;
  unit: string;
  qty: number;
}
export interface StockView {
  enough: number;
  low: number;
  out: number;
  lowOrOut: (StockLine & { state: 'low' | 'out' })[];
  rest: StockLine[];
}
export interface SalesView {
  today: string;
  count: number;
  more: boolean;
  lines: { at: string; name: string; amount: number }[];
  stamp: string;
}
export interface DayTimes {
  state: DayState;
  in: string | null;
  out: string | null;
  lateMinutes: number;
}
export interface StaffPerson extends DayTimes {
  id: string;
  name: string;
  sales: number;
  count: number;
  daysIn: number;
  late: number;
  absent: number;
}
export interface StaffView extends Dates {
  here: number;
  late: number;
  absent: number;
  people: StaffPerson[];
}
export interface PersonView extends Dates {
  name: string;
  sales: number;
  daysIn: number;
  late: number;
  absent: number;
  days: (DayTimes & { day: string; sales: number })[];
}

export interface Polled<T> {
  data: T | null;
  /** The last answer for any choice of dates, for what does not depend on them. */
  last: T | null;
  /** The last try did not work; `data`, if any, is from before. */
  failed: boolean;
  online: boolean;
}

/** An answer that never came (a phone that slept) stops blocking the next try after this long. */
const GIVE_UP_MS = 30_000;

/**
 * Loads when the page opens and again when the phone comes back to it, then every `every`
 * milliseconds. Nothing is asked while the app is in the background or offline.
 */
function usePolled<T>(
  key: string,
  load: (last: T | null) => Promise<T>,
  { every, version = '' }: { every?: number; version?: string | number } = {},
): Polled<T> {
  const online = useOnline();
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({
    key,
    data: null,
    failed: false,
  });
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    if (!online) return;
    let run = 0;
    let askedAt = 0;
    let last: T | null = null;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      if (askedAt && Date.now() - askedAt < GIVE_UP_MS) return;
      askedAt = Date.now();
      const mine = ++run;
      latest.current(last).then(
        (data) => {
          if (mine !== run) return;
          askedAt = 0;
          last = data;
          setState({ key, data, failed: false });
        },
        () => {
          if (mine !== run) return;
          askedAt = 0;
          setState((now) => ({ key, data: now.key === key ? now.data : null, failed: true }));
        },
      );
    };
    ask();
    const timer = every ? window.setInterval(ask, every) : undefined;
    document.addEventListener('visibilitychange', ask);
    return () => {
      run = -1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [key, version, every, online]);
  // Another range's numbers are never shown as this one's.
  return state.key === key
    ? { data: state.data, last: state.data, failed: state.failed, online }
    : { data: null, last: state.data, failed: false, online };
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error || !data) throw error ?? new Error('No answer.');
  return data as T;
}

const TWO_MINUTES = 120_000;
/** How live Sales is (the owner, Dec 30, 2026). */
const TEN_SECONDS = 10_000;
export const SALES_PAGE = 50;
export const SALES_MAX = 1000;

export const useStoreView = (range: ViewRange) =>
  usePolled(`store|${range}`, () => call<StoreView>('viewer_store', { p_range: range }), {
    every: TWO_MINUTES,
  });

export const useStaffView = (range: ViewRange) =>
  usePolled(`staff|${range}`, () => call<StaffView>('viewer_staff', { p_range: range }), {
    every: TWO_MINUTES,
  });

export const usePersonView = (id: string, range: ViewRange) =>
  usePolled(
    `${id}|${range}`,
    () => call<PersonView>('viewer_person', { p_user: id, p_range: range }),
    { every: TWO_MINUTES },
  );

export const useStockView = () => usePolled('stock', () => call<StockView>('viewer_stock'));

export const useSalesView = (limit: number) =>
  usePolled<SalesView>(
    'sales',
    async (last) => {
      const answer = await call<Partial<SalesView> & { stamp: string }>('viewer_sales', {
        p_limit: limit,
        p_stamp: last?.stamp ?? null,
      });
      // Nothing new: the answer is the stamp alone.
      return last && !answer.lines ? last : (answer as SalesView);
    },
    { every: TEN_SECONDS, version: limit },
  );

// ---- Words ---------------------------------------------------------------------------------------------

const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
    ...options,
    timeZone: 'Asia/Manila',
  });
export const weekdayText = (day: string) => part(day, { weekday: 'short' });
/** "Wed, Dec 30" */
export const dayText = (day: string) =>
  part(day, { weekday: 'short', month: 'short', day: 'numeric' });

/** "Wed, Dec 30", "Dec 28 – 30", "Dec 28 – Jan 1". */
export function datesText({ from, to }: Pick<Dates, 'from' | 'to'>): string {
  if (from === to) return dayText(to);
  const start = part(from, { month: 'short', day: 'numeric' });
  const end = part(
    to,
    from.slice(0, 7) === to.slice(0, 7) ? { day: 'numeric' } : { month: 'short', day: 'numeric' },
  );
  return `${start} – ${end}`;
}

/** "₱120.00", "−₱120.00": a day can go below zero after a return. */
export const pesoText = (amount: number) =>
  `${amount < 0 ? '−' : ''}${formatPeso(Math.abs(amount))}`;

export const countText = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString('en-PH')} ${count === 1 ? one : many}`;

/** "₱1,250.00 more than last Wed"; null when there is nothing to compare with. */
export function compareText(
  view: Pick<StoreView, 'sales' | 'before' | 'today'>,
  range: ViewRange,
): { text: string; more: boolean } | null {
  if (view.before === null) return null;
  const than = range === 'today' ? `last ${weekdayText(view.today)}` : `last ${range}`;
  const cents = Math.round(view.sales * 100) - Math.round(view.before * 100);
  if (cents === 0) return { text: `Same as ${than}`, more: false };
  return {
    text: `${formatPeso(Math.abs(cents) / 100)} ${cents > 0 ? 'more' : 'less'} than ${than}`,
    more: cents > 0,
  };
}

const PLAIN = { none: '', not_in: 'Not in yet', rest: 'Rest day', absent: 'Absent' } as const;
const clock = (time: string | null) => (time ? timeText(new Date(time)) : '');

/** On the Staff list: "In 7:52 AM", "7:52 AM – 6:02 PM", "Rest day", "Not in yet". */
export function nowText({ state, in: from, out }: DayTimes): string {
  if (state === 'in' || state === 'no_out') return `In ${clock(from)}`;
  if (state === 'done') return `${clock(from)} – ${clock(out)}`;
  return PLAIN[state];
}

/** On a person's days: "7:52 AM, still in", "7:47 AM, no time out". */
export function dayTimesText(day: DayTimes): string {
  if (day.state === 'in') return `${clock(day.in)}, still in`;
  if (day.state === 'no_out') return `${clock(day.in)}, no time out`;
  return nowText(day);
}
