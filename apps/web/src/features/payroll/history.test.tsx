import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { useSession } from '@/stores/session';
import { byPerson, historyCsv, payTotals, type HistoryRun } from './history';
import { PayHistoryPage } from './PayHistoryPage';

const thisYear = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
const in26 = (text: string) => (thisYear === '2026' ? text : `${text}, 2026`);

const db = vi.hoisted(() => ({
  filters: [] as unknown[][],
  runs: [] as Record<string, unknown>[],
  download: vi.fn(),
}));

vi.mock('@/lib/supabase', () => {
  const from = () => {
    const query = {
      select: () => query,
      eq: (...args: unknown[]) => (db.filters.push(['eq', ...args]), query),
      gte: (...args: unknown[]) => (db.filters.push(['gte', ...args]), query),
      lte: (...args: unknown[]) => (db.filters.push(['lte', ...args]), query),
      order: () => query,
      limit: () => Promise.resolve({ data: db.runs, error: null }),
    };
    return query;
  };
  return { env: {}, supabase: { rpc: vi.fn(), from } };
});

vi.mock('@/features/catalog/export', async (original) => ({
  ...(await original<typeof import('@/features/catalog/export')>()),
  download: db.download,
}));

const slip = (id: string, user: string, name: string, over: Record<string, unknown>) => ({
  id,
  run_id: 'r',
  user_id: user,
  user_name: name,
  role: 'sales',
  daily_rate: '500.00',
  whole_days: 2,
  half_days: 1,
  day_credit: '2.5',
  gross: '1250.00',
  late_deduction: '50.00',
  additions: '100.10',
  deductions: '500.00',
  net: '800.10',
  paid_on: null,
  paid_method: null,
  paid_reference: null,
  payslip_lines: [],
  ...over,
});

const RUNS = [
  {
    id: 'r2',
    period_start: '2026-11-16',
    period_end: '2026-11-30',
    payslips: [
      slip('s3', 'two', 'Test Two', {}),
      // A vale bigger than the pay: nothing to pay out.
      slip('s4', 'five', 'Special Five', {
        day_credit: '0',
        gross: '0.00',
        late_deduction: '0.00',
        additions: '0.00',
        deductions: '200.20',
        net: '-200.20',
      }),
    ],
  },
  {
    id: 'r1',
    period_start: '2026-11-01',
    period_end: '2026-11-15',
    payslips: [
      slip('s1', 'two', 'Test Two', {
        paid_on: '2026-11-16',
        paid_method: 'gcash',
        paid_reference: 'GC-1',
      }),
    ],
  },
];

const show = (path = '/payroll/history?year=2026', on = true) =>
  render(
    <BranchContext.Provider
      value={{
        data: [{ id: 'main', features: { payroll: on } } as BranchSettings],
        loading: false,
        error: false,
      }}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/payroll/history" element={<PayHistoryPage />} />
        </Routes>
      </MemoryRouter>
    </BranchContext.Provider>,
  );

beforeEach(() => {
  db.filters = [];
  db.runs = RUNS;
  db.download.mockReset();
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'owner',
      email: 'owner@example.com',
      displayName: 'Rosario',
      role: 'owner',
      branchId: 'main',
      secondFactor: true,
    },
  });
});

describe('pay history (PAY-09)', () => {
  it('loads only the finalized runs of the year', async () => {
    show();
    await screen.findByRole('list', { name: 'Pay runs' });
    expect(db.filters).toEqual([
      ['eq', 'branch_id', 'main'],
      ['eq', 'status', 'finalized'],
      ['gte', 'period_end', '2026-01-01'],
      ['lte', 'period_end', '2026-12-31'],
    ]);
  });

  it('shows each period with the year’s totals', async () => {
    show();
    // 800.10 + 800.10 - 200.20 = 1,400.00; paid 800.10; still to pay 800.10 (never the minus).
    const totals = await screen.findByRole('region', { name: 'Net pay 2026' });
    expect(within(totals).getByText('₱1,400.00')).toBeInTheDocument();
    expect(within(totals).getByText('₱2,500.00')).toBeInTheDocument();
    expect(within(totals).getByText('−₱100.00')).toBeInTheDocument();
    expect(within(totals).getByText('+₱200.20')).toBeInTheDocument();
    expect(within(totals).getByText('−₱1,200.20')).toBeInTheDocument();
    expect(within(totals).getAllByText('₱800.10')).toHaveLength(2);

    const links = within(screen.getByRole('list', { name: 'Pay runs' })).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/payroll/runs/r2',
      '/payroll/runs/r1',
    ]);
    expect(within(links[0]!).getByText('₱599.90')).toBeInTheDocument(); // 800.10 - 200.20
    expect(within(links[0]!).getByText('2 people · ₱800.10 still to pay')).toBeInTheDocument();
    expect(within(links[1]!).getByText('1 person · all paid')).toBeInTheDocument();
  });

  it('shows a person’s payslips and totals, and goes back to everyone', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('radio', { name: 'By person' }));
    const people = await screen.findByRole('list', { name: 'People' });
    const two = within(people).getByRole('link', { name: /Test Two/ });
    expect(within(two).getByText('2 payslips')).toBeInTheDocument();
    expect(within(two).getByText('₱1,600.20')).toBeInTheDocument();
    await user.click(two);

    const slips = await screen.findByRole('list', { name: 'Payslips of Test Two' });
    expect(
      within(slips)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/payslips/s3', '/payslips/s1']);
    expect(slips).toHaveTextContent(`Paid ${in26('Nov 16')} · GCash · GC-1`);
    expect(within(slips).getByText('GC-1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    const [name, text] = db.download.mock.calls[0] as [string, string];
    expect(name).toBe('payroll-2026-Test-Two.csv');
    expect(text).not.toContain('Special Five');

    await user.click(screen.getByRole('link', { name: 'Back to everyone' }));
    expect(await screen.findByRole('list', { name: 'People' })).toBeInTheDocument();
  });

  it('says when a year has no runs, and shows nothing while Payroll is off', async () => {
    db.runs = [];
    const { unmount } = show();
    expect(await screen.findByText('No finalized pay runs in 2026.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download CSV' })).not.toBeInTheDocument();
    unmount();
    show('/payroll/history', false);
    expect(screen.getByText(/Payroll is off/)).toBeInTheDocument();
  });
});

describe('the CSV and the sums', () => {
  const part = (net: number, over = {}) =>
    ({
      userId: 'two',
      userName: '=Two, Test',
      dailyRate: 500,
      dayCredit: 0.5,
      gross: net,
      lateDeduction: 0,
      additions: 0,
      deductions: 0,
      net,
      paidOn: null,
      paidMethod: null,
      paidReference: null,
      ...over,
    }) as unknown as HistoryRun['slips'][number];

  it('writes one row per payslip and a total row, with safe cells', () => {
    const slips = [part(0.1), part(0.2, { paidOn: '2026-11-16', paidMethod: 'cash' })];
    const run: HistoryRun = {
      id: 'r',
      periodStart: '2026-11-01',
      periodEnd: '2026-11-15',
      slips,
    };
    const lines = historyCsv(slips.map((s) => ({ run, slip: s }))).split('\r\n');
    expect(lines[0]).toContain('First day,Last day,Name,Daily rate,Days,Gross');
    expect(lines[1]).toContain(`"'=Two, Test"`);
    expect(lines[2]).toContain('2026-11-16,Cash,');
    expect(lines[3]).toBe('Total,,,,1,0.3,0,0,0,0.3,,,');
  });

  it('keeps a GCash reference of only digits as typed in Excel', () => {
    const paid = part(1, {
      paidOn: '2026-11-16',
      paidMethod: 'gcash',
      paidReference: '0012345678901',
    });
    const run = { id: 'r', periodStart: '2026-11-01', periodEnd: '2026-11-15', slips: [paid] };
    const lines = historyCsv([{ run, slip: paid }]).split('\r\n');
    expect(lines[1]).toMatch(/,2026-11-16,GCash,"=""0012345678901"""$/);
  });

  it('adds centavos without drift and groups a renamed person under one name', () => {
    expect(payTotals(Array.from({ length: 10 }, () => part(0.1))).net).toBe(1);
    const runs: HistoryRun[] = [
      { id: 'b', periodStart: '', periodEnd: '', slips: [part(1, { userName: 'New Name' })] },
      { id: 'a', periodStart: '', periodEnd: '', slips: [part(2, { userName: 'Old Name' })] },
    ];
    expect(byPerson(runs)).toMatchObject([{ name: 'New Name', slips: [{}, {}] }]);
  });
});
