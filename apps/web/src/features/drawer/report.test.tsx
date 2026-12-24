import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DrawerReportPage } from './DrawerReportPage';
import {
  countedLater,
  countsText,
  drawerCsv,
  earlierCount,
  expectedFrom,
  movements,
  reopenDrawer,
  type DrawerEntryRecord,
  type DrawerEvent,
  type DrawerRecord,
  type DrawerSales,
} from './report';

const state = vi.hoisted(() => ({
  record: null as unknown,
  entries: [] as unknown[],
  events: [] as unknown[],
  latestId: 'd1',
  sales: null as unknown,
  salesError: false,
}));

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('./report', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./report')>()),
  useDrawerDay: () => ({
    data: state.record ? [state.record] : [],
    loading: false,
    error: false,
  }),
  useDrawerEntries: () => ({ data: state.entries, loading: false, error: false }),
  useDrawerEvents: () => ({ data: state.events, loading: false, error: false }),
  useLatestDrawer: () => ({ data: [{ id: state.latestId }], loading: false, error: false }),
  useDrawerSales: () => ({
    data: state.sales ? [state.sales] : [],
    loading: false,
    error: state.salesError,
  }),
  reopenDrawer: vi.fn(() => Promise.resolve()),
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

function renderReport() {
  render(
    <MemoryRouter initialEntries={['/drawer/report?date=2026-11-01']}>
      <DrawerReportPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  state.record = CLOSED;
  state.entries = ENTRIES;
  state.events = [];
  state.latestId = 'd1';
  state.sales = NO_SALES;
  state.salesError = false;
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
      by: 'Owner',
      reason: 'Rang up twice',
    },
  ],
  returns: [
    {
      id: 'r1',
      receiptNo: 'TT-20261108-KY96-4',
      salesperson: 'Test Two',
      at: new Date('2026-11-08T11:00:00+08:00'),
      by: 'Owner',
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
      by: 'Owner',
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

  it('shows sales by method and salesperson, and the late sale to check', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = SALES;
    renderReport();
    // Said once (the owner, Dec 24, 2026: less noise).
    expect(screen.getAllByText('₱1,318.00').length).toBe(1);
    const sales = within(screen.getByRole('region', { name: 'Sales' }));
    for (const [label, value] of [
      ['Cash · 5', '₱318.00'],
      ['GCash · 1', '₱90.00'],
      ['Maya · 1', '₱20.00'],
    ]) {
      expect(sales.getByText(label!).closest('li')).toHaveTextContent(`${label}${value}`);
    }
    expect(sales.getByRole('heading', { name: /^6 sales/ }).nextSibling).toHaveTextContent(
      '₱428.00',
    );
    const people = within(screen.getByRole('region', { name: 'By salesperson' }));
    expect(people.getByText('Test Two · 5 sales').nextSibling).toHaveTextContent('₱383.00');
    expect(people.getByText('Test Special 5 · 1 sale').nextSibling).toHaveTextContent('₱45.00');
    expect(sales.getByRole('heading', { name: 'Sales to check · 1' })).toBeInTheDocument();
    expect(sales.getByText('TT-20261107-KY96-9')).toBeInTheDocument();
    expect(sales.getByText('Late: made on an earlier day')).toBeInTheDocument();
    expect(sales.getByText(/Test Two · Nov 7, 8:15 PM, sent Nov 8, 8:02 AM/)).toBeInTheDocument();
  });

  it('shows no expected figure for an open drawer until its sales load', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = null;
    state.salesError = true;
    renderReport();
    expect(screen.getAllByText('Needs internet').length).toBeGreaterThan(0);
    expect(screen.getByText("Couldn't load the sales. Try again.")).toBeInTheDocument();
    // Not the opening cash alone, which would look like a shortage of every cash sale.
    expect(screen.getByRole('region', { name: 'Drawer result' })).toHaveTextContent(
      'Needs internet',
    );
  });

  it('a closed drawer keeps the server’s expected cash', () => {
    state.sales = null;
    renderReport();
    expect(screen.getAllByText('₱1,950.00').length).toBeGreaterThan(0);
  });

  it('shows Deals and Discount apart, and lists them in the CSV (POS-03; Nov 29)', () => {
    state.record = OPEN;
    state.entries = [];
    const split = { ...SALES, discounts: 13.2, dealDiscounts: 2, presetDiscounts: 11.2 };
    state.sales = split;
    renderReport();
    const sales = within(screen.getByRole('region', { name: 'Sales' }));
    expect(sales.getByText('Deals').nextSibling).toHaveTextContent('−₱2.00');
    expect(sales.getByText('Discount').nextSibling).toHaveTextContent('−₱11.20');
    expect(sales.queryByText('Discounts given')).toBeNull();
    const csv = drawerCsv(OPEN, [], [], split);
    expect(csv).toContain('2026-11-08,,Deals,Package deals,,2.00');
    expect(csv).toContain('2026-11-08,,Discount,Preset discounts,,11.20');
    expect(drawerCsv(OPEN, [], [], SALES)).not.toMatch(/Deals|Discount/);
  });

  it('a report without the split keeps the one total', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = { ...SALES, discounts: 13.5 };
    renderReport();
    const sales = within(screen.getByRole('region', { name: 'Sales' }));
    expect(sales.getByText('Discounts given').nextSibling).toHaveTextContent('−₱13.50');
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
  it('lists each void and return, and the damaged items at cost', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = FIXED;
    renderReport();
    expect(screen.getByText('Cash refunds').nextSibling).toHaveTextContent('−₱90.00');
    expect(screen.getByRole('region', { name: 'Drawer result' })).toHaveTextContent('₱1,228.00');
    const fixes = within(screen.getByRole('region', { name: 'Voids and returns' }));
    expect(fixes.getByRole('heading', { name: 'Voids · 1' })).toBeInTheDocument();
    expect(
      fixes.getByText('₱45.00 cash back · ₱45.00 GCash/Maya sent back, ref GCREF01'),
    ).toBeInTheDocument();
    expect(fixes.getByText('Reason: Rang up twice')).toBeInTheDocument();
    expect(fixes.getByRole('heading', { name: 'Returns · 2' })).toBeInTheDocument();
    expect(fixes.getByText('Test Chips × 2 damaged')).toBeInTheDocument();
    expect(fixes.getByText('₱90.00 cash from the drawer')).toBeInTheDocument();
    expect(fixes.getByText('₱45.00 GCash, ref GCBACK1')).toBeInTheDocument();
    expect(fixes.getByRole('heading', { name: 'Damaged, at cost · 1' })).toBeInTheDocument();
    expect(fixes.getByText('Test Chips × 2').nextSibling).toHaveTextContent('₱60.00');
  });

  it('a correction names the original sale, and only its difference moves the cash (POS-11)', () => {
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
          by: 'Owner',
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
          by: 'Owner',
          reason: 'One more',
          totalBefore: 20,
          totalAfter: 40,
          cash: 0,
          ewallet: [{ method: 'gcash', amount: 20, reference: 'GC77' }],
          items: [],
        },
      ],
    };
    renderReport();
    // 1,000 + 318 − 45.
    expect(screen.getByRole('region', { name: 'Drawer result' })).toHaveTextContent('₱1,273.00');
    expect(screen.getByText('Sale corrections').nextSibling).toHaveTextContent('−₱45.00');
    const list = within(screen.getByRole('region', { name: 'Corrections' }));
    expect(list.getByText('TT-20261107-KY96-2')).toBeInTheDocument();
    expect(list.getByText('Test Chips 3 → 2')).toBeInTheDocument();
    expect(list.getByText('−₱45.00 cash')).toBeInTheDocument();
    expect(list.getByText('+₱20.00 GCash, ref GC77')).toBeInTheDocument();
    expect(list.getByText('₱135.00 → ₱90.00')).toBeInTheDocument();
    expect(screen.getByText('GCash · 1').closest('li')).toHaveTextContent(
      'GCash · 1+₱20.00 from corrections, ₱110.00 kept₱90.00',
    );
    const csv = drawerCsv(OPEN, [], [], state.sales as DrawerSales);
    expect(csv).toContain('Corrected TT-20261107-KY96-2');
    expect(csv).toContain('Cash from corrections');
  });

  it('shows GCash net of refunds, and that voids are already out of the sales (review of Nov 21)', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = FIXED;
    renderReport();
    expect(screen.getByText('GCash · 1').closest('li')).toHaveTextContent(
      'GCash · 1₱45.00 refunded, ₱45.00 kept₱90.00',
    );
    expect(screen.getByText('Already left out of the sales.')).toBeInTheDocument();
    const csv = drawerCsv(OPEN, [], [], FIXED);
    expect(csv).toContain('2026-11-08,,Cash sales,In the drawer; voided sales not counted,,318.00');
    expect(csv).toContain(
      '2026-11-08,,GCash refunds,Sent back by the Owner; GCash kept ₱45.00,,-45.00',
    );
    expect(csv).not.toContain('Maya refunds');
  });

  it('puts them in the CSV', () => {
    const csv = drawerCsv(OPEN, [], [], FIXED);
    expect(csv).toContain(
      '2026-11-08,,Voided TS-20261108-KY96-3,"Test Special 5 · by Owner · ₱45.00 cash back · ₱45.00 GCash/Maya sent back, ref GCREF01 · Reason: Rang up twice · already left out of the sales above",,-90.00',
    );
    expect(csv).toContain(
      '2026-11-08,,Return TT-20261108-KY96-4,Test Chips × 2 damaged · ₱90.00 cash from the drawer · by Owner · Reason: Spoiled,,-90.00',
    );
    expect(csv).toContain('2026-11-08,,Cash refunds,Out of the drawer,,-90.00');
    expect(csv).toContain(
      '2026-11-08,,Damaged Test Chips,"2 from TT-20261108-KY96-4, written off at cost",,-60.00',
    );
    expect(csv).toContain('2026-11-08,,Expected,So far,,1228.00');
  });

  it('shows nothing extra when nothing was voided or returned', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = SALES;
    renderReport();
    expect(screen.queryByRole('region', { name: 'Voids and returns' })).toBeNull();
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

  it('shows the rows, and doesn’t say the drawer was never counted', () => {
    state.record = REOPENED;
    state.entries = [];
    state.events = EVENTS;
    renderReport();
    expect(screen.getByText('Reason: test reopen')).toBeInTheDocument();
    expect(screen.getByText('₱1,140.00')).toBeInTheDocument();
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

  it('shows the utang cash, each payment and each amount given back on the page', () => {
    state.record = OPEN;
    state.entries = [];
    state.sales = {
      ...PAID,
      utangBackCash: BACK.utangBackCash,
      utangBack: BACK.utangBack,
      voids: [{ ...FIXED.voids[0]!, cash: 0, ewallet: 0, credit: 90, customer: 'Aling Nena' }],
    };
    renderReport();
    // 1,000 + 318 + 240 − 101.
    expect(screen.getByRole('region', { name: 'Drawer result' })).toHaveTextContent('₱1,457.00');
    expect(screen.getByText('Utang paid in cash').nextSibling).toHaveTextContent('₱240.00');
    expect(
      screen.getByText('Utang money given back', { selector: 'dt' }).nextSibling,
    ).toHaveTextContent('−₱101.00');
    expect(screen.getByText('Utang · 1').closest('li')).toHaveTextContent('₱50.00');
    expect(screen.getByText('₱90.00 off what Aling Nena owes')).toBeInTheDocument();
    const paid = within(screen.getByRole('region', { name: 'Utang paid' }));
    // The closed row already tells the total: 240 cash + 100 GCash.
    expect(paid.getByRole('heading', { name: 'Utang paid · 2' }).nextSibling).toHaveTextContent(
      '₱340.00',
    );
    expect(paid.getByText('Aling Nena').closest('li')).toHaveTextContent('₱240.00');
    expect(paid.getByText(/^GCash, ref GC7730/).closest('li')).toHaveTextContent('₱100.00');
    const back = within(screen.getByRole('region', { name: 'Utang money given back' }));
    expect(back.getByText('Ate Joy').closest('li')).toHaveTextContent('−₱101.00');
    expect(back.getByText(/approved by Ritchie$/)).toBeInTheDocument();
  });

  it('gives GCash its own row when it only came in through a correction', () => {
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
          by: 'Owner',
          reason: 'One more',
          totalBefore: 20,
          totalAfter: 40,
          cash: 0,
          ewallet: [{ method: 'gcash', amount: 20, reference: 'GC77' }],
          items: [],
        },
      ],
    };
    renderReport();
    expect(screen.getByText('GCash').closest('li')).toHaveTextContent(
      '+₱20.00 from corrections, ₱20.00 kept',
    );
  });

  it('names the money given back in the CSV, with who approved it', () => {
    const csv = drawerCsv(OPEN, [], [], BACK);
    expect(csv).toContain('Utang money given back to Ate Joy');
    expect(csv).toContain('cash, out of the drawer · approved by Ritchie');
    expect(csv).toContain('-101');
  });
});

describe('the Owner’s drawer report', () => {
  // Round 3 polish (Dec 19): the page was redrawn, so this list is what the old page showed for
  // the same drawer. An amount that goes missing or changes fails here.
  it('shows every amount the report showed before the redesign', () => {
    state.sales = { ...FIXED, discounts: 13.2, dealDiscounts: 2, presetDiscounts: 11.2 };
    renderReport();
    const shown = new Set(document.body.textContent?.match(/[−+]?₱[\d,]+\.\d\d/g));
    expect([...shown].sort()).toEqual([
      '+₱500.00',
      '₱1,800.00',
      '₱1,930.00',
      '₱1,950.00',
      '₱20.00',
      '₱200.00',
      '₱318.00',
      '₱383.00',
      '₱428.00',
      '₱45.00',
      '₱500.00',
      '₱60.00',
      '₱90.00',
      '−₱11.20',
      '−₱2.00',
      '−₱20.00',
      '−₱350.00',
      '−₱45.00',
      '−₱90.00',
    ]);
  });

  it('shows the opening difference, expected, counted and the exact shortage', () => {
    renderReport();
    expect(screen.getByRole('heading', { name: 'Drawer report' })).toBeInTheDocument();
    expect(
      screen.getByText('₱200.00 less than the last count: Ice before opening'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('₱1,950.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Short')).toBeInTheDocument();
    expect(screen.getByText('−₱20.00')).toBeInTheDocument();
    expect(screen.queryByText(/later update/)).toBeNull();
    expect(screen.getAllByText('−₱350.00')[0]).toBeInTheDocument();
  });

  it('reopens the latest drawer with a reason', async () => {
    const user = renderReport();
    await user.click(screen.getByRole('button', { name: 'Reopen this drawer' }));
    const dialog = within(screen.getByRole('dialog'));
    // Grey until a reason is typed (the Tester, Nov 29, 2026).
    expect(dialog.getByRole('button', { name: 'Reopen drawer' })).toBeDisabled();
    await user.type(dialog.getByLabelText('Reason'), 'A late sale to ring up');
    await user.click(dialog.getByRole('button', { name: 'Reopen drawer' }));
    expect(reopenDrawer).toHaveBeenCalledWith('d1', 'A late sale to ring up');
  });

  it('offers no reopen for an older drawer, or one still open', () => {
    state.latestId = 'd2';
    renderReport();
    expect(screen.queryByRole('button', { name: 'Reopen this drawer' })).toBeNull();
  });

  it('leaves out the breakdown when every sale was paid one way, unless the amounts differ', () => {
    const one = { ...NO_SALES, count: 3, total: 98 };
    state.sales = { ...one, methods: [{ method: 'cash', count: 3, amount: 98 }] };
    const { unmount } = render(
      <MemoryRouter>
        <DrawerReportPage />
      </MemoryRouter>,
    );
    const region = () => within(screen.getByRole('region', { name: 'Sales' }));
    expect(region().getByRole('heading', { name: '3 sales' })).toBeInTheDocument();
    expect(region().getByText('₱98.00')).toBeInTheDocument();
    expect(region().queryByText('Cash · 3')).toBeNull();
    unmount();
    state.sales = { ...one, methods: [{ method: 'cash', count: 3, amount: 98.5 }] };
    renderReport();
    expect(region().getByText('₱98.50')).toBeInTheDocument();
  });

  it('says when no drawer was opened that day', () => {
    state.record = null;
    renderReport();
    expect(screen.getByText('No drawer was opened on this day.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'CSV' })).toBeDisabled();
  });
});
