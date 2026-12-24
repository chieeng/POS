import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { formatPeso } from '@/lib/money';
import { shortDate } from '@/lib/short-date';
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
  /** What finalized payslips took off it (PAY-06); a draft's vale lines don't count yet. */
  taken: number;
  /** amount − taken, never below zero. 0: paid back. */
  left: number;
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

/** The sum of an advance's vale lines on finalized payslips, from the embedded lines. */
const takenOff = (lines: unknown): number => {
  if (!Array.isArray(lines)) return 0;
  const cents = lines.reduce((sum: number, line: Row) => {
    const slip = line.payslips as Row | null | undefined;
    const run = slip?.payroll_runs as Row | null | undefined;
    return run?.status === 'finalized' ? sum + Math.round(Number(line.amount ?? 0) * 100) : sum;
  }, 0);
  return cents / 100;
};

const toAdvance = (row: Row): CashAdvance => {
  const amount = Number(row.amount ?? 0);
  const taken = takenOff(row.payslip_lines);
  return {
    id: String(row.id ?? ''),
    userId: String(row.user_id ?? ''),
    amount,
    perRun: row.per_run === null || row.per_run === undefined ? null : Number(row.per_run),
    givenOn: String(row.given_on ?? ''),
    note: String(row.note ?? ''),
    createdAt: toDate(row.created_at),
    cancelledAt: toDate(row.cancelled_at),
    cancelReason: typeof row.cancel_reason === 'string' ? row.cancel_reason : null,
    taken,
    left: Math.max(0, Math.round((amount - taken) * 100) / 100),
  };
};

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
          'id, user_id, amount, per_run, given_on, note, created_at, cancelled_at, cancel_reason, payslip_lines (amount, payslips (payroll_runs (status)))',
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
      return 'Check the amounts, the dates and the note.';
    case 'draft_exists':
      return 'There is already a draft pay run. Finish or delete it first.';
    case 'overlaps_finalized':
      return 'These days are already in a finalized pay run. Start after its last day.';
    case 'run_finalized':
      return 'This pay run is finalized and can’t be changed here.';
    case 'already_deducted':
      return 'Part of this advance was already taken off a finalized payslip, so it can’t be cancelled.';
    case 'advance_line':
      return 'A vale line comes from the cash advance. Cancel the advance on the Payroll page instead.';
    case 'period_not_over':
      return 'The last day of this pay run is today or later. Finalize it from tomorrow.';
    case 'open_days':
      return 'Someone has a day with no time out in this pay run. Fix the day in Attendance, then finalize.';
    case 'pending_fixes':
      return 'An attendance fix is still waiting in Approvals for a day in this pay run. Decide it first.';
    case 'missing_rate':
      return 'Someone who worked has no daily rate. Set it on the Payroll page, then recalculate.';
    case 'not_finalized':
      return 'This pay run is not finalized.';
    case 'already_paid':
      return 'This payslip is already marked paid.';
    case 'nothing_to_pay':
      return 'This payslip pays nothing (₱0.00 or less), so there is nothing to mark paid.';
    case 'not_paid':
      return 'This payslip is not marked paid.';
    case 'has_paid':
      return 'A payslip of this run is marked paid. Undo that mark first, then reopen.';
    default:
      return 'Could not save. Check the connection and try again.';
  }
}

/** A yyyy-mm-dd day as "Dec 3", with the year only when it isn't this year. */
export const dayText = (day: string, today = new Date()) => shortDate(day, today);

/**
 * A "today" in another year, so dates always carry their year: for the payslip page, image and
 * PDF, which are kept and shared outside the app.
 */
export const WITH_YEAR = new Date('1970-01-01T12:00:00+08:00');

// ---- Pay runs (part 2: PAY-01, PAY-02) ------------------------------------------------------------

export interface PayRun {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: 'draft' | 'finalized';
  calculatedAt: Date | null;
  finalizedAt: Date | null;
  /** PAY-06: finalized once and opened again; it keeps the daily rates it was finished with. */
  reopenedAt: Date | null;
}

export interface PayslipLine {
  id: string;
  kind: 'addition' | 'deduction';
  category: 'bonus' | 'allowance' | 'holiday' | 'advance' | 'shortage' | 'other';
  amount: number;
  note: string | null;
  advanceId: string | null;
}

export interface Payslip {
  id: string;
  userId: string;
  userName: string;
  role: 'sales' | 'special_sales';
  dailyRate: number | null;
  wholeDays: number;
  halfDays: number;
  dayCredit: number;
  openDays: number;
  lateDays: number;
  lateMinutes: number;
  overtimeMinutes: number;
  gross: number;
  lateDeduction: number;
  additions: number;
  deductions: number;
  net: number;
  lines: PayslipLine[];
  /** PAY-07: set once the Owner marks it paid. */
  paidOn: string | null;
  paidMethod: 'cash' | 'gcash' | null;
  paidReference: string | null;
}

const toRun = (row: Row): PayRun => ({
  id: String(row.id ?? ''),
  periodStart: String(row.period_start ?? ''),
  periodEnd: String(row.period_end ?? ''),
  status: row.status === 'finalized' ? 'finalized' : 'draft',
  calculatedAt: toDate(row.calculated_at),
  finalizedAt: toDate(row.finalized_at),
  reopenedAt: toDate(row.reopened_at),
});

const toLine = (row: Row): PayslipLine => ({
  id: String(row.id ?? ''),
  kind: row.kind === 'addition' ? 'addition' : 'deduction',
  category: String(row.category ?? 'other') as PayslipLine['category'],
  amount: Number(row.amount ?? 0),
  note: typeof row.note === 'string' ? row.note : null,
  advanceId: typeof row.advance_id === 'string' ? row.advance_id : null,
});

export const toPayslip = (row: Row): Payslip => ({
  id: String(row.id ?? ''),
  userId: String(row.user_id ?? ''),
  userName: String(row.user_name ?? ''),
  role: row.role === 'special_sales' ? 'special_sales' : 'sales',
  dailyRate:
    row.daily_rate === null || row.daily_rate === undefined ? null : Number(row.daily_rate),
  wholeDays: Number(row.whole_days ?? 0),
  halfDays: Number(row.half_days ?? 0),
  dayCredit: Number(row.day_credit ?? 0),
  openDays: Number(row.open_days ?? 0),
  lateDays: Number(row.late_days ?? 0),
  lateMinutes: Number(row.late_minutes ?? 0),
  overtimeMinutes: Number(row.overtime_minutes ?? 0),
  gross: Number(row.gross ?? 0),
  lateDeduction: Number(row.late_deduction ?? 0),
  additions: Number(row.additions ?? 0),
  deductions: Number(row.deductions ?? 0),
  net: Number(row.net ?? 0),
  lines: Array.isArray(row.payslip_lines) ? (row.payslip_lines as Row[]).map(toLine) : [],
  paidOn: typeof row.paid_on === 'string' ? row.paid_on : null,
  paidMethod: row.paid_method === 'cash' || row.paid_method === 'gcash' ? row.paid_method : null,
  paidReference: typeof row.paid_reference === 'string' ? row.paid_reference : null,
});

export const SLIP_COLUMNS =
  'id, run_id, user_id, user_name, role, daily_rate, whole_days, half_days, day_credit, open_days, late_days, late_minutes, overtime_minutes, gross, late_deduction, additions, deductions, net, paid_on, paid_method, paid_reference, payslip_lines (id, kind, category, amount, note, advance_id)';

export function usePayRuns(branchId: string, version: number) {
  return useLiveRows({
    table: 'payroll_runs',
    queryKey: `${branchId}:${version}`,
    live: false,
    load: () =>
      supabase
        .from('payroll_runs')
        .select('id, period_start, period_end, status, calculated_at, finalized_at, reopened_at')
        .eq('branch_id', branchId)
        .order('period_end', { ascending: false })
        .limit(60),
    map: toRun,
  });
}

/** One run by its id, however old (the list above holds only the newest 60). */
export function usePayRun(runId: string, version: number) {
  return useLiveRows({
    table: 'payroll_runs',
    queryKey: `run:${runId}:${version}`,
    live: false,
    load: () =>
      supabase
        .from('payroll_runs')
        .select('id, period_start, period_end, status, calculated_at, finalized_at, reopened_at')
        .eq('id', runId)
        .limit(1),
    map: toRun,
  });
}

export function usePayslips(runId: string, version: number) {
  return useLiveRows({
    table: 'payslips',
    queryKey: `${runId}:${version}`,
    live: false,
    load: () =>
      supabase
        .from('payslips')
        .select(SLIP_COLUMNS)
        .eq('run_id', runId)
        .order('user_name')
        .limit(200),
    map: toPayslip,
  });
}

/** PAY-01: the first day of the next run, the day after the last run's end. */
export function nextRunStart(runs: readonly PayRun[]): string | null {
  const last = runs.reduce<string | null>(
    (latest, run) => (latest === null || run.periodEnd > latest ? run.periodEnd : latest),
    null,
  );
  if (!last) return null;
  const next = new Date(`${last}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

export async function createPayRun(start: string, end: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_payroll_run', {
    p_start: start,
    p_end: end,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
  return String(data);
}

export async function recalculatePayRun(runId: string): Promise<void> {
  const { error } = await supabase.rpc('recalculate_payroll_run', { p_run: runId });
  if (error) throw error;
}

export const deletePayRunDraft = (runId: string) => call('delete_payroll_draft', { p_run: runId });

/**
 * "Dec 1 – 15", "Nov 16 – Dec 15", "Dec 16 – Jan 15, 2027": the year shows only when it
 * isn't this year, like every other date in the app.
 */
export function periodText(start: string, end: string, today = new Date()): string {
  if (start === end) return shortDate(start, today);
  const [sy, sm] = start.split('-');
  const [ey, em] = end.split('-');
  if (sy !== ey) return `${shortDate(start, today)} – ${shortDate(end, today)}`;
  const md = (day: string) =>
    new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
      month: 'short',
      day: 'numeric',
      timeZone: 'Asia/Manila',
    });
  const thisYear = today.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
  const year = ey === thisYear ? '' : `, ${ey}`;
  if (sm === em) return `${md(start)} – ${Number(end.slice(8))}${year}`;
  return `${md(start)} – ${md(end)}${year}`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 whole + 1 half day", "3 whole days", "1 half day", "No days". */
export function daysText(slip: Pick<Payslip, 'wholeDays' | 'halfDays'>): string {
  const { wholeDays: whole, halfDays: half } = slip;
  if (whole && half) return `${whole} whole + ${plural(half, 'half day')}`;
  if (whole) return plural(whole, 'whole day');
  if (half) return plural(half, 'half day');
  return 'No days';
}

/** A net that may be below zero: "−₱500.00" (PAY-05 warns about it). */
export const netText = (amount: number) =>
  amount < 0 ? `−${formatPeso(-amount)}` : formatPeso(amount);

// ---- The Owner's lines, warnings, finalize and reopen (part 3: PAY-03, PAY-05, PAY-06) ---------------

/** What the Owner may type: additions and deductions other than vale (it comes from the advances). */
export const LINE_CATEGORIES = {
  addition: [
    { value: 'bonus', label: 'Bonus' },
    { value: 'allowance', label: 'Allowance' },
    { value: 'holiday', label: 'Holiday pay' },
    { value: 'other', label: 'Other' },
  ],
  deduction: [
    { value: 'shortage', label: 'Shortage' },
    { value: 'other', label: 'Other' },
  ],
} as const;

const CATEGORY_LABELS: Record<PayslipLine['category'], string> = {
  bonus: 'Bonus',
  allowance: 'Allowance',
  holiday: 'Holiday pay',
  advance: 'Vale',
  shortage: 'Shortage',
  other: 'Other',
};

export const lineLabel = (line: Pick<PayslipLine, 'category' | 'note'>) =>
  `${CATEGORY_LABELS[line.category]}${line.note ? ` · ${line.note}` : ''}`;

export const addPayslipLine = (line: {
  payslipId: string;
  kind: PayslipLine['kind'];
  category: PayslipLine['category'];
  amount: number;
  note: string;
}) =>
  call('add_payslip_line', {
    p_payslip: line.payslipId,
    p_kind: line.kind,
    p_category: line.category,
    p_amount: line.amount,
    p_note: line.note,
  });

export const removePayslipLine = (lineId: string) =>
  call('remove_payslip_line', { p_line: lineId });

/** PAY-05: attendance fix requests still waiting for a day in the run. */
export async function payRunPendingFixes(runId: string): Promise<number> {
  const { data, error } = await supabase.rpc('payroll_pending_fixes', { p_run: runId });
  if (error) throw error;
  return Number(data ?? 0);
}

/**
 * PAY-06: finalize with the total the Owner was shown. 'changed': the server's numbers moved
 * (a fixed day, a new rate or advance); nothing was finalized and the page shows the new ones.
 */
export async function finalizePayRun(
  runId: string,
  seenNet: number,
): Promise<'finalized' | 'changed'> {
  const { data, error } = await supabase.rpc('finalize_payroll_run', {
    p_run: runId,
    p_seen_net: Math.round(seenNet * 100) / 100,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
  return data === 'finalized' ? 'finalized' : 'changed';
}

export const reopenPayRun = (runId: string, reason: string) =>
  call('reopen_payroll_run', { p_run: runId, p_reason: reason });

/** The sum of the nets, to the centavo (no floating-point drift across many payslips). */
export const runTotal = (slips: readonly Pick<Payslip, 'net'>[]) =>
  slips.reduce((sum, slip) => sum + Math.round(slip.net * 100), 0) / 100;

// ---- Paid, the payslip itself, staff's own (part 4: PAY-07, PAY-08) ------------------------------------

/** One payslip with its run's dates: the Owner's or the signed-in person's own, finalized. */
export interface PayslipDoc extends Payslip {
  runId: string;
  periodStart: string;
  periodEnd: string;
  finalized: boolean;
}

const toDoc = (row: Row): PayslipDoc => {
  const run = (row.payroll_runs ?? {}) as Row;
  return {
    ...toPayslip(row),
    runId: String(row.run_id ?? ''),
    periodStart: String(run.period_start ?? ''),
    periodEnd: String(run.period_end ?? ''),
    finalized: run.status === 'finalized',
  };
};

const DOC_COLUMNS = `${SLIP_COLUMNS}, payroll_runs (period_start, period_end, status)`;

export function usePayslipDoc(payslipId: string, version = 0) {
  return useLiveRows({
    table: 'payslips',
    queryKey: `doc:${payslipId}:${version}`,
    live: false,
    load: () => supabase.from('payslips').select(DOC_COLUMNS).eq('id', payslipId).limit(1),
    map: toDoc,
  });
}

/** PAY-08: the signed-in person's finalized payslips (Row Level Security hides the rest). */
export function useMyPayslips(userId: string) {
  return useLiveRows({
    table: 'payslips',
    queryKey: `mine:${userId}`,
    live: false,
    load: () => supabase.from('payslips').select(DOC_COLUMNS).eq('user_id', userId).limit(100),
    map: toDoc,
  });
}

export const markPayslipPaid = (paid: {
  payslipId: string;
  paidOn: string;
  method: 'cash' | 'gcash';
  reference: string;
}) =>
  call('mark_payslip_paid', {
    p_payslip: paid.payslipId,
    p_paid_on: paid.paidOn,
    p_method: paid.method,
    p_reference: paid.reference.trim() || null,
  });

export const undoPayslipPaid = (payslipId: string, reason: string) =>
  call('undo_payslip_paid', { p_payslip: payslipId, p_reason: reason });

/** "Paid Dec 16, 2026 · GCash · GC-123", "Not paid yet". */
export function paidText(
  slip: Pick<Payslip, 'paidOn' | 'paidMethod' | 'paidReference'>,
  today = new Date(),
): string {
  if (!slip.paidOn || !slip.paidMethod) return 'Not paid yet';
  return [
    `Paid ${dayText(slip.paidOn, today)}`,
    slip.paidMethod === 'gcash' ? 'GCash' : 'Cash',
    slip.paidReference,
  ]
    .filter(Boolean)
    .join(' · ');
}

export interface PayslipRow {
  label: string;
  /** Signed text, for example "₱1,500.00", "+₱100.00", "−₱50.00". */
  amount: string;
}

/**
 * PAY-08: the payslip's lines in order, the same on the screen, the image and the print: the
 * days and the gross, each addition, the late deduction, each vale and other deduction.
 */
export function payslipRows(slip: Payslip): PayslipRow[] {
  const rows: PayslipRow[] = [
    {
      label:
        slip.dailyRate === null
          ? `${daysText(slip)} (no daily rate)`
          : `${daysText(slip)} × ${formatPeso(slip.dailyRate)}`,
      amount: formatPeso(slip.gross),
    },
  ];
  const own = slip.lines.filter((line) => line.category !== 'advance');
  for (const line of own.filter((l) => l.kind === 'addition')) {
    rows.push({ label: lineLabel(line), amount: `+${formatPeso(line.amount)}` });
  }
  if (slip.lateDeduction > 0) {
    rows.push({
      label: `Late (${plural(slip.lateDays, 'day')})`,
      amount: `−${formatPeso(slip.lateDeduction)}`,
    });
  }
  for (const line of slip.lines.filter((l) => l.category === 'advance')) {
    rows.push({ label: lineLabel(line), amount: `−${formatPeso(line.amount)}` });
  }
  for (const line of own.filter((l) => l.kind === 'deduction')) {
    rows.push({ label: lineLabel(line), amount: `−${formatPeso(line.amount)}` });
  }
  return rows;
}
