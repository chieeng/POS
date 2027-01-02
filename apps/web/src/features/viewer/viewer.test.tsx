import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compareText, datesText, dayTimesText, nowText } from './data';
import { LiveSalesPage } from './LiveSalesPage';
import { PersonPage } from './PersonPage';
import { StaffPage } from './StaffPage';
import { StockPage } from './StockPage';
import { StorePage } from './StorePage';

const rpc = vi.fn<(fn: string, args: Record<string, unknown>) => Promise<unknown>>();
vi.mock('@/lib/supabase', () => ({
  env: {},
  supabase: { rpc: (fn: string, args: Record<string, unknown>) => rpc(fn, args) },
}));
let online = true;
vi.mock('@/hooks/useOnline', () => ({ useOnline: () => online, useBrowserOnline: () => online }));

const WEEK = [14850, 17300, 19900, 21050, 15200, 16100, 18450].map((sales, i) => ({
  day: `2026-12-${24 + i}`,
  sales,
}));
const DATES = { today: '2026-12-30', from: '2026-12-30', to: '2026-12-30' };
const STORE = {
  ...DATES,
  sales: 18450,
  before: 17200,
  profit: 3690,
  noCost: false,
  days: WEEK,
  drawer: { state: 'short', amount: 20 },
  lowOrOut: 4,
  best: [{ name: 'Rice, 5 kg', amount: 3480 }],
};
const at = (time: string) => `2026-12-30T${time}:00+08:00`;
const ANA = {
  id: 'ana',
  name: 'Ana Cruz',
  state: 'in',
  in: at('07:52'),
  out: null,
  lateMinutes: 0,
  sales: 7250,
  count: 24,
  daysIn: 3,
  late: 1,
  absent: 0,
};
const STAFF = {
  ...DATES,
  here: 2,
  late: 1,
  absent: 1,
  people: [
    ANA,
    {
      ...ANA,
      id: 'ben',
      name: 'Ben Reyes',
      in: at('08:35'),
      lateMinutes: 20,
      sales: 6400,
      count: 1,
    },
    {
      ...ANA,
      id: 'ed',
      name: 'Ed Ramos',
      state: 'absent',
      in: null,
      sales: 0,
      count: 0,
      absent: 1,
    },
  ],
};
const SALES = {
  today: '2026-12-30',
  count: 62,
  more: false,
  stamp: 'a',
  lines: [
    { at: at('16:52'), name: 'Ana Cruz', amount: 345 },
    { at: at('16:36'), name: 'Ben Reyes', amount: -120 },
  ],
};

let answers: Record<string, unknown>;
function open(path: string) {
  const router = createMemoryRouter(
    [
      { path: '/store', element: <StorePage /> },
      { path: '/store/stock', element: <StockPage /> },
      { path: '/live-sales', element: <LiveSalesPage /> },
      { path: '/staff', element: <StaffPage /> },
      { path: '/staff/:id', element: <PersonPage /> },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  online = true;
  answers = { viewer_store: STORE, viewer_staff: STAFF, viewer_sales: SALES };
  rpc.mockReset();
  rpc.mockImplementation((fn) =>
    Promise.resolve(
      fn in answers ? { data: answers[fn], error: null } : { data: null, error: { message: 'no' } },
    ),
  );
});
afterEach(() => vi.useRealTimers());

describe('words', () => {
  it('compares with the same stretch before, or says nothing', () => {
    const view = { today: '2026-12-30', sales: 100 };
    expect(compareText({ ...view, before: 40.5 }, 'today')).toEqual({
      text: '₱59.50 more than last Wed',
      more: true,
    });
    expect(compareText({ ...view, before: 150 }, 'week')).toEqual({
      text: '₱50.00 less than last week',
      more: false,
    });
    expect(compareText({ ...view, before: 100 }, 'month')?.text).toBe('Same as last month');
    expect(compareText({ ...view, before: null }, 'today')).toBeNull();
  });

  it('writes the dates shown', () => {
    expect(datesText(DATES)).toBe('Wed, Dec 30');
    expect(datesText({ from: '2026-12-28', to: '2026-12-30' })).toBe('Dec 28 – 30');
    expect(datesText({ from: '2026-12-28', to: '2027-01-02' })).toBe('Dec 28 – Jan 2');
  });

  it('writes a person’s times', () => {
    const day = { in: at('07:52'), out: at('18:02'), lateMinutes: 0 };
    expect(nowText({ ...day, state: 'in' })).toBe('In 7:52 AM');
    expect(nowText({ ...day, state: 'done' })).toBe('7:52 AM – 6:02 PM');
    expect(nowText({ ...day, state: 'not_in' })).toBe('Not in yet');
    expect(dayTimesText({ ...day, state: 'in' })).toBe('7:52 AM, still in');
    expect(dayTimesText({ ...day, state: 'no_out' })).toBe('7:52 AM, no time out');
    expect(dayTimesText({ ...day, state: 'rest' })).toBe('Rest day');
  });
});

describe('Store', () => {
  it('shows sales, profit, the last 7 days, the drawer, stock and best sellers', async () => {
    open('/store');
    expect(await screen.findByText('₱1,250.00 more than last Wed')).toBeInTheDocument();
    expect(screen.getByText('₱3,690.00')).toBeInTheDocument();
    // Two warnings are one line; See opens them all.
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Drawer short ₱20.00 · 1 more');
    // The warning is at the top only: the card's row has no second word about it.
    expect(screen.queryByText('Cash drawer, yesterday')).toBeNull();
    expect(screen.getByRole('link', { name: 'Stock' })).toHaveAttribute('href', '/store/stock');
    expect(screen.queryByText('Some items have no cost')).toBeNull();
    // The number of sales is on Sales only.
    expect(screen.queryByText(/\d sales/)).toBeNull();
    const chart = within(screen.getByRole('region', { name: 'Last 7 days' }));
    expect(chart.getByText('₱18,450.00')).toBeInTheDocument();
    fireEvent.click(chart.getByRole('button', { name: 'Sun, Dec 27: ₱21,050.00' }));
    expect(chart.getByText('₱21,050.00')).toBeInTheDocument();
  });

  it('opens every warning behind See, with a way to the stock', async () => {
    answers.viewer_store = { ...STORE, noCost: true };
    open('/store');
    expect(await screen.findByText('Drawer short ₱20.00 · 2 more')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'See' }));
    const sheet = within(screen.getByRole('dialog', { name: 'To check' }));
    expect(sheet.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'Cash drawer, yesterdayShort ₱20.00',
      'Stock4 products low or out',
      'ProfitSome items have no cost',
    ]);
    expect(sheet.getByRole('link', { name: /Stock/ })).toHaveAttribute('href', '/store/stock');
  });

  it('one warning alone is said whole, and See goes straight to the stock', async () => {
    answers.viewer_store = { ...STORE, drawer: { state: 'matched', amount: null } };
    open('/store');
    expect(await screen.findByText('4 products low or out')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the stock' })).toHaveAttribute(
      'href',
      '/store/stock',
    );
  });

  it.each([
    [{ state: 'over', amount: 20 }, 'Drawer over ₱20.00 yesterday'],
    [{ state: 'open', amount: null }, "Yesterday's drawer is still open"],
    [{ state: 'not_counted', amount: null }, "Yesterday's drawer not counted"],
    [{ state: 'matched', amount: null }, 'Matched'],
    [{ state: 'none', amount: null }, 'No drawer'],
  ])('says how the drawer ended: %o', async (drawer, words) => {
    answers.viewer_store = { ...STORE, drawer, lowOrOut: 0 };
    open('/store');
    expect(await screen.findByText(words)).toBeInTheDocument();
    const quiet = words === 'Matched' || words === 'No drawer';
    expect(screen.queryAllByText('Cash drawer, yesterday')).toHaveLength(quiet ? 1 : 0);
  });

  it('says when there is nothing, and when the profit misses a cost', async () => {
    answers.viewer_store = {
      ...STORE,
      sales: 0,
      before: null,
      noCost: true,
      lowOrOut: 0,
      drawer: { state: 'matched', amount: null },
      best: [],
      days: WEEK.map((d) => ({ ...d, sales: 0 })),
    };
    open('/store');
    expect(await screen.findByText('No sales yet')).toBeInTheDocument();
    expect(screen.queryByText(/low or out/)).toBeNull();
    expect(screen.getByText('Some items have no cost')).toBeInTheDocument();
    expect(screen.queryByText(/than last/)).toBeNull();
  });

  it('asks for the chosen dates and never shows the last ones under them', async () => {
    open('/store');
    await screen.findByText('Sales today');
    rpc.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(screen.getByRole('radio', { name: 'Month' }));
    expect(rpc).toHaveBeenLastCalledWith('viewer_store', { p_range: 'month' });
    expect(screen.queryByText('₱3,690.00')).toBeNull();
    // The drawer and stock warnings don't depend on the dates: they stay, so nothing jumps.
    expect(screen.getByText('Drawer short ₱20.00 · 1 more')).toBeInTheDocument();
    expect(screen.getByText('Loading…')).toBeInTheDocument();
  });

  it('says in one line that it needs internet', () => {
    online = false;
    open('/store');
    expect(screen.getByText('Connect to the internet to see this.')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('says when it can’t load', async () => {
    answers = {};
    open('/store');
    expect(
      await screen.findByText('Couldn’t load', { normalizer: (t) => t.replace("'", '’') }),
    ).toBeInTheDocument();
  });
});

it('shows no notice when nothing is wrong', async () => {
  answers.viewer_store = { ...STORE, drawer: { state: 'matched', amount: null }, lowOrOut: 0 };
  open('/store');
  await screen.findByText('Matched');
  expect(screen.queryByRole('alert')).toBeNull();
});

describe('Stock', () => {
  it('lists out, then low, and keeps Enough closed', async () => {
    answers.viewer_stock = {
      enough: 96,
      low: 1,
      out: 1,
      lowOrOut: [
        { name: 'Eggs', unit: 'pc', qty: -2, state: 'out' },
        { name: 'Rice', unit: 'pack', qty: 4, state: 'low' },
      ],
      rest: [{ name: 'Soap', unit: 'box', qty: 30 }],
    };
    open('/store/stock');
    expect(await screen.findByText('4 packs')).toBeInTheDocument();
    expect(screen.getByText('-2 pc')).toBeInTheDocument();
    expect(screen.getByText('30 boxes').closest('details')).not.toHaveAttribute('open');
  });
});

describe('Sales', () => {
  it('lists names, times and amounts, a return in red', async () => {
    open('/live-sales');
    expect(await screen.findByText('62 sales today')).toBeInTheDocument();
    expect(screen.getByText('4:52 PM')).toBeInTheDocument();
    expect(screen.getByText('−₱120.00')).toBeInTheDocument();
    expect(screen.getByText('Returned')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('asks every 10 seconds, keeps the list when nothing is new, and stops in the background', async () => {
    vi.useFakeTimers();
    open('/live-sales');
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(rpc).toHaveBeenLastCalledWith('viewer_sales', { p_limit: 50, p_stamp: null });

    answers.viewer_sales = { stamp: 'a' };
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('viewer_sales', { p_limit: 50, p_stamp: 'a' });
    expect(screen.getByText('62 sales today')).toBeInTheDocument();

    answers.viewer_sales = { ...SALES, count: 63, stamp: 'b' };
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(screen.getByText('63 sales today')).toBeInTheDocument();

    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(rpc).toHaveBeenCalledTimes(3);
    hidden.mockRestore();
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it('shows 50 more at a time', async () => {
    answers.viewer_sales = { ...SALES, more: true };
    open('/live-sales');
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(rpc).toHaveBeenLastCalledWith('viewer_sales', { p_limit: 100, p_stamp: null });
    // The list stays while the longer one loads.
    expect(screen.getByText('62 sales today')).toBeInTheDocument();
  });
});

it('Sales with none yet says it once', async () => {
  answers.viewer_sales = { ...SALES, count: 0, lines: [] };
  open('/live-sales');
  expect(await screen.findByText('No sales yet')).toBeInTheDocument();
  expect(screen.queryByText('0 sales today')).toBeNull();
});

describe('Staff', () => {
  it('today: here, late, absent, and each person’s time', async () => {
    open('/staff');
    const ben = within(await screen.findByRole('link', { name: /Ben Reyes/ }));
    expect(ben.getByText('In 8:35 AM')).toBeInTheDocument();
    expect(ben.getByText('Late 20 min')).toBeInTheDocument();
    expect(ben.getByText('1 sale')).toBeInTheDocument();
    expect(screen.getByText('Here')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ed RamosAbsent' })).toBeInTheDocument();
  });

  it('a week: days in, no "Here", and the choice goes with the person', async () => {
    answers.viewer_staff = { ...STAFF, from: '2026-12-28' };
    const router = open('/staff?dates=week');
    const ana = await screen.findByRole('link', { name: /Ana Cruz/ });
    expect(within(ana).getByText('3 days in')).toBeInTheDocument();
    expect(within(ana).getByText('1 late')).toBeInTheDocument();
    expect(within(ana).queryByText(/absent/)).toBeNull();
    expect(screen.queryByText('Here')).toBeNull();
    fireEvent.click(ana);
    expect(router.state.location.search).toBe('?dates=week');
    expect(rpc).toHaveBeenLastCalledWith('viewer_person', { p_user: 'ana', p_range: 'week' });
  });

  it('leaves "days in" out for an Admin, who does not clock in, but not for staff', async () => {
    const admin = { ...ANA, state: 'none', in: null, daysIn: 0, late: 0 };
    answers.viewer_staff = {
      ...STAFF,
      people: [
        { ...admin, id: 'rosa', name: 'Rosa Santos' },
        { ...admin, id: 'ed', name: 'Ed Ramos', state: 'not_in' },
      ],
    };
    const day = { day: '2026-12-30', state: 'none', in: null, out: null, lateMinutes: 0 };
    answers.viewer_person = {
      ...DATES,
      name: 'Rosa Santos',
      sales: 7250,
      daysIn: 0,
      late: 0,
      absent: 0,
      days: [{ ...day, sales: 7250 }],
    };
    open('/staff?dates=week');
    const rosa = await screen.findByRole('link', { name: /Rosa Santos/ });
    expect(within(rosa).queryByText(/days in/)).toBeNull();
    expect(
      within(screen.getByRole('link', { name: /Ed Ramos/ })).getByText('0 days in'),
    ).toBeInTheDocument();
    fireEvent.click(rosa);
    expect(await screen.findByRole('heading', { name: 'Rosa Santos' })).toBeInTheDocument();
    expect(screen.queryByText(/days in/)).toBeNull();
  });

  it('one person today: sales and times in one card, each said once', async () => {
    answers.viewer_person = {
      ...DATES,
      name: 'Ben Reyes',
      sales: 6400,
      daysIn: 1,
      late: 1,
      absent: 0,
      days: [
        {
          day: '2026-12-30',
          state: 'in',
          in: at('08:35'),
          out: null,
          lateMinutes: 20,
          sales: 6400,
        },
      ],
    };
    open('/staff/ben');
    expect(await screen.findByText('8:35 AM, still in')).toBeInTheDocument();
    expect(screen.getByText('Late 20 min')).toBeInTheDocument();
    expect(screen.getAllByText('₱6,400.00')).toHaveLength(1);
  });

  it('shows one person’s days, without a "0 absent"', async () => {
    answers.viewer_person = {
      ...DATES,
      from: '2026-12-28',
      name: 'Ana Cruz',
      sales: 21250,
      daysIn: 3,
      late: 1,
      absent: 0,
      days: [
        { day: '2026-12-30', state: 'in', in: at('07:52'), out: null, lateMinutes: 0, sales: 7250 },
        { day: '2026-12-29', state: 'absent', in: null, out: null, lateMinutes: 0, sales: 0 },
      ],
    };
    open('/staff/ana?dates=week');
    expect(await screen.findByRole('heading', { name: 'Ana Cruz' })).toBeInTheDocument();
    expect(screen.getByText('Sales this week')).toBeInTheDocument();
    expect(screen.getByText('7:52 AM, still in')).toBeInTheDocument();
    expect(screen.queryByText(/0 absent/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/staff?dates=week');
  });
});
