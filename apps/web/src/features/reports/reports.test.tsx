import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navItems } from '@/components/nav';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { download } from '@/features/catalog/export';
import { itemsCsv, periodsCsv, summaryCsv } from './csv';
import { groupDays, rangeDays, toReport, weekStart } from './data';
import { ReportsPage } from './ReportsPage';
import { SalesTodayCard, TopItemsCard } from './TopItemsCard';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));
vi.mock('@/features/catalog/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/export')>()),
  download: vi.fn(),
}));
vi.mock('@/features/catalog/data', () => ({
  useProducts: () => ({
    data: [
      { id: 'chips', name: 'Chips', unit: 'pack', active: true },
      { id: 'rice', name: 'Rice', unit: 'kg', active: true },
      { id: 'gum', name: 'Gum', unit: 'pc', active: true },
      { id: 'old', name: 'Old item', unit: 'pc', active: false },
    ],
    loading: false,
    error: false,
  }),
}));

/** The same sales as supabase/tests/430_owner_reports.sql: yesterday and today. */
const ROW = {
  from: '2026-12-02',
  to: '2026-12-03',
  totals: { count: 3, sales: 334, discounts: 15, refunds: 85, net: 249 },
  profit: {
    goods: 333.75,
    cost: 237.5,
    linesWithoutCost: 0,
    returnedRefunds: 85,
    returnedCost: 30,
    gross: 41.25,
  },
  byDay: [
    { day: '2026-12-02', count: 1, sales: 90 },
    { day: '2026-12-03', count: 2, sales: 244 },
  ],
  byMethod: [
    { method: 'cash', count: 2, amount: 214 },
    { method: 'gcash', count: 1, amount: 120 },
  ],
  byPerson: [
    { name: 'Test Two', count: 2, sales: 210 },
    { name: 'Test Special 5', count: 1, sales: 124 },
  ],
  items: [
    { productId: 'chips', name: 'Chips', unit: 'pack', qty: 5, amount: 210, cost: 150 },
    { productId: 'rice', name: 'Rice', unit: 'kg', qty: 1.25, amount: 123.75, cost: 87.5 },
  ],
};

/** Every peso amount on the page, signs left out: the old page wrote refunds without one. */
const amounts = (el: Element) => [...new Set(el.textContent?.match(/₱[\d,]+\.\d\d/g))].sort();

const withBranch = (features: BranchSettings['features'], children: React.ReactNode) => (
  <BranchContext.Provider
    value={{ data: [{ id: 'main', features } as BranchSettings], loading: false, error: false }}
  >
    <MemoryRouter>{children}</MemoryRouter>
  </BranchContext.Provider>
);

beforeEach(() => {
  rpc.mockReset();
  rpc.mockImplementation((fn: string) =>
    Promise.resolve({
      data:
        fn === 'owner_report' ? ROW : { products: 3, atCost: 2200, atPrice: 3290, withoutCost: 1 },
      error: null,
    }),
  );
});

describe('reports behind their switch (REP-01 to REP-06, the owner, Dec 3, 2026)', () => {
  it('shows no menu item, no home card and no data while the switch is off', () => {
    expect(navItems('owner', 0).map((i) => i.key)).not.toContain('reports');
    expect(navItems('owner', 0, { reports: true }).map((i) => i.key)).toContain('reports');
    expect(navItems('sales', 0, { reports: true }).map((i) => i.key)).not.toContain('reports');
    const { container } = render(withBranch({}, <TopItemsCard />));
    expect(container).toBeEmptyDOMElement();
    render(withBranch({}, <ReportsPage />));
    expect(screen.getByText(/Reports are off/)).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('shows the totals, methods, people, profit, sellers and stock value', async () => {
    render(withBranch({ reports: true }, <ReportsPage />));
    const totals = within(await screen.findByRole('region', { name: 'Totals' }));
    expect(totals.getByText('₱249.00')).toBeInTheDocument();
    expect(totals.getByText('Gross profit').nextSibling).toHaveTextContent('₱41.25');
    expect(totals.getByText('Number of sales').nextSibling).toHaveTextContent('3');
    const detail = within(screen.getByRole('region', { name: 'Sales and refunds' }));
    expect(detail.getByText('₱334.00')).toBeInTheDocument();
    expect(detail.getByText('−₱85.00')).toBeInTheDocument();
    const methods = within(screen.getByRole('region', { name: 'By method' }));
    expect(methods.getByText('Cash · 2')).toBeInTheDocument();
    expect(methods.getByText('₱214.00')).toBeInTheDocument();
    const profit = within(screen.getByRole('region', { name: 'Profit' }));
    expect(profit.getByText('₱41.25')).toBeInTheDocument();
    const slow = within(screen.getByRole('region', { name: 'Slow sellers' }));
    expect(slow.getAllByText(/sold$/).map((n) => n.textContent)).toEqual([
      '0 pc sold',
      '1.25 kg sold',
      '5 pack sold',
    ]);
    const stock = within(await screen.findByRole('region', { name: 'Stock value' }));
    expect(
      stock.getByRole('heading', { name: 'Stock value, at cost' }).nextSibling,
    ).toHaveTextContent('₱2,200.00');
    expect(rpc).toHaveBeenCalledWith(
      'owner_report',
      expect.objectContaining({ p_from: expect.any(String) }),
    );
  });

  // Round 3 polish (Dec 19): the page was redrawn, so this list is what the old page showed for
  // the same report. An amount that goes missing or changes fails here.
  it('shows the sales on utang beside cash, GCash and Maya', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve({
        data:
          fn === 'owner_report'
            ? { ...ROW, byMethod: [...ROW.byMethod, { method: 'credit', count: 2, amount: 61.5 }] }
            : { products: 3, atCost: 2200, atPrice: 3290, withoutCost: 1 },
        error: null,
      }),
    );
    render(withBranch({ reports: true }, <ReportsPage />));
    const paid = within(await screen.findByRole('region', { name: 'By method' }));
    expect(paid.getByText('Utang · 2').closest('li')).toHaveTextContent('₱61.50');
  });

  it('shows every amount the page showed before the redesign', async () => {
    render(withBranch({ reports: true }, <ReportsPage />));
    await screen.findByRole('region', { name: 'Stock value' });
    expect(amounts(document.body)).toEqual([
      '₱120.00',
      '₱123.75',
      '₱124.00',
      '₱15.00',
      '₱2,200.00',
      '₱210.00',
      '₱214.00',
      '₱237.50',
      '₱244.00',
      '₱249.00',
      '₱3,290.00',
      '₱30.00',
      '₱333.75',
      '₱334.00',
      '₱41.25',
      '₱85.00',
      '₱90.00',
    ]);
  });

  it('shows no raw dates, and leaves out lines that are zero', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve({
        data:
          fn === 'owner_report'
            ? {
                ...ROW,
                totals: { ...ROW.totals, discounts: 0, refunds: 0, net: 334 },
                profit: { ...ROW.profit, returnedRefunds: 0, returnedCost: 0, gross: 96.25 },
              }
            : { products: 3, atCost: 2200, atPrice: 3290, withoutCost: 0 },
        error: null,
      }),
    );
    render(withBranch({ reports: true }, <ReportsPage />));
    await screen.findByRole('region', { name: 'Stock value' });
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(document.body.textContent).not.toMatch(/₱0\.00|Refund|Discounts and deals/);
  });

  it('says only how it was paid when that was one way, unless the amounts differ', async () => {
    const answer = (amount: number) =>
      rpc.mockResolvedValue({
        data: { ...ROW, byMethod: [{ method: 'cash', count: 3, amount }] },
        error: null,
      });
    answer(334);
    const { unmount } = render(withBranch({ reports: true }, <ReportsPage />));
    expect(await screen.findByRole('region', { name: 'By method' })).toHaveTextContent(
      /^How it was paidCash$/,
    );
    unmount();
    answer(334.5);
    render(withBranch({ reports: true }, <ReportsPage />));
    expect(await screen.findByRole('region', { name: 'By method' })).toHaveTextContent('₱334.50');
  });

  it('still shows the refunds of a day with no sales', async () => {
    rpc.mockResolvedValue({
      data: {
        ...ROW,
        totals: { ...ROW.totals, count: 0, sales: 0, discounts: 0, refunds: 85, net: -85 },
      },
      error: null,
    });
    render(withBranch({ reports: true }, <ReportsPage />));
    const detail = within(await screen.findByRole('region', { name: 'Sales and refunds' }));
    expect(detail.getByText('−₱85.00')).toBeInTheDocument();
  });

  it('keeps the stock value when the report itself can’t load', async () => {
    rpc.mockImplementation((fn: string) =>
      Promise.resolve(
        fn === 'owner_report'
          ? { data: null, error: { message: 'range' } }
          : { data: { products: 3, atCost: 2200, atPrice: 3290, withoutCost: 0 }, error: null },
      ),
    );
    render(withBranch({ reports: true }, <ReportsPage />));
    expect(await screen.findByText(/Couldn't load the report/)).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Stock value' })).toBeInTheDocument();
    // One short line that says what to do, also with a day left empty.
    fireEvent.click(screen.getByRole('button', { name: 'Dates' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2020-01-01' } });
    expect(await screen.findByText('Pick at most one year.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    expect(await screen.findByText('Pick both days.')).toBeInTheDocument();
  });

  it('warns on screen when sold items have no cost yet', async () => {
    rpc.mockResolvedValue({
      data: { ...ROW, profit: { ...ROW.profit, linesWithoutCost: 2 } },
      error: null,
    });
    render(withBranch({ reports: true }, <ReportsPage />));
    const totals = within(await screen.findByRole('region', { name: 'Totals' }));
    // By the profit it belongs to.
    expect(totals.getByText('Gross profit').parentElement).toHaveTextContent(
      '2 items have no cost',
    );
  });

  it('puts every file behind one Download button', async () => {
    render(withBranch({ reports: true }, <ReportsPage />));
    await screen.findByRole('region', { name: 'Totals' });
    expect(screen.getAllByRole('button', { name: /CSV/ })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Summary',
      'Sales by day',
      'Sales by week',
      'Sales by month',
      'Items sold',
    ]);
    await userEvent.click(sheet.getByRole('button', { name: 'Sales by day' }));
    expect(vi.mocked(download)).toHaveBeenCalledWith(
      expect.stringMatching(/^report-day-/),
      periodsCsv(groupDays(toReport(ROW).byDay, 'day'), 'day'),
    );
  });

  it('draws the 7 days up to the last day shown, with exact amounts', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-03T10:00:00+08:00') });
    render(withBranch({ reports: true }, <ReportsPage />));
    const chart = within(await screen.findByRole('region', { name: 'Sales, 7 days' }));
    expect(chart.getAllByRole('button')).toHaveLength(7);
    // The card above already has the day's amount: only a tapped bar writes one.
    expect(chart.queryByText(/₱/)).toBeNull();
    fireEvent.click(chart.getByRole('button', { name: 'Wed, Dec 2: ₱90.00, 1 sale' }));
    expect(chart.getByText('₱90.00')).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('lists today’s top items on the Owner home when the switch is on', async () => {
    render(
      withBranch(
        { reports: true },
        <>
          <SalesTodayCard />
          <TopItemsCard />
        </>,
      ),
    );
    const card = within(await screen.findByRole('region', { name: 'Top items today' }));
    expect(card.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Chips5 pack₱210.00',
      'Rice1.25 kg₱123.75',
    ]);
    // Today's sales and how many, the same figures as the Reports page.
    const sales = await screen.findByRole('link', { name: 'Sales today ₱334.00, open reports' });
    expect(sales).toHaveTextContent(/Sales today · \d+ sales?₱334\.00/);
  });
});

describe('days, weeks and months (REP-02)', () => {
  it('works out the ranges', () => {
    expect(rangeDays('today', '2026-12-03')).toEqual({ from: '2026-12-03', to: '2026-12-03' });
    expect(rangeDays('yesterday', '2026-12-03')).toEqual({ from: '2026-12-02', to: '2026-12-02' });
    expect(weekStart('2026-12-03')).toBe('2026-11-30'); // a Thursday; the week starts Monday
    expect(rangeDays('month', '2026-12-03')).toEqual({ from: '2026-12-01', to: '2026-12-03' });
  });

  it('adds days up by week and by month, to the centavo', () => {
    const days = [
      { day: '2026-11-29', count: 1, sales: 0.1 },
      { day: '2026-11-30', count: 2, sales: 0.2 },
      { day: '2026-12-03', count: 1, sales: 10.05 },
    ];
    expect(groupDays(days, 'week')).toEqual([
      { key: '2026-11-23', count: 1, sales: 0.1 },
      { key: '2026-11-30', count: 3, sales: 10.25 },
    ]);
    expect(groupDays(days, 'month')).toEqual([
      { key: '2026-11', count: 3, sales: 0.3 },
      { key: '2026-12', count: 1, sales: 10.05 },
    ]);
  });
});

describe('CSV files (REP-06)', () => {
  const report = toReport(ROW);
  it('writes the summary, periods and items for Excel', () => {
    const summary = summaryCsv(report);
    expect(summary.charCodeAt(0)).toBe(0xfeff);
    expect(summary).toContain('Gross profit,41.25\r\n');
    expect(summary).toContain('GCash,1,120\r\n');
    expect(periodsCsv(groupDays(report.byDay, 'day'), 'day')).toContain('2026-12-03,2,244\r\n');
    expect(itemsCsv(report)).toContain('Rice,kg,1.25,123.75,87.5\r\n');
  });
});
