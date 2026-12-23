import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { useSession } from '@/stores/session';
import { daysText, nextRunStart, periodText, type PayRun } from './data';
import { PayRunPage, PayRunsCard } from './PayRuns';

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

const run = (id: string, start: string, end: string, status: 'draft' | 'finalized') => ({
  id,
  period_start: start,
  period_end: end,
  status,
  calculated_at: '2026-12-16T02:00:00Z',
  finalized_at: status === 'finalized' ? '2026-12-16T03:00:00Z' : null,
});

/** The same payslips as supabase/tests/540_payroll_runs.sql. */
const SALES = {
  id: 's1',
  user_id: 'two',
  user_name: 'Test Two',
  role: 'sales',
  daily_rate: '500.00',
  whole_days: 2,
  half_days: 1,
  day_credit: '2.5',
  open_days: 1,
  late_days: 1,
  late_minutes: 10,
  overtime_minutes: 0,
  gross: '1250.00',
  late_deduction: '50.00',
  additions: '0.00',
  deductions: '500.00',
  net: '700.00',
  payslip_lines: [
    {
      id: 'l1',
      kind: 'deduction',
      category: 'advance',
      amount: '500.00',
      note: 'Rent',
      advance_id: 'a1',
    },
  ],
};
const SPECIAL = {
  ...SALES,
  id: 's2',
  user_id: 'five',
  user_name: 'Test Special 5',
  role: 'special_sales',
  daily_rate: '612.55',
  whole_days: 1,
  half_days: 1,
  day_credit: '1.5',
  open_days: 0,
  late_minutes: 30,
  overtime_minutes: 45,
  gross: '918.83',
  late_deduction: '38.28',
  deductions: '250.75',
  net: '629.80',
  payslip_lines: [
    {
      id: 'l2',
      kind: 'deduction',
      category: 'advance',
      amount: '250.75',
      note: 'Medicine',
      advance_id: 'a2',
    },
  ],
};
const FORMER = {
  ...SALES,
  id: 's3',
  user_id: 'gone',
  user_name: 'Former One',
  daily_rate: null,
  whole_days: 1,
  half_days: 0,
  day_credit: '1.0',
  open_days: 0,
  late_days: 0,
  late_minutes: 0,
  gross: '0.00',
  late_deduction: '0.00',
  deductions: '0.00',
  net: '0.00',
  payslip_lines: [],
};

const shell = (children: React.ReactNode, path = '/payroll') => (
  <BranchContext.Provider
    value={{
      data: [{ id: 'main', features: { payroll: true } } as BranchSettings],
      loading: false,
      error: false,
    }}
  >
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/payroll" element={children} />
        <Route path="/payroll/runs/:runId" element={<PayRunPage />} />
      </Routes>
    </MemoryRouter>
  </BranchContext.Provider>
);

beforeEach(() => {
  db.rpc.mockReset();
  db.rpc.mockResolvedValue({ data: null, error: null });
  db.runs = [run('r0', '2026-11-16', '2026-11-30', 'finalized')];
  db.slips = [];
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

describe('helpers', () => {
  it('starts the next run the day after the last one ended (PAY-01)', () => {
    const runs = [
      { periodEnd: '2026-11-15' },
      { periodEnd: '2026-11-30' },
      { periodEnd: '2026-10-31' },
    ] as PayRun[];
    expect(nextRunStart(runs)).toBe('2026-12-01');
    expect(nextRunStart([{ periodEnd: '2026-12-31' } as PayRun])).toBe('2027-01-01');
    expect(nextRunStart([])).toBeNull();
  });

  it('writes periods and days plainly, with the year only when it isn’t this year', () => {
    const in2026 = new Date('2026-12-22T12:00:00+08:00');
    expect(periodText('2026-12-01', '2026-12-15', in2026)).toBe('Dec 1 – 15');
    expect(periodText('2026-11-16', '2026-12-15', in2026)).toBe('Nov 16 – Dec 15');
    expect(periodText('2026-12-16', '2027-01-15', in2026)).toBe('Dec 16 – Jan 15, 2027');
    expect(periodText('2026-12-07', '2026-12-07', in2026)).toBe('Dec 7');
    const in2027 = new Date('2027-01-20T12:00:00+08:00');
    expect(periodText('2026-12-01', '2026-12-15', in2027)).toBe('Dec 1 – 15, 2026');
    expect(periodText('2026-12-16', '2027-01-15', in2027)).toBe('Dec 16, 2026 – Jan 15');
    expect(daysText({ wholeDays: 2, halfDays: 1 })).toBe('2 whole + 1 half day');
    expect(daysText({ wholeDays: 1, halfDays: 0 })).toBe('1 whole day');
    expect(daysText({ wholeDays: 0, halfDays: 2 })).toBe('2 half days');
    expect(daysText({ wholeDays: 0, halfDays: 0 })).toBe('No days');
  });
});

// The cards use today's date: the year shows only when it isn't this year.
const thisYear = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
const in26 = (text: string) => (thisYear === '2026' ? text : `${text}, 2026`);

describe('the Pay runs card (PAY-01)', () => {
  it('starts a new run the day after the last finalized one and opens the draft', async () => {
    db.rpc.mockResolvedValue({ data: 'r1', error: null });
    db.slips = [SALES];
    const user = userEvent.setup();
    render(shell(<PayRunsCard />));
    expect(
      await screen.findByText(`Last finalized run: ${in26('Nov 16 – 30')}.`),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New pay run' }));
    expect(screen.getByLabelText('First day')).toHaveValue('2026-12-01');
    db.runs = [...db.runs, run('r1', '2026-12-01', '2026-12-05', 'draft')];
    await user.clear(screen.getByLabelText('Last day'));
    await user.type(screen.getByLabelText('Last day'), '2026-12-05');
    await user.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(db.rpc).toHaveBeenCalledWith('create_payroll_run', {
      p_start: '2026-12-01',
      p_end: '2026-12-05',
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByRole('heading', { name: in26('Dec 1 – 5') })).toBeInTheDocument();
    expect(
      screen.getByText(`Draft made for ${in26('Dec 1 – 5')}. Check each payslip.`),
    ).toBeInTheDocument();
  });

  it('has Cancel under Create draft', async () => {
    const user = userEvent.setup();
    render(shell(<PayRunsCard />));
    await user.click(await screen.findByRole('button', { name: 'New pay run' }));
    const sheet = screen.getByRole('dialog');
    const buttons = within(sheet).getAllByRole('button', { name: /Create draft|Cancel/ });
    expect(buttons.map((b) => b.textContent)).toEqual(['Create draft', 'Cancel']);
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('shows the open draft instead of a new run', async () => {
    db.runs = [...db.runs, run('r1', '2026-12-01', '2026-12-15', 'draft')];
    render(shell(<PayRunsCard />));
    expect(await screen.findByText(`Draft · ${in26('Dec 1 – 15')}`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New pay run' })).not.toBeInTheDocument();
  });

  it('says plainly why a run was refused', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'overlaps_finalized' } });
    const user = userEvent.setup();
    render(shell(<PayRunsCard />));
    await user.click(await screen.findByRole('button', { name: 'New pay run' }));
    await user.clear(screen.getByLabelText('First day'));
    await user.type(screen.getByLabelText('First day'), '2026-11-20');
    await user.clear(screen.getByLabelText('Last day'));
    await user.type(screen.getByLabelText('Last day'), '2026-12-05');
    await user.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(
      await screen.findByText(
        'These days are already in a finalized pay run. Start after its last day.',
      ),
    ).toBeInTheDocument();
  });
});

describe('a draft pay run (PAY-02, PAY-04, ATT-10)', () => {
  beforeEach(() => {
    db.runs = [...db.runs, run('r1', '2026-12-01', '2026-12-15', 'draft')];
    db.slips = [FORMER, SALES, SPECIAL];
  });

  it('shows each payslip with the pay worked out', async () => {
    render(shell(null, '/payroll/runs/r1'));
    expect(await screen.findByText('₱1,329.80')).toBeInTheDocument(); // 700.00 + 629.80 + 0.00
    expect(screen.getByText('3 people · net total')).toBeInTheDocument();

    const sales = screen.getByRole('listitem', { name: 'Test Two, net ₱700.00' });
    expect(
      within(sales).getByText('2 whole + 1 half day × ₱500.00 = ₱1,250.00'),
    ).toBeInTheDocument();
    expect(within(sales).getByText('Late (1 day): −₱50.00')).toBeInTheDocument();
    expect(within(sales).getByText('Vale · Rent: −₱500.00')).toBeInTheDocument();
    expect(
      within(sales).getByText('1 day with no time out: not paid until fixed.'),
    ).toBeInTheDocument();

    const special = screen.getByRole('listitem', { name: 'Test Special 5, net ₱629.80' });
    expect(
      within(special).getByText('1 whole + 1 half day × ₱612.55 = ₱918.83'),
    ).toBeInTheDocument();
    expect(within(special).getByText('Overtime 45 min (recorded, not paid).')).toBeInTheDocument();

    const former = screen.getByRole('listitem', { name: 'Former One, net ₱0.00' });
    expect(within(former).getByText('1 whole day · no daily rate yet')).toBeInTheDocument();
    expect(
      within(former).getByText('Set a daily rate on the Payroll page, then recalculate.'),
    ).toBeInTheDocument();
  });

  it('recalculates and deletes the draft', async () => {
    const user = userEvent.setup();
    render(shell(<p>Payroll home</p>, '/payroll/runs/r1'));
    await user.click(await screen.findByRole('button', { name: 'Recalculate' }));
    expect(db.rpc).toHaveBeenCalledWith('recalculate_payroll_run', { p_run: 'r1' });
    expect(
      await screen.findByText('Worked out again from today’s attendance, rates and cash advances.'),
    ).toBeInTheDocument();
    // "Keep it" closes the sheet and deletes nothing.
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('delete_payroll_draft', expect.anything());
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete draft' }),
    );
    expect(db.rpc).toHaveBeenCalledWith('delete_payroll_draft', {
      p_run: 'r1',
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByText('Payroll home')).toBeInTheDocument();
  });

  it('shows a negative net in red', async () => {
    db.slips = [
      {
        ...SALES,
        gross: '0.00',
        late_deduction: '0.00',
        net: '-500.00',
        whole_days: 0,
        half_days: 0,
      },
    ];
    render(shell(null, '/payroll/runs/r1'));
    const slip = await screen.findByRole('listitem', { name: 'Test Two, net −₱500.00' });
    expect(within(slip).getByText('−₱500.00', { selector: 'p' })).toHaveClass('text-danger-fg');
  });
});

describe('additions, deductions, warnings, finalize and reopen (PAY-03, PAY-05, PAY-06)', () => {
  const PAST = run('r2', '2026-10-01', '2026-10-15', 'draft');
  const closed = (slip: typeof SALES) => ({ ...slip, open_days: 0 });
  const answer =
    (results: Record<string, unknown>) =>
    (fn: string): Promise<{ data: unknown; error: null }> =>
      Promise.resolve({ data: results[fn] ?? null, error: null });

  it('warns before finalizing and keeps Finalize off while something must be fixed', async () => {
    db.runs = [...db.runs, run('r1', '2026-12-01', '2026-12-15', 'draft')];
    db.slips = [FORMER, SALES, SPECIAL];
    db.rpc.mockImplementation(answer({ payroll_pending_fixes: 2 }));
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r1'));
    const warnings = await screen.findByRole('region', { name: 'Before you finalize' });
    expect(
      await within(warnings).findByText(
        '2 attendance fixes waiting in Approvals for days in this run. Decide them first.',
      ),
    ).toBeInTheDocument();
    expect(
      within(warnings).getByText(
        '1 day with no time out. Fix them in Attendance, then recalculate.',
      ),
    ).toBeInTheDocument();
    expect(
      within(warnings).getByText('No daily rate: Former One. Set it, then recalculate.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finalize' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Finalize' })).toBeDisabled();
    expect(db.rpc).not.toHaveBeenCalledWith('finalize_payroll_run', expect.anything());
  });

  it('finalizes with the total shown, and shows new numbers when they changed', async () => {
    db.runs = [...db.runs, PAST];
    db.slips = [closed(SALES), SPECIAL];
    db.rpc.mockImplementation(answer({ finalize_payroll_run: 'changed' }));
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r2'));
    expect(await screen.findByText('₱1,329.80')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Before you finalize' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Finalize' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('2 people · net total ₱1,329.80')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Finalize' }));
    expect(db.rpc).toHaveBeenCalledWith('finalize_payroll_run', {
      p_run: 'r2',
      p_seen_net: 1329.8,
      p_device_tag: expect.any(String),
    });
    expect(
      await screen.findByText(
        'The numbers changed since this page was opened (a fixed day, a new rate or advance). Check them, then finalize again.',
      ),
    ).toBeInTheDocument();

    db.rpc.mockImplementation(answer({ finalize_payroll_run: 'finalized' }));
    db.runs = [
      run('r0', '2026-11-16', '2026-11-30', 'finalized'),
      { ...PAST, status: 'finalized', finalized_at: '2026-10-16T01:00:00Z' },
    ];
    await user.click(screen.getByRole('button', { name: 'Finalize' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Finalize' }));
    expect(
      await screen.findByText(/pay run is final\. Its days and payslips are locked\./),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add or deduct' })).not.toBeInTheDocument();
  });

  it('asks plainly before finalizing a net below zero', async () => {
    db.runs = [...db.runs, PAST];
    db.slips = [{ ...closed(SALES), gross: '0.00', late_deduction: '0.00', net: '-500.00' }];
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r2'));
    await user.click(await screen.findByRole('button', { name: 'Finalize' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Net below zero: Test Two −₱500.00.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Finalize, net below zero' })).toBeEnabled();
  });

  it("adds a deduction with a note, and removes one of the Owner's lines", async () => {
    db.runs = [...db.runs, PAST];
    db.slips = [
      {
        ...closed(SALES),
        additions: '200.00',
        net: '900.00',
        payslip_lines: [
          ...SALES.payslip_lines,
          {
            id: 'l9',
            kind: 'addition',
            category: 'bonus',
            amount: '200.00',
            note: 'Christmas',
            advance_id: null,
          },
        ],
      },
    ];
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r2'));
    const slip = await screen.findByRole('listitem', { name: 'Test Two, net ₱900.00' });
    expect(within(slip).getByText('Bonus · Christmas: +₱200.00')).toBeInTheDocument();
    expect(
      within(slip).queryByRole('button', { name: 'Remove Vale · Rent from Test Two' }),
    ).not.toBeInTheDocument();
    await user.click(
      within(slip).getByRole('button', { name: 'Remove Bonus · Christmas from Test Two' }),
    );
    // A confirm first: "Keep it" takes nothing off.
    let confirm = screen.getByRole('dialog');
    expect(
      within(confirm).getByText('Bonus · Christmas: +₱200.00 on Test Two’s payslip.'),
    ).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Keep it' }));
    expect(db.rpc).not.toHaveBeenCalledWith('remove_payslip_line', expect.anything());
    await user.click(
      within(slip).getByRole('button', { name: 'Remove Bonus · Christmas from Test Two' }),
    );
    confirm = screen.getByRole('dialog');
    await user.click(within(confirm).getByRole('button', { name: 'Take it off' }));
    expect(db.rpc).toHaveBeenCalledWith('remove_payslip_line', {
      p_line: 'l9',
      p_device_tag: expect.any(String),
    });
    expect(
      await screen.findByText('Bonus · Christmas taken off Test Two’s payslip.'),
    ).toBeInTheDocument();

    await user.click(within(slip).getByRole('button', { name: 'Add or deduct' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('radio', { name: 'Deduct' }));
    expect(within(dialog).getByLabelText('What for')).toHaveValue('shortage');
    await user.type(within(dialog).getByLabelText('Amount'), '120.25');
    await user.click(within(dialog).getByRole('button', { name: 'Deduct from pay' }));
    expect(within(dialog).getByText('Add a note: what is it for?')).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Note'), 'Drawer short Dec 2');
    await user.click(within(dialog).getByRole('button', { name: 'Deduct from pay' }));
    expect(db.rpc).toHaveBeenCalledWith('add_payslip_line', {
      p_payslip: 's1',
      p_kind: 'deduction',
      p_category: 'shortage',
      p_amount: 120.25,
      p_note: 'Drawer short Dec 2',
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByText('Deducted ₱120.25 from Test Two’s pay.')).toBeInTheDocument();
  });

  it('reopens a finalized run only with a reason', async () => {
    db.slips = [closed(SALES)];
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r0'));
    expect(await screen.findByText('Final')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Finalize' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remove/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    const dialog = screen.getByRole('dialog');
    const buttons = within(dialog).getAllByRole('button', { name: /^(Reopen|Cancel)$/ });
    expect(buttons.map((b) => b.textContent)).toEqual(['Reopen', 'Cancel']);
    await user.click(within(dialog).getByRole('button', { name: 'Reopen' }));
    expect(within(dialog).getByText('Give a reason.')).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('reopen_payroll_run', expect.anything());
    await user.type(within(dialog).getByLabelText('Reason'), 'Wrong bonus');
    await user.click(within(dialog).getByRole('button', { name: 'Reopen' }));
    expect(db.rpc).toHaveBeenCalledWith('reopen_payroll_run', {
      p_run: 'r0',
      p_reason: 'Wrong bonus',
      p_device_tag: expect.any(String),
    });
    expect(await screen.findByText(/pay run is a draft again\./)).toBeInTheDocument();
  });

  it('says plainly why finalizing was refused', async () => {
    db.runs = [...db.runs, PAST];
    db.slips = [closed(SALES)];
    db.rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'finalize_payroll_run'
          ? { data: null, error: { message: 'pending_fixes' } }
          : { data: null, error: null },
      ),
    );
    const user = userEvent.setup();
    render(shell(null, '/payroll/runs/r2'));
    await user.click(await screen.findByRole('button', { name: 'Finalize' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Finalize' }));
    expect(
      await screen.findByText(
        'An attendance fix is still waiting in Approvals for a day in this pay run. Decide it first.',
      ),
    ).toBeInTheDocument();
  });
});
