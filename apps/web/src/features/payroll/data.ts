import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';

/** ATT-10: one daily rate per staff member. Read by the Owner only (Row Level Security). */
export interface PayRate {
  userId: string;
  dailyRate: number;
  updatedAt: Date | null;
}

/** PAY-04: a cash advance (vale), deducted in the next pay run, all at once or per run. */
export interface CashAdvance {
  id: string;
  userId: string;
  amount: number;
  /** null: all of it comes off the next pay run. */
  perRun: number | null;
  /** "YYYY-MM-DD", the Manila day it was given. */
  givenOn: string;
  note: string;
  createdAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

type Row = Record<string, unknown>;

const toDate = (value: unknown): Date | null => {
  if (typeof value !== 'string') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const toRate = (row: Row): PayRate => ({
  userId: String(row.user_id ?? ''),
  dailyRate: Number(row.daily_rate ?? 0),
  updatedAt: toDate(row.updated_at),
});

const toAdvance = (row: Row): CashAdvance => ({
  id: String(row.id ?? ''),
  userId: String(row.user_id ?? ''),
  amount: Number(row.amount ?? 0),
  perRun: row.per_run === null || row.per_run === undefined ? null : Number(row.per_run),
  givenOn: String(row.given_on ?? ''),
  note: String(row.note ?? ''),
  createdAt: toDate(row.created_at),
  cancelledAt: toDate(row.cancelled_at),
  cancelReason: typeof row.cancel_reason === 'string' ? row.cancel_reason : null,
});

// Loaded when the page opens and again after each change made here (`version`); no Realtime
// subscription, as only the Owner changes these, from this page.

export function usePayRates(branchId: string, version: number) {
  return useLiveRows({
    table: 'pay_rates',
    queryKey: `${branchId}:${version}`,
    live: false,
    load: () =>
      supabase
        .from('pay_rates')
        .select('user_id, daily_rate, updated_at')
        .eq('branch_id', branchId)
        .limit(200),
    map: toRate,
  });
}

export function useCashAdvances(branchId: string, version: number) {
  return useLiveRows({
    table: 'cash_advances',
    queryKey: `${branchId}:${version}`,
    live: false,
    load: () =>
      supabase
        .from('cash_advances')
        .select(
          'id, user_id, amount, per_run, given_on, note, created_at, cancelled_at, cancel_reason',
        )
        .eq('branch_id', branchId)
        .order('given_on', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(200),
    map: toAdvance,
  });
}

async function call(fn: string, args: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.rpc(fn, { ...args, p_device_tag: getDeviceTag() });
  if (error) throw error;
}

export const setDailyRate = (userId: string, rate: number) =>
  call('set_daily_rate', { p_user: userId, p_rate: rate });

export const addCashAdvance = (advance: {
  userId: string;
  amount: number;
  givenOn: string;
  note: string;
  perRun: number | null;
}) =>
  call('add_cash_advance', {
    p_user: advance.userId,
    p_amount: advance.amount,
    p_given_on: advance.givenOn,
    p_note: advance.note,
    p_per_run: advance.perRun,
  });

export const cancelCashAdvance = (id: string, reason: string) =>
  call('cancel_cash_advance', { p_id: id, p_reason: reason });

export function describePayrollError(error: unknown): string {
  const { message } = (error ?? {}) as { message?: unknown };
  switch (message) {
    case 'feature_off':
      return 'Payroll is off. Turn it on in Settings > Features.';
    case 'not_found':
      return 'That person or advance is no longer here. Reload the page.';
    case 'already_cancelled':
      return 'This advance was already cancelled.';
    case 'invalid_input':
      return 'Check the amounts, the date and the note.';
    default:
      return 'Could not save. Check the connection and try again.';
  }
}

/** "Dec 3, 2026" from "2026-12-03" (a Manila day). */
export const dayText = (day: string) =>
  new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'Asia/Manila',
  });
