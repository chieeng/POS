import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { useSession } from '@/stores/session';
import { paidText, payslipRows, type Payslip } from './data';
import { PayRunPage } from './PayRuns';
import { MyPayslipsPage, PayslipPage } from './Payslips';

const thisYear = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
const in26 = (text: string) => (thisYear === '2026' ? text : `${text}, 2026`);

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  runs: [] as Record<string, unknown>[],
  slips: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase', () => {
  const rows = (table: string) => {
    const data = table === 'payroll_runs' ? db.runs : table === 'payslips' ? db.slips : [];
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => Promise.resolve({ data, error: null }),
    };
    return query;
  };
  return { env: {}, supabase: { rpc: db.rpc, from: rows } };
});

const RUN = {
  id: 'r1',
  period_start: '2026-10-01',
  period_end: '2026-10-15',
  status: 'finalized',
  calculated_at: '2026-10-16T02:00:00Z',
  finalized_at: '2026-10-16T03:00:00Z',
};

/** The same payslip as supabase/tests/560_payroll_paid.sql: 3 days x ₱500.00 + ₱100.00 bonus. */
const SLIP = {
  id: 's1',
  run_id: 'r1',
  user_id: 'two',
  user_name: 'Test Two',
  role: 'sales',
  daily_rate: '500.00',
  whole_days: 3,
  half_days: 0,
  day_credit: '3.0',
  open_days: 0,
  late_days: 1,
  late_minutes: 10,
  overtime_minutes: 0,
  gross: '1500.00',
  late_deduction: '50.00',
  additions: '100.00',
  deductions: '200.00',
  net: '1350.00',
  paid_on: null,
  paid_method: null,
  paid_reference: null,
  payslip_lines: [
    {
      id: 'l1',
      kind: 'deduction',
      category: 'advance',
      amount: '200.00',
      note: 'Rent',
      advance_id: 'a1',
    },
    {
      id: 'l2',
      kind: 'addition',
      category: 'bonus',
      amount: '100.00',
      note: 'Christmas',
      advance_id: null,
    },
  ],
  payroll_runs: { period_start: '2026-10-01', period_end: '2026-10-15', status: 'finalized' },
};
const GONE = {
  ...SLIP,
  id: 's2',
  user_id: 'gone',
  user_name: 'Gone One',
  whole_days: 0,
  day_credit: '0',
  late_days: 0,
  gross: '0.00',
  late_deduction: '0.00',
  additions: '0.00',
  deductions: '0.00',
  net: '0.00',
  payslip_lines: [],
};

const shell = (path: string) => (
  <BranchContext.Provider
    value={{
      data: [{ id: 'main', name: 'Main store', features: { payroll: true } } as BranchSettings],
      loading: false,
      error: false,
    }}
  >
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/my-payslips" element={<MyPayslipsPage />} />
        <Route path="/payslips/:payslipId" element={<PayslipPage />} />
        <Route path="/payroll/runs/:runId" element={<PayRunPage />} />
      </Routes>
    </MemoryRouter>
  </BranchContext.Provider>
);

const signIn = (role: 'owner' | 'sales') =>
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: role === 'owner' ? 'owner' : 'two',
      email: `${role}@example.com`,
      displayName: role === 'owner' ? 'Rosario' : 'Test Two',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });

beforeEach(() => {
  db.rpc.mockReset();
  db.rpc.mockResolvedValue({ data: null, error: null });
  db.runs = [RUN];
  db.slips = [SLIP];
  signIn('owner');
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('helpers (PAY-07, PAY-08)', () => {
  it('lists the payslip in order: days, additions, late, vale, other deductions', () => {
    const slip = {
      dailyRate: 500,
      wholeDays: 3,
      halfDays: 0,
      gross: 1500,
      lateDays: 1,
      lateDeduction: 50,
      lines: [
        {
          id: 'a',
          kind: 'deduction',
          category: 'shortage',
          amount: 20,
          note: 'Short',
          advanceId: null,
        },
        {
          id: 'b',
          kind: 'deduction',
          category: 'advance',
          amount: 200,
          note: 'Rent',
          advanceId: 'x',
        },
        {
          id: 'c',
          kind: 'addition',
          category: 'holiday',
          amount: 100,
          note: 'Dec 8',
          advanceId: null,
        },
      ],
    } as unknown as Payslip;
    expect(payslipRows(slip)).toEqual([
      { label: '3 whole days × ₱500.00', amount: '₱1,500.00' },
      { label: 'Holiday pay · Dec 8', amount: '+₱100.00' },
      { label: 'Late (1 day)', amount: '−₱50.00' },
      { label: 'Vale · Rent', amount: '−₱200.00' },
      { label: 'Shortage · Short', amount: '−₱20.00' },
    ]);
  });

  it('says how it was paid', () => {
    expect(paidText({ paidOn: null, paidMethod: null, paidReference: null })).toBe('Not paid yet');
    expect(paidText({ paidOn: '2026-10-16', paidMethod: 'gcash', paidReference: 'GC-123' })).toBe(
      `Paid ${in26('Oct 16')} · GCash · GC-123`,
    );
    expect(paidText({ paidOn: '2026-10-16', paidMethod: 'cash', paidReference: null })).toBe(
      `Paid ${in26('Oct 16')} · Cash`,
    );
  });
});

describe('marking paid on a finalized run (PAY-07)', () => {
  it('marks a payslip paid by GCash only with a reference', async () => {
    db.slips = [GONE, SLIP];
    const user = userEvent.setup();
    render(shell('/payroll/runs/r1'));
    expect(await screen.findByText('Net pay, 2 people · 0 of 1 paid')).toBeInTheDocument();
    const gone = screen.getByRole('listitem', { name: 'Gone One, net ₱0.00' });
    expect(within(gone).queryByRole('button', { name: 'Mark paid' })).not.toBeInTheDocument();

    const slip = screen.getByRole('listitem', { name: 'Test Two, net ₱1,350.00' });
    expect(within(slip).getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(within(slip).getByRole('link', { name: 'Open payslip' })).toHaveAttribute(
      'href',
      '/payslips/s1',
    );
    await user.click(within(slip).getByRole('button', { name: 'Mark paid' }));
    const dialog = screen.getByRole('dialog');
    const buttons = within(dialog).getAllByRole('button', { name: /^(Mark paid|Cancel)$/ });
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Mark paid']);
    await user.click(within(dialog).getByRole('radio', { name: 'GCash' }));
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(within(dialog).getByText('Type the GCash reference.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('GCash reference'), 'GC-123');
    await user.click(within(dialog).getByRole('button', { name: 'Mark paid' }));
    expect(db.rpc).toHaveBeenCalledWith('mark_payslip_paid', {
      p_payslip: 's1',
      p_paid_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      p_method: 'gcash',
      p_reference: 'GC-123',
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByText('Marked paid: Test Two, ₱1,350.00.')).toBeInTheDocument();
  });

  it('undoes a paid mark only with a reason', async () => {
    db.slips = [{ ...SLIP, paid_on: '2026-10-16', paid_method: 'cash', paid_reference: null }];
    const user = userEvent.setup();
    render(shell('/payroll/runs/r1'));
    expect(await screen.findByText('Net pay, 1 person · 1 of 1 paid')).toBeInTheDocument();
    const slip = screen.getByRole('listitem', { name: 'Test Two, net ₱1,350.00' });
    expect(slip).toHaveTextContent(`Paid ${in26('Oct 16')} · Cash`);
    await user.click(within(slip).getByRole('button', { name: 'Undo paid' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Undo paid' }));
    expect(within(dialog).getByText('Give a reason.')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Reason'), 'Wrong person');
    await user.click(within(dialog).getByRole('button', { name: 'Undo paid' }));
    expect(db.rpc).toHaveBeenCalledWith('undo_payslip_paid', {
      p_payslip: 's1',
      p_reason: 'Wrong person',
      p_device_tag: expect.any(String),
    });
  });
});

describe('the payslip (PAY-08)', () => {
  it('shows every line, the net and whether it was paid', async () => {
    db.slips = [{ ...SLIP, paid_on: '2026-10-16', paid_method: 'gcash', paid_reference: 'GC-123' }];
    render(shell('/payslips/s1'));
    const doc = await screen.findByRole('region', { name: 'Payslip of Test Two' });
    expect(within(doc).getByText('Main store · Payslip')).toBeInTheDocument();
    // Kept and shared outside the app, so its dates always carry the year.
    expect(within(doc).getByText('Oct 1 – 15, 2026')).toBeInTheDocument();
    expect(within(doc).getByText('3 whole days × ₱500.00')).toBeInTheDocument();
    expect(within(doc).getByText('+₱100.00')).toBeInTheDocument();
    expect(within(doc).getByText('Vale · Rent')).toBeInTheDocument();
    expect(within(doc).getByText('₱1,350.00')).toBeInTheDocument();
    expect(doc).toHaveTextContent('Paid Oct 16, 2026 · GCash · GC-123');
    // The reference is one piece, so it never breaks at its hyphen.
    expect(within(doc).getByText('GC-123')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the pay run' })).toHaveAttribute(
      'href',
      '/payroll/runs/r1',
    );
  });

  it('prints for a PDF, and says so when the phone cannot make the image', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const user = userEvent.setup();
    render(shell('/payslips/s1'));
    await user.click(await screen.findByRole('button', { name: 'Print or PDF' }));
    expect(print).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Share image' }));
    expect(
      await screen.findByText('Couldn’t make the image. Print it instead.'),
    ).toBeInTheDocument();
  });

  it('lists staff their own finalized payslips, newest first', async () => {
    signIn('sales');
    db.slips = [
      SLIP,
      {
        ...SLIP,
        id: 's9',
        net: '980.00',
        paid_on: '2026-11-16',
        paid_method: 'cash',
        payroll_runs: { period_start: '2026-11-01', period_end: '2026-11-15', status: 'finalized' },
      },
    ];
    render(shell('/my-payslips'));
    const list = await screen.findByRole('list', { name: 'Payslips' });
    const links = within(list).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/payslips/s9',
      '/payslips/s1',
    ]);
    expect(within(links[0]!).getByText(in26('Nov 1 – 15'))).toBeInTheDocument();
    expect(links[0]).toHaveTextContent(`Paid ${in26('Nov 16')} · Cash`);
    expect(within(links[1]!).getByText('Not paid yet')).toBeInTheDocument();
  });

  it('takes staff back to My payslips', async () => {
    signIn('sales');
    render(shell('/payslips/s1'));
    expect(await screen.findByRole('link', { name: 'Back to My payslips' })).toHaveAttribute(
      'href',
      '/my-payslips',
    );
  });
});
