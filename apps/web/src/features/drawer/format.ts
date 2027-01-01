import { formatPeso } from '@/lib/money';
import type { EntryReason } from './data';

const MANILA = 'Asia/Manila';

/** "2026-11-01" as "Sunday, Nov 1, 2026". */
export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: MANILA,
  });

/** "2026-11-01" as "Nov 1". */
export const shortDay = (day: string) =>
  new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    timeZone: MANILA,
  });

/** "8:14 PM", in the store's time. */
export const timeLabel = (when: Date) =>
  when.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: MANILA });

/** The day before a "YYYY-MM-DD" day. */
export function dayBefore(day: string): string {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/** SHIFT-02: the reason chips' words (kept here so the audit log can use them too). */
export const REASON_LABELS: Record<EntryReason, string> = {
  supplier_payment: 'Supplier payment',
  expense: 'Expense',
  owner_withdrawal: 'Admin withdrawal',
  change_fund: 'Change fund',
  other: 'Other',
};

/** The store's day, "YYYY-MM-DD", of a moment. */
export const manilaDay = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: MANILA });

/** "Dec 30, 1:18 PM", in the store's time. */
export const momentLabel = (when: Date) =>
  when.toLocaleString('en-PH', {
    timeZone: MANILA,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** "1:18 PM" on the drawer's own day, "Dec 28, 1:18 PM" on any other (a late sale). */
export const timeOn = (when: Date, businessDate: string) =>
  manilaDay(when) === businessDate ? timeLabel(when) : momentLabel(when);

export const METHOD_LABELS = {
  cash: 'Cash',
  gcash: 'GCash',
  maya: 'Maya',
  credit: 'Utang',
} as const;

/** "+₱100.00", "−₱200.00", "₱0.00". */
export const signedPeso = (amount: number) =>
  `${amount < 0 ? '−' : amount > 0 ? '+' : ''}${formatPeso(Math.abs(amount))}`;
