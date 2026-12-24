import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navItems } from '@/components/nav';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { itemsCsv, periodsCsv, summaryCsv } from './csv';
import { groupDays, rangeDays, toReport, weekStart } from './data';
import { ReportsPage } from './ReportsPage';
import { TopItemsCard } from './TopItemsCard';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));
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
    expect(totals.getByText('₱334.00')).toBeInTheDocument();
    expect(totals.getByText('₱249.00')).toBeInTheDocument();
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
    expect(stock.getByText('₱2,200.00')).toBeInTheDocument();
    expect(rpc).toHaveBeenCalledWith(
      'owner_report',
      expect.objectContaining({ p_from: expect.any(String) }),
    );
  });

  it('lists today’s top items on the Owner home when the switch is on', async () => {
    render(withBranch({ reports: true }, <TopItemsCard />));
    const card = within(await screen.findByRole('region', { name: 'Top items today' }));
    expect(card.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Chips5 pack₱210.00',
      'Rice1.25 kg₱123.75',
    ]);
    // Today's sales and how many, the same figures as the Reports page.
    const sales = screen.getByRole('region', { name: 'Sales today' });
    expect(sales).toHaveTextContent(/Sales today · \d+₱334\.00/);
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
