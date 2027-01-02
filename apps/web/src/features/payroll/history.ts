import { BOM, csvCell, skuCell } from '@/features/catalog/export';
import { useLiveRows } from '@/hooks/useLiveRows';
import { supabase } from '@/lib/supabase';
import { SLIP_COLUMNS, toPayslip, type Payslip } from './data';

/** One finalized run with its payslips (PAY-09). */
export interface HistoryRun {
  id: string;
  periodStart: string;
  periodEnd: string;
  /** PAY-10: the second store it paid; empty is the main store. */
  placeId?: string | null;
  slips: Payslip[];
}

type Row = Record<string, unknown>;

const toHistoryRun = (row: Row): HistoryRun => ({
  id: String(row.id ?? ''),
  periodStart: String(row.period_start ?? ''),
  periodEnd: String(row.period_end ?? ''),
  placeId: typeof row.place_id === 'string' ? row.place_id : null,
  slips: (Array.isArray(row.payslips) ? (row.payslips as Row[]).map(toPayslip) : []).sort((a, b) =>
    a.userName.localeCompare(b.userName),
  ),
});

/**
 * PAY-09: the finalized runs whose last day falls in a year, newest first. One request, loaded
 * once: a year of weekly runs is about 52 rows with their payslips.
 */
export function usePayHistory(branchId: string, year: number) {
  return useLiveRows({
    table: 'payroll_runs',
    queryKey: `history:${branchId}:${year}`,
    live: false,
    load: () =>
      supabase
        .from('payroll_runs')
        .select(`id, place_id, period_start, period_end, payslips (${SLIP_COLUMNS})`)
        .eq('branch_id', branchId)
        .eq('status', 'finalized')
        .gte('period_end', `${year}-01-01`)
        .lte('period_end', `${year}-12-31`)
        .order('period_end', { ascending: false })
        .limit(300),
    map: toHistoryRun,
  });
}

export interface PayTotals {
  payslips: number;
  days: number;
  gross: number;
  late: number;
  additions: number;
  deductions: number;
  net: number;
  /** Net pay already marked paid, and net pay above zero that is not. */
  paid: number;
  toPay: number;
}

/** Adds payslips up in centavos, so many of them never drift. */
export function payTotals(slips: readonly Payslip[]): PayTotals {
  const sum = (pick: (slip: Payslip) => number) =>
    slips.reduce((total, slip) => total + Math.round(pick(slip) * 100), 0) / 100;
  return {
    payslips: slips.length,
    days: sum((s) => s.dayCredit),
    gross: sum((s) => s.gross),
    late: sum((s) => s.lateDeduction),
    additions: sum((s) => s.additions),
    deductions: sum((s) => s.deductions),
    net: sum((s) => s.net),
    paid: sum((s) => (s.paidOn === null ? 0 : s.net)),
    toPay: sum((s) => (s.paidOn === null && s.net > 0 ? s.net : 0)),
  };
}

export interface PersonHistory {
  userId: string;
  /** The name on their newest payslip. */
  name: string;
  slips: { run: HistoryRun; slip: Payslip }[];
}

/** The same payslips per person, by name; each person's newest first. */
export function byPerson(runs: readonly HistoryRun[]): PersonHistory[] {
  const people = new Map<string, PersonHistory>();
  for (const run of runs) {
    for (const slip of run.slips) {
      const person = people.get(slip.userId);
      if (person) person.slips.push({ run, slip });
      else
        people.set(slip.userId, {
          userId: slip.userId,
          name: slip.userName,
          slips: [{ run, slip }],
        });
    }
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The CSV column of the payment reference, the last one. */
const REFERENCE = 12;

/** PAY-09: one row per payslip and a total row, for Excel (UTF-8 with a BOM, CRLF, safe cells). */
export function historyCsv(rows: readonly { run: HistoryRun; slip: Payslip }[]): string {
  const totals = payTotals(rows.map((row) => row.slip));
  const lines: (string | number | null)[][] = [
    [
      'First day',
      'Last day',
      'Name',
      'Daily rate',
      'Days',
      'Gross',
      'Late',
      'Additions',
      'Deductions',
      'Net',
      'Paid on',
      'Method',
      'Reference',
    ],
    ...rows.map(({ run, slip }) => [
      run.periodStart,
      run.periodEnd,
      slip.userName,
      slip.dailyRate,
      slip.dayCredit,
      slip.gross,
      slip.lateDeduction,
      slip.additions,
      slip.deductions,
      slip.net,
      slip.paidOn,
      slip.paidMethod === null ? null : slip.paidMethod === 'gcash' ? 'GCash' : 'Cash',
      slip.paidReference,
    ]),
    [
      'Total',
      null,
      null,
      null,
      totals.days,
      totals.gross,
      totals.late,
      totals.additions,
      totals.deductions,
      totals.net,
      null,
      null,
      null,
    ],
  ];
  // A GCash reference is digits: written like a SKU, so Excel keeps it as typed.
  const cell = (value: string | number | null, column: number) =>
    column === REFERENCE && typeof value === 'string' ? skuCell(value) : csvCell(value);
  return `${BOM}${lines.map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`;
}
