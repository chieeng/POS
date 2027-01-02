import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnerDrawer } from './OwnerDrawer';
import {
  countedLater,
  countsText,
  drawerCsv,
  earlierCount,
  expectedFrom,
  flagWords,
  movements,
  reopenDrawer,
  withFirstPage,
  type DrawerEntryRecord,
  type DrawerEvent,
  type DrawerRecord,
  type DrawerSales,
  type SaleListPage,
  type SaleListRow,
} from './report';
import { drawerPath, type DrawerView } from './views';

const state = vi.hoisted(() => ({
  record: null as unknown,
  entries: [] as unknown[],
  events: [] as unknown[],
  latestId: 'd1',
  sales: null as unknown,
  salesError: false,
  list: { rows: [], hasMore: false } as { rows: unknown[]; hasMore: boolean },
  loadMore: vi.fn(),
  waiting: 0,
  slowDay: '',
  todayOnly: null as unknown,
}));

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('./report', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./report')>()),
  // Like useLiveRows: it keeps the rows it has until another day's answer arrives.
  useDrawerDay: (day: string) => {
    const [answer, setAnswer] = useState<{ data: unknown[]; loading: boolean }>(() =>
      day === state.slowDay
        ? { data: [], loading: true }
        : { data: state.record ? [state.record] : [], loading: false },
    );
    useEffect(() => {
      if (day !== state.slowDay)
        setAnswer({ data: state.record ? [state.record] : [], loading: false });
    }, [day]);
    return { ...answer, error: false };
  },
  useDrawerEntries: () => ({ data: state.entries, loading: false, error: false }),
  useDrawerEvents: () => ({ data: state.events, loading: false, error: false }),
  useLatestDrawer: () => ({ data: [{ id: state.latestId }], loading: false, error: false }),
  useDrawerSales: () => ({
    data: state.sales ? [state.sales] : [],
    loading: false,
    error: state.salesError,
  }),
  useDrawerSaleList: () => ({
    list: state.list,
    loading: false,
    error: false,
    more: 'idle',
    loadMore: state.loadMore,
  }),
  useWaitingSales: (on: boolean) => (on ? state.waiting : 0),
  reopenDrawer: vi.fn(() => Promise.resolve()),
}));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  useDrawerToday: () => ({
    data: state.todayOnly,
    loading: false,
    error: false,
    reload: () => undefined,
  }),
}));

const CLOSED: DrawerRecord = {
  id: 'd1',
  businessDate: '2026-11-01',
  status: 'closed',
  openedByName: 'Jun',
  openedAt: new Date('2026-11-01T07:52:00+08:00'),
  openingCash: 1800,
  openingCounts: null,
  prefillCash: 2000,
  prefillDifference: -200,
  openingReason: 'Ice before opening',
  closedByName: 'Maricel',
  closedAt: new Date('2026-11-01T20:06:00+08:00'),
  countedCash: 1930,
  expectedCash: 1950,
  overShort: -20,
  closingNote: 'One coin under the tray',
};

const ENTRIES: DrawerEntryRecord[] = [
  {
    id: 'e1',
    type: 'cash_out',
    amount: 350,
    reason: 'expense',
    note: 'Ice, 2 sacks',
    userName: 'Jun',
    createdAt: new Date('2026-11-01T10:30:00+08:00'),
  },
  {
    id: 'e2',
    type: 'cash_in',
    amount: 500,
    reason: 'change_fund',
    note: null,
    userName: 'Liza',
    createdAt: new Date('2026-11-01T11:00:00+08:00'),
  },
];

function renderReport(see?: DrawerView) {
  const day = (state.record as DrawerRecord | null)?.businessDate ?? '2026-11-01';
  render(
    <MemoryRouter initialEntries={[drawerPath(day, see)]}>
      <OwnerDrawer />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

/** The main page and, for an open drawer, the expected cash shown. */
async function renderShown() {
  const user = renderReport();
  const show = screen.queryByRole('button', { name: 'Show the cash' });
  if (show) await user.click(show);
  return user;
}

/** Opens one part of the day by its row, as the owner does; first goes back from another part. */
async function see(user: User, part: string) {
  const back = screen.queryByRole('link', { name: 'Back to the drawer' });
  if (back) await user.click(back);
  await user.click(screen.getByRole('link', { name: part }));
}

/** The Cash in and out page, with the expected cash shown. */
async function renderCash() {
  const user = await renderShown();
  await see(user, 'Cash in and out');
  return user;
}

/** A titled card of a part's page. */
const part = (name: string) => screen.getByRole('region', { name });
const cashCard = () => screen.getByRole('region', { name: 'Cash in the drawer' });
/** A row with an amount: its label's whole line. */
const line = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement;

beforeEach(() => {
  state.record = CLOSED;
  state.entries = ENTRIES;
  state.events = [];
  state.latestId = 'd1';
  state.sales = NO_SALES;
  state.salesError = false;
  state.list = { rows: [], hasMore: false };
  state.loadMore.mockClear();
  state.waiting = 0;
  state.slowDay = '';
  vi.mocked(reopenDrawer).mockClear();
});

const NO_SALES: DrawerSales = {
  count: 0,
  total: 0,
  discounts: 0,
  dealDiscounts: 0,
  presetDiscounts: 0,
  cashRefunds: 0,
  cashCorrections: 0,
  corrections: [],
  voids: [],
  returns: [],
  utangCash: 0,
  utangPayments: [],
  utangBackCash: 0,
  utangBack: [],
  methods: [],
  salespeople: [],
  flaggedCount: 0,
  flagged: [],
};

/** The step 9 selling test: ₱1,000 opening, ₱318 in cash sales, ₱90 GCash, ₱20 Maya. */
const SALES: DrawerSales = {
  count: 6,
  total: 428,
  discounts: 0,
  dealDiscounts: 0,
  presetDiscounts: 0,
  cashRefunds: 0,
  cashCorrections: 0,
  corrections: [],
  voids: [],
  returns: [],
  utangCash: 0,
  utangPayments: [],
  utangBackCash: 0,
  utangBack: [],
  methods: [
    { method: 'cash', count: 5, amount: 318 },
    { method: 'gcash', count: 1, amount: 90 },
    { method: 'maya', count: 1, amount: 20 },
  ],
  salespeople: [
    { name: 'Test Two', count: 5, total: 383 },
    { name: 'Test Special 5', count: 1, total: 45 },
  ],
  flaggedCount: 1,
  flagged: [
    {
      id: 's6',
      receiptNo: 'TT-20261107-KY96-9',
      salesperson: 'Test Two',
      madeAt: new Date('2026-11-07T20:15:00+08:00'),
      syncedAt: new Date('2026-11-08T08:02:00+08:00'),
      total: 45,
      flags: ['late'],
      madeOffline: true,
      less: null,
    },
  ],
};

/** The same sales with a void and two returns. */
const FIXED: DrawerSales = {
  ...SALES,
  cashRefunds: 90,
  voids: [
    {
      id: 'v1',
      receiptNo: 'TS-20261108-KY96-3',
      salesperson: 'Test Special 5',
      total: 90,
      cash: 45,
      ewallet: 45,
      credit: 0,
      customer: null,
      refundReference: 'GCREF01',
      at: new Date('2026-11-08T10:05:00+08:00'),
      by: 'Admin',
      reason: 'Rang up twice',
    },
  ],
  returns: [
    {
      id: 'r1',
      receiptNo: 'TT-20261108-KY96-4',
      salesperson: 'Test Two',
      at: new Date('2026-11-08T11:00:00+08:00'),
      by: 'Admin',
      reason: 'Spoiled',
      refund: 90,
      method: 'cash',
      cashRefund: 90,
      refundReference: null,
      defective: false,
      items: [
        {
          name: 'Test Chips',
          unit: 'pack',
          qty: 2,
          refund: 90,
          condition: 'damaged',
          unitCost: 30,
        },
      ],
    },
    {
      id: 'r2',
      receiptNo: 'TT-20261108-KY96-5',
      salesperson: 'Test Two',
      at: new Date('2026-11-08T12:00:00+08:00'),
      by: 'Admin',
      reason: 'Wrong item',
      refund: 45,
      method: 'gcash',
      cashRefund: null,
      refundReference: 'GCBACK1',
      defective: false,
      items: [
        {
          name: 'Test Chips',
          unit: 'pack',
          qty: 1,
          refund: 45,
          condition: 'stock',
          unitCost: 30,
        },
      ],
    },
  ],
};

const OPEN: DrawerRecord = {
  ...CLOSED,
  businessDate: '2026-11-08',
  status: 'open',
  openingCash: 1000,
  openingCounts: null,
  prefillCash: null,
  prefillDifference: null,
  openingReason: null,
  closedByName: null,
  closedAt: null,
  countedCash: null,
  expectedCash: null,
  overShort: null,
  closingNote: null,
};

describe('the drawer’s sales (SHIFT-04, POS-14)', () => {
  it('counts cash sales in the expected cash', () => {
    expect(expectedFrom(OPEN, [], 318)).toEqual({
      cashIn: 0,
      cashOut: 0,
      cashSales: 318,
      cashRefunds: 0,
      cashCorrections: 0,
      expected: 1318,
    });
  });

  it('shows what was sold, by method and by seller, and the late sale to check', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = SALES;
    const user = await renderShown();
    expect(cashCard()).toHaveTextContent('₱1,318.00');
    const sold = screen.getByRole('region', { name: 'Sold' });
    expect(sold).toHaveTextContent('Sold · 6 sales₱428.00');
    await see(user, 'Cash in and out');
    expect(line('Cash sales')).toHaveTextContent('+₱318.00');
    await see(user, 'GCash and Maya');
    expect(part('GCash')).toHaveTextContent('GCash₱90.00Not in the drawer');
    expect(part('Maya')).toHaveTextContent('Maya₱20.00Not in the drawer');
    await see(user, 'Sellers');
    expect(screen.getByText('Test Two').closest('li')).toHaveTextContent('5 sales₱383.00');
    expect(screen.getByText('Test Special 5').closest('li')).toHaveTextContent('1 sale₱45.00');
    await user.click(screen.getByRole('link', { name: 'Back to the drawer' }));
    expect(screen.getByRole('alert')).toHaveTextContent('1 sale to check');
    await user.click(screen.getByRole('link', { name: 'See the sales to check' }));
    const check = screen.getByRole('link', { name: /made on an earlier day/ });
    expect(check).toHaveAttribute('href', '/sales/s6');
    expect(check).toHaveTextContent(
      'made on an earlier dayTest Two · Nov 7, 8:15 PM, sent Nov 8₱45.00',
    );
  });

  it('shows no expected figure for an open drawer until its sales load', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = null;
    state.salesError = true;
    await renderShown();
    expect(screen.getByText('Couldn’t load the whole drawer. Try again.')).toBeInTheDocument();
    // Not the opening cash alone, which would look like a shortage of every cash sale.
    expect(cashCard()).toHaveTextContent('Needs internet');
  });

  it('a closed drawer keeps the server’s expected cash', () => {
    state.sales = null;
    renderReport();
    expect(screen.getAllByText('₱1,950.00').length).toBeGreaterThan(0);
  });

  it('shows Deals and Discount apart, and lists them in the CSV (POS-03; Nov 29)', async () => {
    state.record = OPEN;
    state.entries = [];
    const split = { ...SALES, discounts: 13.2, dealDiscounts: 2, presetDiscounts: 11.2 };
    state.sales = split;
    renderReport('discounts');
    expect(line('Deals given')).toHaveTextContent('₱2.00');
    expect(line('Discounts given')).toHaveTextContent('₱11.20');
    const csv = drawerCsv(OPEN, [], [], split);
    expect(csv).toContain('2026-11-08,,Deals,Package deals,,2.00');
    expect(csv).toContain('2026-11-08,,Discount,Preset discounts,,11.20');
    expect(drawerCsv(OPEN, [], [], SALES)).not.toMatch(/Deals|Discount/);
  });

  it('a report without the split keeps the one total', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = { ...SALES, discounts: 13.2 };
    renderReport('discounts');
    expect(line('Discounts given')).toHaveTextContent('₱13.20');
    expect(screen.queryByText('Deals given')).toBeNull();
  });

  it('puts the sales in the CSV', () => {
    const csv = drawerCsv(OPEN, [], [], SALES);
    expect(csv).toContain('2026-11-08,,Sales,6 sales,,428.00');
    expect(csv).toContain('2026-11-08,,Cash sales,In the drawer,,318.00');
    expect(csv).toContain('2026-11-08,,GCash,Not in the drawer,,90.00');
    expect(csv).toContain('2026-11-08,,Maya,Not in the drawer,,20.00');
    expect(csv).toContain('2026-11-08,,Sold by Test Two,5 sales,,383.00');
    expect(csv).toContain(
      '2026-11-08,,Check TT-20261107-KY96-9,Test Two · Late: made on an earlier day,,45.00',
    );
    expect(csv).toContain('2026-11-08,,Expected,So far,,1318.00');
  });
});

describe('voids, returns and damaged items (SHIFT-04, POS-10)', () => {
  it('lists each void and return, and the damaged items at cost', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = FIXED;
    const user = await renderShown();
    expect(cashCard()).toHaveTextContent('₱1,228.00');
    // "Sold" stays before returns; what went back has its own line under it.
    expect(screen.getByRole('region', { name: 'Sold' })).toHaveTextContent(
      'Sold · 6 sales₱428.00Returns−₱135.00',
    );
    await see(user, 'Cash in and out');
    expect(line('Cash refunds')).toHaveTextContent('−₱90.00');
    expect(line('Should be here')).toHaveTextContent('₱1,228.00');
    await see(user, 'Voids and returns');
    expect(screen.getByRole('heading', { name: 'Voids · 1' })).toBeInTheDocument();
    expect(
      screen.getByText('₱45.00 cash back · ₱45.00 GCash/Maya sent back, ref GCREF01'),
    ).toBeInTheDocument();
    expect(screen.getByText('Reason: Rang up twice')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Returns · 2' })).toBeInTheDocument();
    expect(screen.getByText('Test Chips × 2 damaged')).toBeInTheDocument();
    expect(screen.getByText('₱90.00 cash from the drawer')).toBeInTheDocument();
    expect(screen.getByText('₱45.00 GCash, ref GCBACK1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Damaged, at cost · 1' })).toBeInTheDocument();
    expect(screen.getByText('Test Chips × 2').nextSibling).toHaveTextContent('₱60.00');
  });

  it('a correction names the original sale, and only its difference moves the cash (POS-11)', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = {
      ...SALES,
      cashCorrections: -45,
      corrections: [
        {
          id: 'c1',
          receiptNo: 'TT-20261107-KY96-2',
          salesperson: 'Test Two',
          at: new Date('2026-11-08T11:00:00+08:00'),
          by: 'Admin',
          reason: 'Paid by GCash',
          totalBefore: 135,
          totalAfter: 90,
          cash: -45,
          ewallet: [],
          items: [{ name: 'Test Chips', unit: 'pack', from: 3, to: 2 }],
        },
        {
          id: 'c2',
          receiptNo: 'TT-20261107-KY96-3',
          salesperson: 'Test Two',
          at: new Date('2026-11-08T12:00:00+08:00'),
          by: 'Admin',
          reason: 'One more',
          totalBefore: 20,
          totalAfter: 40,
          cash: 0,
          ewallet: [{ method: 'gcash', amount: 20, reference: 'GC77' }],
          items: [],
        },
      ],
    };
    const user = await renderShown();
    // 1,000 + 318 − 45.
    expect(cashCard()).toHaveTextContent('₱1,273.00');
    // 135 → 90 and 20 → 40.
    expect(line('Corrections')).toHaveTextContent('−₱25.00');
    await see(user, 'Cash in and out');
    expect(line('Sale corrections')).toHaveTextContent('−₱45.00');
    await see(user, 'Corrections');
    const list = within(screen.getByRole('region', { name: 'Corrections' }));
    expect(list.getByText('TT-20261107-KY96-2')).toBeInTheDocument();
    expect(list.getByText('Test Chips 3 → 2')).toBeInTheDocument();
    expect(list.getByText('−₱45.00 cash')).toBeInTheDocument();
    expect(list.getByText('+₱20.00 GCash, ref GC77')).toBeInTheDocument();
    expect(list.getByText('₱135.00 → ₱90.00')).toBeInTheDocument();
    await see(user, 'GCash and Maya');
    expect(part('GCash')).toHaveTextContent('Sold₱90.00Corrections+₱20.00Kept₱110.00');
    const csv = drawerCsv(OPEN, [], [], state.sales as DrawerSales);
    expect(csv).toContain('Corrected TT-20261107-KY96-2');
    expect(csv).toContain('Cash from corrections');
  });

  it('shows GCash net of refunds, and that voids are already out of the sales (review of Nov 21)', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = FIXED;
    const user = renderReport('wallets');
    expect(part('GCash')).toHaveTextContent('Sold₱90.00Refunded−₱45.00Kept₱45.00');
    await see(user, 'Voids and returns');
    expect(screen.getByText('Already out of the sold total')).toBeInTheDocument();
    const csv = drawerCsv(OPEN, [], [], FIXED);
    expect(csv).toContain('2026-11-08,,Cash sales,In the drawer; voided sales not counted,,318.00');
    expect(csv).toContain(
      '2026-11-08,,GCash refunds,Sent back by the Admin; GCash kept ₱45.00,,-45.00',
    );
    expect(csv).not.toContain('Maya refunds');
  });

  it('says the same GCash and Maya kept in the CSV as on screen, corrections included', async () => {
    const fix = {
      id: 'c1',
      receiptNo: 'TT-20261107-KY96-2',
      salesperson: 'Test Two',
      at: new Date('2026-11-08T11:00:00+08:00'),
      by: 'Admin',
      reason: 'Paid by GCash',
      totalBefore: 90,
      totalAfter: 105,
      cash: 0,
      items: [],
      ewallet: [
        { method: 'gcash' as const, amount: 20, reference: null },
        { method: 'maya' as const, amount: -5, reference: null },
      ],
    };
    const sales: DrawerSales = {
      ...FIXED,
      returns: [...FIXED.returns, { ...FIXED.returns[0]!, id: 'rm', method: 'maya', refund: 10 }],
      corrections: [fix],
    };
    state.record = OPEN;
    state.entries = [];
    state.sales = sales;
    renderReport('wallets');
    // GCash 90 − 45 + 20; Maya 20 − 10 − 5.
    expect(part('GCash')).toHaveTextContent('Kept₱65.00');
    expect(part('Maya')).toHaveTextContent('Kept₱5.00');
    const csv = drawerCsv(OPEN, [], [], sales);
    expect(csv).toContain('GCash kept ₱65.00');
    expect(csv).toContain('Maya kept ₱5.00');
  });

  it('puts them in the CSV', () => {
    const csv = drawerCsv(OPEN, [], [], FIXED);
    expect(csv).toContain(
      '2026-11-08,,Voided TS-20261108-KY96-3,"Test Special 5 · by Admin · ₱45.00 cash back · ₱45.00 GCash/Maya sent back, ref GCREF01 · Reason: Rang up twice · already left out of the sales above",,-90.00',
    );
    expect(csv).toContain(
      '2026-11-08,,Return TT-20261108-KY96-4,Test Chips × 2 damaged · ₱90.00 cash from the drawer · by Admin · Reason: Spoiled,,-90.00',
    );
    expect(csv).toContain('2026-11-08,,Cash refunds,Out of the drawer,,-90.00');
    expect(csv).toContain(
      '2026-11-08,,Damaged Test Chips,"2 from TT-20261108-KY96-4, written off at cost",,-60.00',
    );
    expect(csv).toContain('2026-11-08,,Expected,So far,,1228.00');
  });

  it('shows nothing extra when nothing was voided or returned', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = SALES;
    const user = await renderShown();
    expect(screen.queryByRole('link', { name: 'Voids and returns' })).toBeNull();
    expect(screen.queryByText('Returns')).toBeNull();
    await see(user, 'Cash in and out');
    expect(screen.queryByText('Cash refunds')).toBeNull();
  });
});

describe('the opening count by denomination (SHIFT-01, Nov 27)', () => {
  it('shows each bill and coin counted at opening, with the reason, in the table and the CSV', () => {
    const counted = {
      ...CLOSED,
      openingCounts: { '1000': 1, '500': 1, '100': 3, '20': 0, '1': 0 },
    };
    expect(movements(counted, [])[0]).toMatchObject({
      type: 'Opened',
      note: 'Counted ₱1,000 × 1, ₱500 × 1, ₱100 × 3 · Ice before opening',
      amount: 1800,
    });
    expect(countsText({ '1': 0 })).toBe('nothing');
  });
});

describe('the day in order (SHIFT-04)', () => {
  it('lists opening, cash in and out, and closing, with signed amounts', () => {
    expect(
      movements(CLOSED, ENTRIES).map((move) => [move.type, move.note, move.by, move.amount]),
    ).toEqual([
      ['Opened', 'Ice before opening', 'Jun', 1800],
      ['Cash out', 'Expense · Ice, 2 sacks', 'Jun', -350],
      ['Cash in', 'Change fund', 'Liza', 500],
      ['Closed', 'Short ₱20.00 · One coin under the tray', 'Maricel', 1930],
    ]);
    expect(expectedFrom(CLOSED, ENTRIES)).toEqual({
      cashIn: 500,
      cashOut: 350,
      cashSales: 0,
      cashRefunds: 0,
      cashCorrections: 0,
      expected: 1950,
    });
  });

  it('says when a drawer was counted later, with the day and time (Nov 18 review)', () => {
    const late = { ...CLOSED, closedAt: new Date('2026-11-02T07:40:00+08:00') };
    expect(movements(late, []).at(-1)).toMatchObject({
      type: 'Closed',
      note: 'Short ₱20.00 · Counted later (Nov 2, 7:40 AM) · One coin under the tray',
    });
    // Days later, in the afternoon: never "the next morning".
    expect(countedLater('2026-11-14', new Date('2026-11-18T13:37:00+08:00'))).toBe(
      'Counted later (Nov 18, 1:37 PM)',
    );
    expect(countedLater('2026-11-01', new Date('2026-11-01T20:06:00+08:00'))).toBeNull();
  });

  it("dates a late count by its own day, notes today's waiting cash, and keeps time order", () => {
    const opened = {
      ...CLOSED,
      businessDate: '2026-11-14',
      openedAt: new Date('2026-11-14T13:39:00+08:00'),
      openingReason: null,
    };
    const close: DrawerEvent = {
      id: 'c9',
      kind: 'closed',
      at: new Date('2026-11-18T13:37:00+08:00'),
      by: 'Test Special 5',
      counted: 1603,
      overShort: 0,
      note: null,
      waitingCash: 45,
    };
    const rows = movements(opened, [], [close]);
    expect(rows.map((m) => m.type)).toEqual(['Opened', 'Closed']);
    expect(rows[1]?.note).toBe(
      'Exact · Counted later (Nov 18, 1:37 PM) · ₱45.00 in cash sales were made Nov 18 before this count',
    );
    const csv = drawerCsv(opened, [], [close]);
    expect(csv).toContain('2026-11-14,1:39 PM,Opened');
    expect(csv).toContain('2026-11-18,1:37 PM,Closed,');
    expect(csv.indexOf('Opened')).toBeLessThan(csv.indexOf(',Closed,'));
  });

  it('marks a drawer nobody counted', () => {
    const notCounted = { ...CLOSED, status: 'not_counted' as const, countedCash: null };
    expect(movements(notCounted, [])[1]).toMatchObject({ type: 'Not counted', amount: null });
  });

  it('downloads as CSV for Excel', () => {
    const csv = drawerCsv(CLOSED, ENTRIES);
    expect(csv.startsWith('﻿Date,Time,Type,Reason / note,By,Amount\r\n')).toBe(true);
    expect(csv).toContain('2026-11-01,10:30 AM,Cash out,"Expense · Ice, 2 sacks",Jun,-350.00');
    expect(csv).toContain(
      '2026-11-01,8:06 PM,Closed,Short ₱20.00 · One coin under the tray,Maricel,1930.00',
    );
    expect(csv).toMatch(
      /2026-11-01,,Expected,,,1950\.00\r\n2026-11-01,,Counted,,,1930\.00\r\n2026-11-01,,Over\/short,Short,,-20\.00\r\n$/,
    );
  });

  it('ends a drawer nobody counted with "Not counted"', () => {
    const notCounted = {
      ...CLOSED,
      status: 'not_counted' as const,
      countedCash: null,
      overShort: null,
      closedByName: null,
    };
    // The By column stays empty: the closing name only opened the next drawer.
    expect(drawerCsv({ ...notCounted, closedByName: 'Test Special 5' }, ENTRIES)).toContain(
      "8:06 PM,Not counted,Closed when Test Special 5 opened Nov 1's drawer,,\r\n",
    );
    expect(drawerCsv(notCounted, ENTRIES)).toMatch(
      /Expected,,,1950\.00\r\n2026-11-01,,Counted,Not counted,,\r\n2026-11-01,,Over\/short,Not counted,,\r\n$/,
    );
  });
});

describe('a drawer that was reopened (SHIFT-04)', () => {
  const REOPENED: DrawerRecord = {
    ...CLOSED,
    status: 'not_counted',
    closedByName: 'Jun',
    closedAt: new Date('2026-11-02T07:50:00+08:00'),
    countedCash: null,
    overShort: null,
    closingNote: null,
  };
  const EVENTS: DrawerEvent[] = [
    {
      id: 'c1',
      kind: 'closed',
      at: new Date('2026-11-01T19:33:00+08:00'),
      by: 'Maricel',
      counted: 1140,
      overShort: -10,
      note: null,
    },
    {
      id: 'r1',
      kind: 'reopened',
      at: new Date('2026-11-01T19:55:00+08:00'),
      by: 'Rosario',
      counted: null,
      overShort: null,
      note: 'test reopen',
    },
  ];

  it('keeps the set-aside count and the reopen with its reason, in time order', () => {
    expect(movements(REOPENED, [], EVENTS).map((m) => [m.type, m.note, m.by, m.amount])).toEqual([
      ['Opened', 'Ice before opening', 'Jun', 1800],
      ['Closed', 'Short ₱10.00', 'Maricel', 1140],
      ['Reopened', 'Reason: test reopen', 'Rosario', null],
      // Jun only opened Nov 2's drawer; nobody counted this one (reviewer, Nov 13).
      ['Not counted', "Closed when Jun opened Nov 2's drawer", '', null],
    ]);
    const csv = drawerCsv(REOPENED, [], EVENTS);
    expect(csv).toContain('2026-11-01,7:33 PM,Closed,Short ₱10.00,Maricel,1140.00');
    expect(csv).toContain('2026-11-01,7:55 PM,Reopened,Reason: test reopen,Rosario,');
  });

  it('lists a recount after the first close, and does not repeat the closing', () => {
    const recount: DrawerEvent = {
      ...EVENTS[0]!,
      id: 'c2',
      at: new Date('2026-11-01T20:10:00+08:00'),
      counted: 1150,
      overShort: 0,
    };
    const closed = { ...REOPENED, status: 'closed' as const, countedCash: 1150, overShort: 0 };
    expect(
      movements(closed, [], [...EVENTS, recount]).map((m) => [m.type, m.note, m.amount]),
    ).toEqual([
      ['Opened', 'Ice before opening', 1800],
      ['Closed', 'Short ₱10.00', 1140],
      ['Reopened', 'Reason: test reopen', null],
      ['Closed', 'Exact', 1150],
    ]);
  });

  it('keeps the earlier result in the headline and the CSV', () => {
    state.record = REOPENED;
    state.entries = [];
    state.events = EVENTS;
    renderReport();
    expect(screen.getByText('Earlier count before the reopen: short ₱10.00')).toBeInTheDocument();
    expect(drawerCsv(REOPENED, [], EVENTS)).toContain(
      '2026-11-01,,Over/short,Not counted · Earlier count before the reopen: short ₱10.00,,\r\n',
    );
  });

  it('reads the last count’s result: over, exact, and nothing without a count', () => {
    const first = EVENTS[0]!;
    expect(earlierCount(REOPENED, [{ ...first, overShort: 25 }])).toBe(
      'Earlier count before the reopen: over ₱25.00',
    );
    expect(earlierCount(REOPENED, [{ ...first, overShort: 0 }])).toBe(
      'Earlier count before the reopen: exact',
    );
    expect(
      earlierCount(REOPENED, [
        { ...first, overShort: -10 },
        { ...first, id: 'c2', overShort: 5 },
      ]),
    ).toBe('Earlier count before the reopen: over ₱5.00');
    expect(earlierCount(REOPENED, [])).toBeNull();
    expect(earlierCount(CLOSED, EVENTS)).toBeNull();
  });

  it('shows the rows, and doesn’t say the drawer was never counted', async () => {
    state.record = REOPENED;
    state.entries = [];
    state.events = EVENTS;
    const user = await renderCash();
    expect(screen.getByText('Reason: test reopen')).toBeInTheDocument();
    expect(screen.getByText('₱1,140.00')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Back to the drawer' }));
    // Said once, big on the card: no notice and no empty Counted line.
    const card = screen.getByRole('region', { name: 'Drawer result' });
    expect(within(card).getAllByText(/counted/i)).toHaveLength(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('Never counted')).toBeNull();
  });
});

describe('utang on the drawer report (CRED-03)', () => {
  const PAID: DrawerSales = {
    ...SALES,
    methods: [...SALES.methods, { method: 'credit', count: 1, amount: 50 }],
    utangCash: 240,
    utangPayments: [
      {
        id: 'u1',
        at: new Date('2026-11-08T10:05:00+08:00'),
        customer: 'Aling Nena',
        method: 'cash',
        amount: 240,
        reference: null,
        by: 'Test Two',
      },
      {
        id: 'u2',
        at: new Date('2026-11-08T11:05:00+08:00'),
        customer: 'Kuya Ben',
        method: 'gcash',
        amount: 100,
        reference: 'GC7730',
        by: 'Test Two',
      },
    ],
  };

  it('adds only the cash to what the drawer should hold', () => {
    const before = expectedFrom(OPEN, [], 318).expected;
    expect(expectedFrom(OPEN, [], 318, 0, 0, PAID.utangCash).expected).toBe(before + 240);
  });

  it('names each payment in the CSV, and the utang sold as not in the drawer', () => {
    const csv = drawerCsv(OPEN, [], [], PAID);
    expect(csv).toContain('Utang paid by Aling Nena');
    expect(csv).toContain('cash, into the drawer');
    expect(csv).toContain('GCash · ref GC7730');
    expect(csv).toContain('not in the drawer');
    expect(drawerCsv(OPEN, [], [], SALES)).not.toContain('Utang');
  });

  // Ritchie's decision of Dec 23, 2026: what the store owed is given back with the Owner's OK.
  const BACK: DrawerSales = {
    ...SALES,
    utangBackCash: 101,
    utangBack: [
      {
        id: 'b1',
        at: new Date('2026-11-08T12:05:00+08:00'),
        customer: 'Ate Joy',
        method: 'cash',
        amount: 101,
        reference: null,
        by: 'Ritchie',
      },
    ],
  };

  it('takes the cash given back out of what the drawer should hold', () => {
    const before = expectedFrom(OPEN, [], 318).expected;
    expect(expectedFrom(OPEN, [], 318, 0, 0, 240, BACK.utangBackCash).expected).toBe(
      before + 240 - 101,
    );
  });

  it('shows the utang cash, each payment and each amount given back on the page', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = {
      ...PAID,
      utangBackCash: BACK.utangBackCash,
      utangBack: BACK.utangBack,
      voids: [{ ...FIXED.voids[0]!, cash: 0, ewallet: 0, credit: 90, customer: 'Aling Nena' }],
    };
    const user = await renderShown();
    // 1,000 + 318 + 240 − 101.
    expect(cashCard()).toHaveTextContent('₱1,457.00');
    await see(user, 'Cash in and out');
    expect(line('Utang paid in cash')).toHaveTextContent('+₱240.00');
    expect(line('Utang money given back')).toHaveTextContent('−₱101.00');
    await see(user, 'Voids and returns');
    expect(screen.getByText('₱90.00 off what Aling Nena owes')).toBeInTheDocument();
    await see(user, 'Utang');
    expect(part('Sold on utang')).toHaveTextContent('Sold on utang₱50.00Not in the drawer');
    const paid = within(screen.getByRole('region', { name: 'Utang paid' }));
    // 240 cash + 100 GCash.
    expect(paid.getByRole('heading', { name: 'Utang paid · 2' }).nextSibling).toHaveTextContent(
      '₱340.00',
    );
    expect(paid.getByText('Aling Nena').closest('li')).toHaveTextContent('₱240.00');
    expect(paid.getByText(/^GCash, ref GC7730/).closest('li')).toHaveTextContent('₱100.00');
    const back = within(screen.getByRole('region', { name: 'Utang money given back' }));
    expect(back.getByText('Ate Joy').closest('li')).toHaveTextContent('−₱101.00');
    expect(back.getByText(/approved by Ritchie$/)).toBeInTheDocument();
  });

  it('gives GCash its own row when it only came in through a correction', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = {
      ...SALES,
      methods: [{ method: 'cash', count: 5, amount: 318 }],
      corrections: [
        {
          id: 'c1',
          receiptNo: 'TT-20261107-KY96-2',
          salesperson: 'Test Two',
          at: new Date('2026-11-08T11:00:00+08:00'),
          by: 'Admin',
          reason: 'One more',
          totalBefore: 20,
          totalAfter: 40,
          cash: 0,
          ewallet: [{ method: 'gcash', amount: 20, reference: 'GC77' }],
          items: [],
        },
      ],
    };
    const user = renderReport();
    await see(user, 'GCash and Maya');
    expect(part('GCash')).toHaveTextContent('Corrections+₱20.00Kept₱20.00');
  });

  it('names the money given back in the CSV, with who approved it', () => {
    const csv = drawerCsv(OPEN, [], [], BACK);
    expect(csv).toContain('Utang money given back to Ate Joy');
    expect(csv).toContain('cash, out of the drawer · approved by Ritchie');
    expect(csv).toContain('-101');
  });
});

const row = (over: Partial<SaleListRow>): SaleListRow => ({
  kind: 'sale',
  id: 's1',
  saleId: 's1',
  at: '2026-11-01T05:18:00.123456+00:00',
  salesperson: 'Ana',
  total: 52,
  status: 'completed',
  methods: ['cash'],
  items: [{ name: 'Chips Classic', unit: 'pack', qty: 1 }],
  lines: 1,
  ...over,
});

describe('the Admin’s Cash drawer (Ritchie, Dec 30, 2026)', () => {
  // The report became this screen: every amount the old page showed for the same drawer is still
  // on it, over its parts. One that goes missing or changes fails here.
  it('shows every amount the report showed', async () => {
    state.sales = { ...FIXED, discounts: 13.2, dealDiscounts: 2, presetDiscounts: 11.2 };
    const user = await renderShown();
    let text = document.body.textContent;
    for (const name of [
      'Sellers',
      'Discounts',
      'Cash in and out',
      'GCash and Maya',
      'Voids and returns',
    ]) {
      await see(user, name);
      text += document.body.textContent;
    }
    const shown = new Set(text.match(/₱[\d,]+\.\d\d/g));
    for (const amount of [
      '500.00',
      '1,800.00',
      '1,930.00',
      '1,950.00',
      '20.00',
      '200.00',
      '318.00',
      '383.00',
      '428.00',
      '45.00',
      '60.00',
      '90.00',
      '11.20',
      '2.00',
      '350.00',
    ])
      expect(shown).toContain(`₱${amount}`);
  });

  it('keeps the expected cash hidden until Show, everywhere, each time it opens', async () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = SALES;
    const page = render(
      <MemoryRouter initialEntries={['/drawer?date=2026-11-08']}>
        <OwnerDrawer />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    const back = () => user.click(screen.getByRole('link', { name: 'Back to the drawer' }));
    expect(document.body).not.toHaveTextContent('1,318.00');
    for (const name of ['Sales', 'Sellers', 'Cash in and out', 'GCash and Maya']) {
      await see(user, name);
      expect(document.body).not.toHaveTextContent('1,318.00');
      expect(screen.queryByText('Should be here')).toBeNull();
    }
    await back();
    await user.click(screen.getByRole('button', { name: 'Show the cash' }));
    expect(cashCard()).toHaveTextContent('₱1,318.00');
    await see(user, 'Cash in and out');
    expect(line('Should be here')).toHaveTextContent('₱1,318.00');
    await back();
    await user.click(screen.getByRole('button', { name: 'Hide the cash' }));
    expect(document.body).not.toHaveTextContent('1,318.00');
    await see(user, 'Cash in and out');
    expect(document.body).not.toHaveTextContent('1,318.00');
    await back();
    await user.click(screen.getByRole('button', { name: 'Show the cash' }));
    page.unmount();
    renderReport();
    expect(document.body).not.toHaveTextContent('1,318.00');
  });

  it('shows a closed day: the result first, then counted, should be here and the note', () => {
    renderReport();
    const result = screen.getByRole('region', { name: 'Drawer result' });
    expect(result).toHaveTextContent(
      'Closed 8:06 PM by MaricelShort ₱20.00Counted₱1,930.00Should be here₱1,950.00Note: One coin under the tray',
    );
    expect(screen.getByRole('button', { name: 'Download CSV' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Cash in' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Close drawer' })).toBeNull();
  });

  it('shows the opening difference with its reason, and every cash in and out with who and why', async () => {
    await renderCash();
    expect(line('Opening cash')).toHaveTextContent(
      '₱1,800.00₱200.00 less than last count: Ice before opening',
    );
    expect(line('Cash out')).toHaveTextContent('−₱350.00Expense, Ice, 2 sacksJun · 10:30 AM');
    expect(line('Cash in')).toHaveTextContent('+₱500.00Change fundLiza · 11:00 AM');
  });

  it('lists each sale with its items and how it was paid, and opens it', () => {
    state.list = {
      hasMore: true,
      rows: [
        row({ id: 'v1', saleId: 'v1', salesperson: 'Carla', total: 75, status: 'voided' }),
        row({ methods: ['cash', 'gcash'] }),
        row({
          kind: 'return',
          id: 'r1',
          saleId: 's9',
          total: 27,
          status: 'returned',
          items: [{ name: 'Sardines', unit: 'pc', qty: 1 }],
        }),
        row({ id: 's2', saleId: 's2', status: 'corrected' }),
        row({
          id: 's3',
          saleId: 's3',
          at: '2026-10-30T02:00:00+00:00',
          methods: ['credit'],
          items: [
            { name: 'Rice', unit: 'kg', qty: 1.25 },
            { name: 'Cola', unit: 'pc', qty: 2 },
            { name: 'Soap', unit: 'pc', qty: 1 },
          ],
          lines: 5,
        }),
      ],
    };
    renderReport('sales');
    const links = within(part('Sales')).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Carla · 1:18 PM1 × Chips Classic₱75.00Voided',
      'Ana · 1:18 PM1 × Chips Classic₱52.00Cash + GCash',
      'Ana · 1:18 PM1 × Sardines−₱27.00Returned',
      'Ana · 1:18 PM1 × Chips Classic₱52.00Corrected',
      // A late sale names its own day.
      'Ana · Oct 30, 10:00 AM1.25 kg Rice2 × Cola1 × Soap+ 2 more₱52.00Utang',
    ]);
    expect(links[2]).toHaveAttribute('href', '/sales/s9');
  });

  it('marks a sale voided since its page was loaded, and asks for more on tap', async () => {
    state.sales = FIXED;
    state.list = { rows: [row({ id: 'v1', saleId: 'v1' })], hasMore: true };
    const user = renderReport('sales');
    expect(screen.getByText('Voided')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(state.loadMore).toHaveBeenCalledOnce();
  });

  it('opens several sales to check as a list, each saying why', async () => {
    const late = SALES.flagged[0]!;
    state.sales = {
      ...SALES,
      flaggedCount: 2,
      flagged: [
        late,
        {
          ...late,
          id: 's7',
          madeAt: new Date('2026-11-01T10:20:00+08:00'),
          syncedAt: new Date('2026-11-01T11:20:00+08:00'),
          flags: ['price_changed'],
          less: 3,
        },
      ],
    } satisfies DrawerSales;
    const user = renderReport();
    expect(screen.getByRole('alert')).toHaveTextContent('2 sales to check');
    await user.click(screen.getByRole('link', { name: 'See the sales to check' }));
    expect(screen.getByRole('link', { name: /old price, ₱3.00 less.*10:20 AM/ })).toHaveAttribute(
      'href',
      '/sales/s7',
    );
  });

  it('a sale opened from a part goes back to that part', async () => {
    state.list = { rows: [row({})], hasMore: false };
    const Back = () => (useLocation().state as { drawerDay: string }).drawerDay;
    render(
      <MemoryRouter initialEntries={[drawerPath('2026-11-01', 'sales')]}>
        <Routes>
          <Route path="/drawer" element={<OwnerDrawer />} />
          <Route path="/sales/:id" element={<Back />} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.setup().click(within(part('Sales')).getByRole('link'));
    // The sale's back arrow goes to `/drawer?date=` and this.
    expect(document.body).toHaveTextContent('2026-11-01&see=sales');
  });

  it('says why a sale needs a look in a few words', () => {
    const sale = { ...SALES.flagged[0]!, flags: ['price_changed' as const] };
    expect(flagWords({ ...sale, less: 3 })).toBe('old price, ₱3.00 less');
    expect(flagWords({ ...sale, less: -3 })).toBe('old price, ₱3.00 more');
    expect(flagWords({ ...sale, less: null })).toBe('old price');
    expect(flagWords({ ...sale, flags: ['late', 'stock_negative'] })).toBe(
      'made on an earlier day, stock below zero',
    );
  });

  it('reopens the latest drawer with a reason', async () => {
    const user = renderReport();
    await user.click(screen.getByRole('button', { name: 'Reopen drawer' }));
    const dialog = within(screen.getByRole('dialog'));
    // Grey until a reason is typed (the Tester, Nov 29, 2026).
    expect(dialog.getByRole('button', { name: 'Reopen drawer' })).toBeDisabled();
    await user.type(dialog.getByLabelText('Reason'), 'A late sale to ring up');
    await user.click(dialog.getByRole('button', { name: 'Reopen drawer' }));
    expect(reopenDrawer).toHaveBeenCalledWith('d1', 'A late sale to ring up');
    expect(await screen.findByText('The drawer is open again.')).toBeInTheDocument();
  });

  it('offers no reopen for an older drawer', () => {
    state.latestId = 'd2';
    renderReport();
    expect(screen.queryByRole('button', { name: 'Reopen drawer' })).toBeNull();
  });

  it('an earlier drawer nobody closed can only be counted', () => {
    state.record = OPEN;
    renderReport();
    expect(screen.getByRole('link', { name: 'Close drawer' })).toHaveAttribute(
      'href',
      '/drawer/count',
    );
    expect(screen.queryByRole('button', { name: 'Cash in' })).toBeNull();
  });

  it.each([
    ['a drawer', CLOSED],
    ['no drawer', null],
  ])('shows Loading, not the day before it, while another day loads (from %s)', (_, record) => {
    state.record = record;
    state.slowDay = '2026-10-28';
    renderReport();
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '2026-10-28' } });
    expect(screen.getByLabelText('Day')).toHaveValue('2026-10-28');
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByText('No drawer was opened on this day.')).toBeNull();
  });

  it('says when no drawer was opened that day', () => {
    state.record = null;
    renderReport();
    expect(screen.getByText('No drawer was opened on this day.')).toBeInTheDocument();
  });

  it('before opening: the blind count, the day to pick, and how many sales wait, never pesos', () => {
    state.record = null;
    state.waiting = 2;
    state.todayOnly = { today: '2026-11-01', session: null, staleOpen: false, stale: null };
    render(
      <MemoryRouter initialEntries={['/drawer']}>
        <OwnerDrawer />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Open drawer' })).toBeInTheDocument();
    expect(screen.getByLabelText('Day')).toBeInTheDocument();
    expect(screen.getByText('2 sales wait for a drawer')).toBeInTheDocument();
    expect(document.body.textContent?.match(/₱[\d,]+\.\d\d/g)).toEqual(['₱0.00']);
  });
});

describe('the sales list keeps its older pages (Free plan egress)', () => {
  const page = (ids: string[], hasMore: boolean): SaleListPage => ({
    rows: ids.map((id) => row({ id })),
    hasMore,
  });
  const ids = (list: SaleListPage) => list.rows.map((each) => each.id).join('');

  it('under a first page loaded again', () => {
    const next = withFirstPage(page(['d', 'c', 'b', 'a'], false), page(['e', 'd', 'c'], true));
    expect(ids(next)).toBe('edcba');
    expect(next.hasMore).toBe(false);
  });

  it('but drops them when the new page no longer reaches them', () => {
    const next = withFirstPage(page(['c', 'b', 'a'], false), page(['g', 'f', 'e'], true));
    expect(ids(next)).toBe('gfe');
    expect(next.hasMore).toBe(true);
  });

  it('and takes a whole short list as it is', () => {
    expect(ids(withFirstPage(null, page(['a'], false)))).toBe('a');
    expect(ids(withFirstPage(page(['b', 'a'], false), page(['c', 'b', 'a'], false)))).toBe('cba');
  });
});
