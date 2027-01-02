import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navItems } from '@/components/nav';
import { describeAudit } from '@/features/audit/describe';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import type { AuditRecord } from '@/features/users/data';
import { useSession } from '@/stores/session';
import { PayrollPage } from './PayrollPage';

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  rates: [] as Record<string, unknown>[],
  advances: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/supabase', () => {
  const rows = (table: string) => {
    const data = table === 'pay_rates' ? db.rates : table === 'cash_advances' ? db.advances : [];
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
vi.mock('@/features/users/data', () => ({
  useUsers: () => ({
    data: [
      { uid: 'owner', displayName: 'Rosario', role: 'owner', active: true },
      { uid: 'two', displayName: 'Test Two', role: 'sales', active: true },
      { uid: 'five', displayName: 'Test Special 5', role: 'special_sales', active: true },
      { uid: 'gone', displayName: 'Former One', role: 'sales', active: false },
    ],
    loading: false,
    error: false,
  }),
}));

const withBranch = (payroll: boolean) => (
  <BranchContext.Provider
    value={{
      data: [{ id: 'main', features: payroll ? { payroll: true } : {} } as BranchSettings],
      loading: false,
      error: false,
    }}
  >
    <MemoryRouter>
      <PayrollPage />
    </MemoryRouter>
  </BranchContext.Provider>
);

beforeEach(() => {
  db.rpc.mockReset();
  db.rpc.mockResolvedValue({ data: null, error: null });
  db.rates = [{ user_id: 'two', daily_rate: '500.00', updated_at: '2026-12-06T07:00:00Z' }];
  db.advances = [
    {
      id: 'a1',
      user_id: 'two',
      amount: '1000.00',
      per_run: '500.00',
      given_on: '2026-12-03',
      note: 'Rent',
      created_at: '2026-12-03T02:00:00Z',
      cancelled_at: null,
      cancel_reason: null,
    },
    {
      id: 'a2',
      user_id: 'five',
      amount: '250.75',
      per_run: null,
      given_on: '2026-12-01',
      note: 'Typed twice',
      created_at: '2026-12-01T02:00:00Z',
      cancelled_at: '2026-12-01T03:00:00Z',
      cancel_reason: 'Duplicate',
    },
  ];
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

/** A folded list's title, with its count kept on the same line in a span of its own. */
const summary = (text: string) => (_: string, element: Element | null) =>
  element?.tagName === 'SUMMARY' && element.textContent === text;

describe('people who left (the Dec 19, 2026 review)', () => {
  it('lists former staff so their last days can be paid', async () => {
    render(withBranch(true));
    expect(await screen.findByText(summary('Former staff · 1'))).toBeInTheDocument();
    expect(screen.getByText('Former One')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: "Former One's daily rate: No rate yet" }),
    ).toBeInTheDocument();
  });
});

describe('Payroll switch (PAY-01 to PAY-09)', () => {
  it('shows nothing of payroll while the switch is off', () => {
    render(withBranch(false));
    expect(screen.getByText('Payroll is off')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Turn on' })).toHaveAttribute(
      'href',
      '/settings/features',
    );
    expect(screen.queryByText('Daily rates')).not.toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('puts Payroll in the menus only when it is on: Payroll for the Admin, My payslips for staff', () => {
    expect(navItems('owner', 0).map((i) => i.key)).not.toContain('payroll');
    expect(navItems('owner', 0, { payroll: true }).map((i) => i.key)).toContain('payroll');
    expect(navItems('sales', 0).map((i) => i.key)).not.toContain('payroll');
    expect(navItems('special_sales', 0).map((i) => i.key)).not.toContain('payroll');
    expect(navItems('sales', 0, { payroll: true }).find((i) => i.key === 'payroll')?.to).toBe(
      '/my-payslips',
    );
  });
});

describe('daily rates (ATT-10)', () => {
  it('lists active Sales and Special Sales with their rate, never the Admin; former staff apart', async () => {
    render(withBranch(true));
    const rates = await screen.findByRole('region', { name: 'Daily rates' });
    expect(within(rates).getByText('Test Two')).toBeInTheDocument();
    expect(within(rates).getByText('₱500.00')).toBeInTheDocument();
    expect(within(rates).getByText('Test Special 5')).toBeInTheDocument();
    const [active, former] = within(rates).getAllByRole('list') as [HTMLElement, HTMLElement];
    expect(within(active).getByText('No rate yet')).toBeInTheDocument();
    expect(within(rates).queryByText('Rosario')).not.toBeInTheDocument();
    expect(within(active).queryByText('Former One')).not.toBeInTheDocument();
    expect(within(former).getByText('Former One')).toBeInTheDocument();
  });

  it('sets a rate to the centavo', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(
      await screen.findByRole('button', { name: "Test Special 5's daily rate: No rate yet" }),
    );
    await user.type(screen.getByLabelText('One whole day'), '612.50');
    await user.click(screen.getByRole('button', { name: 'Save rate' }));
    expect(db.rpc).toHaveBeenCalledWith('set_daily_rate', {
      p_user: 'five',
      p_rate: 612.5,
      p_device_tag: expect.any(String),
    });
    expect(
      await screen.findByText("Test Special 5's daily rate is now ₱612.50."),
    ).toBeInTheDocument();
  });

  // Today's patterns (Dec 22, 2026): Cancel left of the main button, and the result in the green
  // line, which has its own Close.
  it('the rate sheet has Cancel, and the result is the green line', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(
      await screen.findByRole('button', { name: "Test Special 5's daily rate: No rate yet" }),
    );
    const sheet = within(screen.getByRole('dialog'));
    const save = sheet.getByRole('button', { name: 'Save rate' });
    const cancel = sheet.getByRole('button', { name: 'Cancel' });
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(cancel);
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: "Test Special 5's daily rate: No rate yet" }),
    );
    await user.type(screen.getByLabelText('One whole day'), '500');
    await user.click(screen.getByRole('button', { name: 'Save rate' }));
    const line = (await screen.findByText(/daily rate is now ₱500\.00/)).closest(
      '[role="status"]',
    ) as HTMLElement;
    expect(within(line).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('refuses a rate with a part of a centavo before sending it', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(await screen.findByRole('button', { name: "Test Two's daily rate: ₱500.00" }));
    const input = screen.getByLabelText('One whole day');
    await user.clear(input);
    await user.type(input, '500.005');
    await user.click(screen.getByRole('button', { name: 'Save rate' }));
    expect(screen.getByText('Enter the daily rate, for example 500.')).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('set_daily_rate', expect.anything());
  });
});

describe('cash advances (PAY-04)', () => {
  it('lists open advances and keeps cancelled ones apart, with the reason', async () => {
    render(withBranch(true));
    const section = await screen.findByRole('region', { name: 'Cash advances (vale)' });
    const lent = within(section).getByText('Test Two').closest('li')!;
    expect(within(lent).getByText('₱1,000.00')).toBeInTheDocument();
    // "Dec 3", with the year only when it isn't this year.
    const y = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 4);
    const day = (d: string) => (y === '2026' ? d : `${d}, 2026`);
    expect(within(section).getByText('₱500.00 each pay run')).toBeInTheDocument();
    expect(within(section).getByText(summary('Cancelled · 1'))).toBeInTheDocument();
    const gone = within(section).getByText('Duplicate').closest('li')!;
    expect(within(gone).getByText(day('Dec 1'))).toBeInTheDocument();
    expect(within(gone).getByText('Test Special 5')).toBeInTheDocument();
    expect(within(gone).getByText('₱250.75')).toBeInTheDocument();
    expect(gone.closest('details')).not.toBeNull();
  });

  it('shows what is left after a finalized pay run, and offers no Cancel then', async () => {
    const taken = (amount: string, status: string) => ({
      amount,
      payslips: { payroll_runs: { status } },
    });
    db.advances = [
      // ₱500 taken by a finalized run; a draft's ₱500 doesn't count yet.
      {
        ...db.advances[0],
        payslip_lines: [taken('500.00', 'finalized'), taken('500.00', 'draft')],
      },
      // All of it taken: paid back.
      {
        ...db.advances[1],
        id: 'a3',
        note: 'Medicine',
        cancelled_at: null,
        cancel_reason: null,
        payslip_lines: [taken('250.75', 'finalized')],
      },
      // Nothing taken yet: Cancel is offered.
      {
        ...db.advances[0],
        id: 'a4',
        user_id: 'five',
        amount: '300.00',
        per_run: null,
        note: 'Fare',
        payslip_lines: [],
      },
    ];
    render(withBranch(true));
    const section = await screen.findByRole('region', { name: 'Cash advances (vale)' });
    const rent = within(section).getByText('Test Two').closest('li')!;
    // What is left is the big amount; the first loan is only a note.
    expect(rent).toHaveTextContent('₱500.00left of ₱1,000.00');
    expect(rent).toHaveTextContent('₱1,000.00');
    expect(within(rent).queryByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument();
    const fare = within(section).getByText('₱300.00').closest('li')!;
    expect(within(fare).getByText('Test Special 5')).toBeInTheDocument();
    expect(within(fare).queryByText(/left$/)).not.toBeInTheDocument();
    expect(
      within(fare).getByRole('button', { name: "Cancel Test Special 5's advance of ₱300.00" }),
    ).toBeInTheDocument();
    const [openList] = within(section).getAllByRole('list') as [HTMLElement];
    expect(within(openList).queryByText('₱250.75')).not.toBeInTheDocument();
    expect(within(section).getByText(summary('Paid back · 1'))).toBeInTheDocument();
    const back = within(section).getByText('Medicine').closest('li')!;
    expect(within(back).getByText('Test Special 5')).toBeInTheDocument();
    expect(within(back).getByText('₱250.75')).toBeInTheDocument();
    expect(back.closest('details')).not.toBeNull();
  });

  it('records an advance split over pay runs', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(await screen.findByRole('button', { name: 'Add advance' }));
    await user.selectOptions(screen.getByLabelText('Person'), 'five');
    await user.type(screen.getByLabelText('Amount'), '1500');
    await user.click(screen.getByRole('radio', { name: 'Split' }));
    await user.type(screen.getByLabelText('Each pay run'), '2000');
    await user.type(screen.getByLabelText('Note'), 'School fees');
    await user.click(screen.getByRole('button', { name: 'Save advance' }));
    expect(screen.getByText('Enter an amount up to the advance.')).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('add_cash_advance', expect.anything());

    await user.clear(screen.getByLabelText('Each pay run'));
    await user.type(screen.getByLabelText('Each pay run'), '500');
    await user.click(screen.getByRole('button', { name: 'Save advance' }));
    expect(db.rpc).toHaveBeenCalledWith('add_cash_advance', {
      p_user: 'five',
      p_amount: 1500,
      p_given_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      p_note: 'School fees',
      p_per_run: 500,
      p_device_tag: expect.any(String),
    });
    expect(
      await screen.findByText('Advance of ₱1,500.00 for Test Special 5 recorded.'),
    ).toBeInTheDocument();
  });

  it('needs a note', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(await screen.findByRole('button', { name: 'Add advance' }));
    await user.type(screen.getByLabelText('Amount'), '300');
    await user.click(screen.getByRole('button', { name: 'Save advance' }));
    expect(screen.getByText('Add a note: what was it for?')).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalledWith('add_cash_advance', expect.anything());
  });

  it('cancels an advance with a reason', async () => {
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(
      await screen.findByRole('button', { name: "Cancel Test Two's advance of ₱1,000.00" }),
    );
    await user.click(screen.getByRole('button', { name: 'Cancel advance' }));
    expect(screen.getByText('Give a reason.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reason'), 'Paid back in cash');
    await user.click(screen.getByRole('button', { name: 'Cancel advance' }));
    expect(db.rpc).toHaveBeenCalledWith('cancel_cash_advance', {
      p_id: 'a1',
      p_reason: 'Paid back in cash',
      p_device_tag: expect.any(String),
    });
  });

  it('says plainly when the switch was turned off meanwhile', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'feature_off' } });
    const user = userEvent.setup();
    render(withBranch(true));
    await user.click(await screen.findByRole('button', { name: "Test Two's daily rate: ₱500.00" }));
    await user.click(screen.getByRole('button', { name: 'Save rate' }));
    expect(await screen.findByText('Payroll is off. See Settings > Features.')).toBeInTheDocument();
  });
});

describe('audit log lines', () => {
  const entry = (
    action: string,
    before: object | null,
    after: object,
    reason: string | null = null,
  ) =>
    ({
      id: '1',
      action,
      actorId: 'owner',
      targetId: 'two',
      deviceTag: null,
      before,
      after,
      reason,
      createdAt: null,
    }) as unknown as AuditRecord;

  it('describes rate changes, advances and cancels in plain words', () => {
    expect(
      describeAudit(
        entry(
          'payroll.rate',
          { name: 'Test Two', dailyRate: null },
          { name: 'Test Two', dailyRate: 500 },
        ),
        'Test Two',
      ),
    ).toMatchObject({ what: "set Test Two's daily rate", change: 'none → ₱500.00' });
    expect(
      describeAudit(
        entry('payroll.advance', null, {
          name: 'Test Two',
          amount: 1000,
          perRun: 500,
          givenOn: '2026-12-03',
          note: 'Rent',
        }),
        'Test Two',
      ),
    ).toMatchObject({
      what: 'recorded a cash advance of ₱1,000.00 for Test Two',
      change: 'Given Dec 3 · ₱500.00 each pay run · Rent',
    });
    expect(
      describeAudit(
        entry(
          'payroll.advanceCancel',
          { name: 'Test Two', amount: 1000 },
          { cancelled: true },
          'Duplicate',
        ),
        'Test Two',
      ),
    ).toMatchObject({
      what: "cancelled Test Two's cash advance of ₱1,000.00",
      change: 'Reason: Duplicate',
    });
    expect(
      describeAudit(
        entry('payroll.runCreate', null, {
          start: '2026-12-01',
          end: '2026-12-15',
          people: 3,
          net: 1329.8,
        }),
        '',
      ),
    ).toMatchObject({
      what: 'started a pay run for Dec 1 – Dec 15',
      change: '3 people · net ₱1,329.80',
    });
  });
});
