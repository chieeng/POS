import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navItems } from '@/components/nav';
import type { RequestContext } from '@/features/approvals/context';
import type { ApprovalRequest } from '@/features/approvals/data';
import { RequestDetails } from '@/features/approvals/RequestDetails';
import { describeAudit } from '@/features/audit/describe';
import { moneyMoves } from '@/features/sales/correction';
import {
  checkout,
  CheckoutError,
  DEFAULT_SETTINGS,
  type Slip,
  type SoldLine,
} from '@/features/sales/checkout';
import { PaymentSheet } from '@/features/sales/PaymentSheet';
import { creditOf, voidAmounts } from '@/features/sales/void';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import type { AuditRecord } from '@/features/users/data';
import { useSession } from '@/stores/session';
import { rpcAnswer, sessionOf } from '@/test/rpc';
import { CustomerPage } from './CustomerPage';
import { CustomersPage } from './CustomersPage';
import {
  agingCsv,
  fullPayment,
  limitWords,
  overBy,
  roomLeft,
  toCustomer,
  utangAllowed,
} from './data';
import { OwedCard } from './OwedCard';

const db = vi.hoisted(() => ({ rpc: vi.fn(), keep: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const query: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'order', 'neq', 'in']) query[name] = () => query;
  query.limit = () => Promise.resolve({ data: [], error: null });
  return {
    env: {},
    supabase: {
      auth: { getSession: () => sessionOf('u1') },
      rpc: (...args: unknown[]) => rpcAnswer(db.rpc(...args)),
      from: () => query,
      channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
      removeChannel: () => undefined,
    },
  };
});
vi.mock('@/features/sales/useCheckoutSettings', async () => {
  const { DEFAULT_SETTINGS: settings } = await vi.importActual<
    typeof import('@/features/sales/checkout')
  >('@/features/sales/checkout');
  return { useCheckoutSettings: () => settings };
});
vi.mock('@/lib/outbox', async (original) => ({
  ...(await original<object>()),
  addToOutbox: db.keep,
}));

const NENA = {
  id: 'nena',
  name: 'Aling Nena Cruz',
  phone: '0917 555 2210',
  address: 'Purok 3',
  creditLimit: 3000,
  balance: 1240,
  active: true,
  aging: { d30: 1000, d60: 240, d90: 0, over: 0 },
  pending: false,
  approved: null,
};
const BEN = {
  ...NENA,
  id: 'ben',
  name: 'Kuya Ben',
  phone: null,
  address: null,
  creditLimit: 100,
  balance: 80,
  aging: { d30: 0, d60: 0, d90: 0, over: 80 },
};
let people: Record<string, unknown>[];
let sale: { data: unknown; error: unknown };
/** Whether the server has the first try: its answer to sale_detail. */
let detail: { data: unknown; error: unknown };
const DROPPED = { data: null, error: { message: 'TypeError: Failed to fetch' } };
const NOT_THERE = { data: null, error: { code: 'P0002', message: 'not_found' } };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  people = [NENA, BEN];
  sale = { data: {}, error: null };
  detail = NOT_THERE;
  db.keep.mockReset();
  db.rpc.mockReset();
  db.rpc.mockImplementation((name: string, params: Record<string, unknown>) => {
    if (name === 'credit_customers') {
      return Promise.resolve({ data: { customers: people }, error: null });
    }
    if (name === 'credit_customer') {
      return Promise.resolve({
        data: {
          customer: people.find((each) => each.id === params.p_id),
          entries: [
            {
              seq: 2,
              at: '2026-12-18T02:00:00Z',
              type: 'payment',
              amount: -500,
              balanceAfter: 1240,
              method: 'gcash',
              reference: 'GC7730',
              by: 'Test Two',
            },
            {
              seq: 1,
              at: '2026-12-17T02:00:00Z',
              type: 'charge',
              amount: 1740,
              balanceAfter: 1740,
              receiptNo: 'TT-20261217-K7-1',
              saleId: null,
              by: 'Test Two',
            },
          ],
          hasMore: false,
        },
        error: null,
      });
    }
    if (name === 'credit_summary') {
      return Promise.resolve({ data: { total: 1320, customers: 2, over90: 80 }, error: null });
    }
    if (name === 'record_credit_payment') {
      return Promise.resolve({
        data: {
          customer: 'Aling Nena Cruz',
          method: params.p_method,
          paid: 240,
          cash: 240,
          before: 1240,
          after: 1000,
          by: 'Test Two',
          at: '2026-12-19T02:00:00Z',
        },
        error: null,
      });
    }
    if (name === 'complete_sale') return Promise.resolve(sale);
    if (name === 'sale_detail') return Promise.resolve(detail);
    return Promise.resolve({ data: 'new-id', error: null });
  });
});

const signIn = (role: 'owner' | 'special_sales' | 'sales') =>
  useSession.setState({
    user: { uid: 'u1', role, branchId: 'main', displayName: 'Test Two', userCode: 'TT' },
  } as never);

const wrap = (credit: boolean, path: string, node: React.ReactNode) => (
  <BranchContext.Provider
    value={{
      data: [{ id: 'main', features: credit ? { credit: true } : {} } as BranchSettings],
      loading: false,
      error: false,
    }}
  >
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/customers/:customerId" element={<CustomerPage />} />
        <Route path="/" element={node} />
      </Routes>
    </MemoryRouter>
  </BranchContext.Provider>
);

const LINES = [
  { product: { id: 'p1', name: 'Chips', unit: 'pc' as const, sellPrice: 45 }, qty: 2 },
];
const sheetPage = (credit: boolean, onDone = vi.fn(), lines: SoldLine[] = LINES) =>
  wrap(
    credit,
    '/',
    <PaymentSheet
      open
      onOpenChange={() => undefined}
      lines={lines}
      settings={DEFAULT_SETTINGS}
      onDone={onDone}
    />,
  );
const sheet = (...args: Parameters<typeof sheetPage>) => render(sheetPage(...args));

describe('with the Utang switch off', () => {
  it('changes nothing: no menu item, no way to pay, no home card, no call', () => {
    signIn('sales');
    for (const role of ['owner', 'special_sales', 'sales'] as const) {
      expect(navItems(role, 0).map((item) => item.key)).not.toContain('customers');
      expect(navItems(role, 0, { credit: true }).map((item) => item.key)).toContain('customers');
    }
    const { unmount } = sheet(false);
    expect(
      screen.getAllByRole<HTMLInputElement>('radio').map((r) => r.labels?.[0]?.textContent),
    ).toEqual(['Cash', 'GCash', 'Maya', 'Split']);
    unmount();
    render(wrap(false, '/', <OwedCard />));
    expect(screen.queryByText('Utang')).toBeNull();
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('says so on the pages, for a bookmark', () => {
    render(wrap(false, '/customers', null));
    expect(screen.getByText(/Utang is off/)).toBeTruthy();
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('the sums', () => {
  const nena = toCustomer(NENA);
  it('what is left, over, and paid in full', () => {
    expect(roomLeft(nena)).toBe(1760);
    expect(overBy(nena, 1760)).toBe(0);
    expect(overBy(nena, 1760.5)).toBe(0.5);
    expect(roomLeft({ balance: -50, creditLimit: 0 })).toBe(50);
    expect(fullPayment(45.5, 'cash')).toBe(46);
    expect(fullPayment(45.49, 'cash')).toBe(45);
    expect(fullPayment(45.49, 'gcash')).toBe(45.49);
  });

  it('says nothing of the limit while the store owes them', () => {
    expect(limitWords({ balance: -200, creditLimit: 500 })).toBeNull();
    expect(limitWords({ balance: 0, creditLimit: 500 })).toBe('₱500.00 left of the ₱500.00 limit');
    expect(limitWords({ balance: 620, creditLimit: 500 })).toBe('₱120.00 over the ₱500.00 limit');
  });

  it('who may go over: the Admin, or staff with an approval big enough', () => {
    const approved = { ...toCustomer(BEN), approved: 90 };
    expect(utangAllowed(toCustomer(BEN), 20, false)).toBe(true);
    expect(utangAllowed(toCustomer(BEN), 90, false)).toBe(false);
    expect(utangAllowed(toCustomer(BEN), 90, true)).toBe(true);
    expect(utangAllowed(approved, 90, false)).toBe(true);
    expect(utangAllowed(approved, 90.01, false)).toBe(false);
    expect(utangAllowed({ ...nena, active: false }, 1, true)).toBe(false);
  });

  it('a void gives back no money for the utang part', () => {
    const mixed = {
      payments: [
        { method: 'cash' as const, amount: 40, reference: null, accountLabel: null },
        { method: 'credit' as const, amount: 50.5, reference: null, accountLabel: null },
      ],
    };
    expect(voidAmounts(mixed)).toEqual({ cash: 40, ewallet: 0 });
    expect(creditOf(mixed)).toBe(50.5);
  });

  it('a correction says who owes more and who owes less', () => {
    const plan = { cashChange: 0, ewallet: [], ewalletBack: 0 };
    const credit = { before: 90, after: 90, customerBefore: 'Nena', customerAfter: 'Ben' };
    expect(moneyMoves({ ...plan, credit: { ...credit, overLimit: 70 } }, false)).toEqual([
      { label: 'Utang', value: '−₱90.00', note: 'Nena owes less' },
      { label: 'Utang', value: '+₱90.00', note: 'Ben owes more, ₱70.00 over the limit' },
    ]);
    expect(
      moneyMoves(
        {
          ...plan,
          cashChange: 90,
          credit: {
            before: 90,
            after: 0,
            customerBefore: 'Nena',
            customerAfter: null,
            overLimit: 0,
          },
        },
        true,
      ),
    ).toEqual([
      { label: 'Drawer', value: '+₱90.00', note: 'today’s expected cash' },
      { label: 'Utang', value: '−₱90.00', note: 'Nena owes less' },
    ]);
  });

  it('the aging CSV has a line per customer and a total', () => {
    const lines = agingCsv([toCustomer(NENA), toCustomer(BEN)], '2026-12-19').split('\r\n');
    expect(lines[2]).toContain('0–30 days');
    expect(lines[3]).toContain('1240');
    expect(lines[5]).toBe('Total,,,1320,1000,240,0,80');
  });
});

describe('customers', () => {
  it('lists who owes, the most first, and marks old utang; staff get no aging report', async () => {
    signIn('sales');
    render(wrap(true, '/customers', null));
    const total = await screen.findByRole('region', { name: 'Owed to the store' });
    expect(total).toHaveTextContent('2 customers₱1,320.00');
    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows[0]).toContain('Aling Nena Cruz');
    expect(rows[1]).toContain('Over 90 days');
    expect(screen.queryByText('How old the utang is')).toBeNull();
    await userEvent.type(screen.getByRole('searchbox'), '2210');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    // Everyone's total is not beside one customer's row.
    expect(screen.queryByText('₱1,320.00')).toBeNull();
  });

  it('only the Admin sets a limit', async () => {
    signIn('sales');
    const { unmount } = render(wrap(true, '/customers', null));
    await userEvent.click(await screen.findByRole('button', { name: 'Add customer' }));
    expect(screen.queryByLabelText('Utang limit (₱)')).toBeNull();
    await userEvent.type(screen.getByLabelText('Name'), 'Mang Rudy');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(db.rpc).toHaveBeenCalledWith(
        'create_customer',
        expect.objectContaining({ p_name: 'Mang Rudy', p_credit_limit: 0 }),
      ),
    );
    unmount();
    signIn('owner');
    render(wrap(true, '/customers', null));
    expect(await screen.findByText('How old the utang is')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Add customer' }));
    expect(screen.getByLabelText('Utang limit (₱)')).toBeTruthy();
  });

  // Today's patterns (Dec 22, 2026): the main button with Cancel under it, the result in the
  // green line, and dates as "Dec 18" (the year only when it isn't this year).
  it('adds a customer with the main button last, then says so in the green line', async () => {
    signIn('sales');
    render(wrap(true, '/customers', null));
    await userEvent.click(await screen.findByRole('button', { name: 'Add customer' }));
    const dialog = within(screen.getByRole('dialog'));
    const save = dialog.getByRole('button', { name: 'Save' });
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    expect(cancel.compareDocumentPosition(save) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.type(dialog.getByLabelText('Name'), 'Mang Rudy');
    await userEvent.click(save);
    const line = (await screen.findByText('Customer added.')).closest('[role="status"]');
    expect(line).not.toBeNull();
  });

  it('the payment sheet has Cancel, and the ledger dates are short', async () => {
    signIn('sales');
    render(wrap(true, '/customers/nena', null));
    expect(await screen.findByText('₱1,760.00 left of the ₱3,000.00 limit')).toBeTruthy();
    const thisYear = new Date()
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
      .slice(0, 4);
    const ledger = screen.getByText('Payment · GCash').closest('li') as HTMLElement;
    expect(ledger.textContent).toMatch(thisYear === '2026' ? /Dec 1\d(?!, 2026)/ : /Dec 1\d, 2026/);
    await userEvent.click(screen.getByRole('button', { name: 'Record a payment' }));
    await userEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows the ledger and takes a cash payment in whole pesos, then the acknowledgment', async () => {
    signIn('sales');
    render(wrap(true, '/customers/nena', null));
    expect(await screen.findByText('₱1,760.00 left of the ₱3,000.00 limit')).toBeTruthy();
    expect(screen.getByText('Payment · GCash')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Record a payment' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Amount'), '240.50');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(within(dialog).getByText(/whole pesos/)).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('Amount'));
    await userEvent.type(within(dialog).getByLabelText('Amount'), '1300');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(within(dialog).getByText(/more than the customer owes/)).toBeTruthy();
    await userEvent.clear(within(dialog).getByLabelText('Amount'));
    await userEvent.type(within(dialog).getByLabelText('Amount'), '240');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText('Payment received')).toBeTruthy();
    expect(screen.getByText('Owes ₱1,000.00')).toBeTruthy();
    expect(screen.getByText('This is not an official receipt')).toBeTruthy();
  });
});

describe('paying by utang', () => {
  it('sends the customer and the exact amount', async () => {
    signIn('sales');
    const done = vi.fn();
    sheet(true, done);
    await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(screen.getByText('Choose the customer.')).toBeTruthy();
    await screen.findByRole('option', { name: 'Aling Nena Cruz' });
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'nena');
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    const [, params] = db.rpc.mock.calls.find(([name]) => name === 'complete_sale')!;
    expect(JSON.stringify(params)).toContain('"payments":[{"method":"credit","amount":90}]');
    expect(JSON.stringify(params)).toContain('"customer_id":"nena"');
    expect(done.mock.calls[0]![0]).toMatchObject({ customer: 'Aling Nena Cruz', change: 0 });
  });

  // The review of Dec 19, 2026 (A1): the price before the discount was asked, and checked.
  it.each(['preset', 'deal'] as const)(
    'with a %s: what is owed, and checked against the limit, is after the discount',
    async (kind) => {
      signIn('sales');
      const done = vi.fn();
      // ₱90.00 less ₱70.00 is ₱20.00, exactly what Kuya Ben has left.
      const discount = { kind, id: 'd1', name: 'Promo', amount: 70 };
      sheet(true, done, [{ ...LINES[0]!, discount }]);
      await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
      await screen.findByRole('option', { name: 'Kuya Ben' });
      await userEvent.selectOptions(screen.getByLabelText('Customer'), 'ben');
      expect(screen.queryByText(/over the limit/)).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
      await waitFor(() => expect(done).toHaveBeenCalled());
      const [, params] = db.rpc.mock.calls.find(([name]) => name === 'complete_sale')!;
      expect(params).toMatchObject({
        p_sale: { total: 20, payments: [{ method: 'credit', amount: 20 }] },
      });
    },
  );

  it('Utang switched off while paying: one line says so, and nothing is sent', async () => {
    signIn('sales');
    const { rerender } = sheet(true);
    await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
    await screen.findByRole('option', { name: 'Kuya Ben' });
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'ben');
    rerender(sheetPage(false));
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(screen.getAllByRole('alert').map((each) => each.textContent)).toEqual([
      'Utang is off. Choose another way to pay.',
    ]);
    expect(db.rpc.mock.calls.some(([name]) => name === 'complete_sale')).toBe(false);
  });

  it('a customer the store owes: only that, no room above the limit', async () => {
    people = [{ ...NENA, creditLimit: 500, balance: -200 }];
    signIn('sales');
    sheet(true);
    await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
    await screen.findByRole('option', { name: 'Aling Nena Cruz' });
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'nena');
    expect(screen.getByText('The store owes ₱200.00')).toBeInTheDocument();
    expect(screen.queryByText(/left of the/)).toBeNull();
  });

  it('over the limit: staff ask the Admin, the Admin may go on', async () => {
    signIn('sales');
    const { unmount } = sheet(true);
    await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
    await screen.findByRole('option', { name: 'Kuya Ben' });
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'ben');
    expect(screen.getByText(/₱70.00 over the limit/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Complete sale' }));
    expect(db.rpc.mock.calls.some(([name]) => name === 'complete_sale')).toBe(false);
    await userEvent.type(screen.getByLabelText('Why allow it?'), 'Pays on Friday');
    people = [NENA, { ...BEN, pending: true }];
    await userEvent.click(screen.getByRole('button', { name: 'Ask the Admin' }));
    expect(await screen.findByText(/Waiting for the Admin/)).toBeTruthy();
    expect(db.rpc).toHaveBeenCalledWith(
      'request_credit_over_limit',
      expect.objectContaining({ p_customer_id: 'ben', p_amount: 90, p_total: 90 }),
    );
    people = [NENA, { ...BEN, approved: 90 }];
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText(/Approved up to ₱90.00/)).toBeTruthy();
    unmount();

    signIn('owner');
    people = [NENA, BEN];
    sheet(true);
    await userEvent.click(screen.getByRole('radio', { name: 'Utang' }));
    await screen.findByRole('option', { name: 'Kuya Ben' });
    await userEvent.selectOptions(screen.getByLabelText('Customer'), 'ben');
    expect(screen.getByText(/over the limit\. You can allow it/)).toBeTruthy();
  });

  it('never waits on the phone: a dropped connection sends the very same sale again', async () => {
    const input = {
      uid: 'u1',
      branchId: 'main',
      userCode: 'TT',
      salesperson: 'Test Two',
      settings: DEFAULT_SETTINGS,
      lines: LINES,
      payments: [
        { method: 'cash' as const, amount: 40 },
        { method: 'credit' as const, amount: 50 },
      ],
      customer: { id: 'nena', name: 'Aling Nena Cruz' },
    };
    await expect(checkout({ ...input, online: false })).rejects.toMatchObject({
      reason: 'connection',
    });
    sale = { data: null, error: { message: 'TypeError: Failed to fetch' } };
    await expect(checkout({ ...input, online: true })).rejects.toBeInstanceOf(CheckoutError);
    sale = { data: {}, error: null };
    const slip = await checkout({ ...input, online: true });
    const sent = db.rpc.mock.calls
      .filter(([name]) => name === 'complete_sale')
      .map(([, params]) => JSON.stringify(params));
    expect(sent).toHaveLength(2);
    expect(sent[0]).toBe(sent[1]);
    expect(slip.customer).toBe('Aling Nena Cruz');
    expect(db.keep).not.toHaveBeenCalled();
    // Once it is in, the same cart is a new sale.
    const next = await checkout({ ...input, online: true });
    expect(next.id).not.toBe(slip.id);
  });
});

// Hand-off's review of Dec 19, 2026: utang got no answer, staff then picked cash, and both could
// be saved.
describe('utang with no answer, then another way to pay', () => {
  const input = {
    uid: 'u1',
    branchId: 'main',
    userCode: 'TT',
    salesperson: 'Test Two',
    settings: DEFAULT_SETTINGS,
    lines: LINES,
    online: true,
  };
  const utang = {
    ...input,
    payments: [{ method: 'credit' as const, amount: 90 }],
    customer: { id: 'nena', name: 'Aling Nena Cruz' },
  };
  const cash = { ...input, payments: [{ method: 'cash' as const, amount: 100 }] };
  const sales = () => db.rpc.mock.calls.filter(([name]) => name === 'complete_sale');

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    sale = DROPPED;
    await expect(checkout(utang)).rejects.toMatchObject({ reason: 'connection' });
    sale = { data: {}, error: null };
  });
  afterEach(() => vi.useRealTimers());
  /** The server may still be busy with the first try, so the app looks again after a while. */
  const after = async <T,>(work: Promise<T>) => {
    const settled = work.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    return settled;
  };

  it('it was saved: no second sale, and the slip is the one of the first try', async () => {
    detail = { data: {}, error: null };
    const { value } = (await after(checkout(cash))) as { value: Slip };
    expect(sales()).toHaveLength(1);
    expect(value).toMatchObject({
      firstTry: true,
      customer: 'Aling Nena Cruz',
      change: 0,
      payments: [{ method: 'credit', amount: 90 }],
    });
    // Settled: the next sale of the same items is a new one.
    await after(checkout(cash));
    expect(sales()).toHaveLength(2);
  });

  it('it never arrived: the cash sale goes on, with its own id', async () => {
    const { value } = (await after(checkout(cash))) as { value: Slip };
    expect(value.payments).toEqual([{ method: 'cash', amount: 90 }]);
    expect(sales()).toHaveLength(2);
    expect(sales()[1]![1].p_sale.id).not.toBe(sales()[0]![1].p_sale.id);
  });

  it('it arrives late, while the app is asking: still only one sale', async () => {
    const work = checkout(cash);
    await vi.advanceTimersByTimeAsync(1_000);
    detail = { data: {}, error: null };
    const { value } = (await after(work)) as { value: Slip };
    expect(value.firstTry).toBe(true);
    expect(sales()).toHaveLength(1);
  });

  it('nobody knows yet: the same items can’t be sold another way, also offline', async () => {
    detail = DROPPED;
    expect(await after(checkout(cash))).toMatchObject({ error: { reason: 'unanswered' } });
    expect(await after(checkout({ ...cash, online: false }))).toMatchObject({
      error: { reason: 'unanswered' },
    });
    expect(sales()).toHaveLength(1);
    expect(db.keep).not.toHaveBeenCalled();
  });

  it('nobody knows yet: the next customer’s sale goes on, and the first try is not forgotten', async () => {
    detail = DROPPED;
    const other = { ...cash, lines: [{ ...LINES[0]!, qty: 1 }] };
    expect(await after(checkout(other))).toHaveProperty('value');
    expect(await after(checkout(cash))).toMatchObject({ error: { reason: 'unanswered' } });
  });

  it('it was saved and the cart has changed: staff are told before anything new is saved', async () => {
    detail = { data: {}, error: null };
    const more = {
      ...cash,
      lines: [{ ...LINES[0]!, qty: 3 }],
      payments: [{ method: 'cash' as const, amount: 135 }],
    };
    expect(await after(checkout(more))).toMatchObject({ error: { reason: 'first_saved' } });
    expect(sales()).toHaveLength(1);
  });
});

describe('around it', () => {
  it('the Admin’s home shows what is owed', async () => {
    render(wrap(true, '/', <OwedCard />));
    expect(await screen.findByText('2 customers owe')).toBeTruthy();
    expect(screen.getByText('₱80.00 over 90 days old')).toBeTruthy();
  });

  it('the audit log says it in plain words', () => {
    const entry = (action: string, before: object, after: object) =>
      describeAudit({ action, before, after, reason: null } as unknown as AuditRecord, 'Nena');
    expect(
      entry(
        'customer.edit',
        { name: 'Nena', creditLimit: 0, active: true },
        { name: 'Nena', creditLimit: 3000, active: true },
      ).change,
    ).toBe('Utang limit: ₱0.00 → ₱3,000.00');
    expect(
      entry(
        'credit.payment',
        {},
        { name: 'Nena', method: 'cash', paid: 240, balanceBefore: 1240, balanceAfter: 1000 },
      ),
    ).toMatchObject({
      what: 'took a utang payment from Nena',
      change: '₱240.00 cash, today’s drawer · owed ₱1,240.00 → ₱1,000.00',
    });
  });
});

describe('the Admin decides on what is owed now, not when staff asked', () => {
  const asked = (status: string) =>
    ({
      id: 'r1',
      type: 'credit_over_limit',
      status,
      targetId: 'ben',
      before: { balance: 0, creditLimit: 100 },
      after: { customer: 'Kuya Ben', amount: 102.5, total: 102.5 },
    }) as unknown as ApprovalRequest;
  const show = (status: string) =>
    render(
      <RequestDetails request={asked(status)} context={{} as RequestContext} outdated={false} />,
    );

  it('waiting: today’s balance and how far over it goes', async () => {
    show('pending');
    expect(await screen.findByText('₱80.00 of the ₱100.00 limit')).toBeInTheDocument();
    expect(screen.getByText('₱82.50 over the limit')).toBeInTheDocument();
  });

  it('decided: as it was when they asked', () => {
    show('approved');
    expect(screen.getByText('₱0.00 of the ₱100.00 limit')).toBeInTheDocument();
    expect(screen.getByText('Owed then')).toBeInTheDocument();
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
