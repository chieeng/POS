import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import { useSession, type SessionUser } from '@/stores/session';
import {
  describeCorrectionError,
  editLines,
  moneyMoves,
  priceEdit,
  toChange,
  type EditLine,
} from './correction';
import { CorrectSalePage } from './CorrectSalePage';
import { toSaleDetail } from './history';
import { SaleDetailPage } from './SaleDetailPage';

type Json = Record<string, unknown>;

const server = vi.hoisted(() => ({
  detail: {} as Json,
  plan: {} as Json,
  calls: [] as { fn: string; args: Json }[],
  errors: {} as Record<string, string>,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (fn: string, args: Json) => {
      server.calls.push({ fn, args });
      if (server.errors[fn]) {
        return Promise.resolve({ data: null, error: { message: server.errors[fn] } });
      }
      const data =
        fn === 'sale_detail'
          ? server.detail
          : fn === 'preview_sale_correction'
            ? server.plan
            : fn === 'correct_sale'
              ? 's2'
              : null;
      return Promise.resolve({ data, error: null });
    },
  },
}));

const product = (id: string, name: string, sellPrice: number, unit = 'pack') => ({
  id,
  name,
  sku: id.toUpperCase(),
  barcode: null,
  unit,
  sellPrice,
  categoryId: null,
  active: true,
  stockQty: 10,
  lowStockLevel: null,
  photoKey: null,
});
vi.mock('@/features/catalog/data', async (original) => ({
  ...(await original<object>()),
  useProducts: () => ({
    data: [
      product('chips', 'Chips', 50),
      product('cola', 'Cola', 40, 'bottle'),
      product('rice', 'Rice', 60, 'kg'),
    ],
    loading: false,
    error: false,
  }),
}));

const PROMO: DiscountRule = {
  id: 'promo',
  name: 'Promo 10%',
  kind: 'percent',
  value: 10,
  appliesTo: 'all',
  categoryIds: [],
  productIds: [],
  active: true,
};
const TRIO: DealRule = {
  id: 'trio',
  name: 'Any 3',
  kind: 'quantity',
  price: 100,
  setSize: 3,
  productIds: ['chips', 'cola'],
  qtys: [],
  active: true,
};
const settings = vi.hoisted(() => ({ discounts: [] as unknown[], deals: [] as unknown[] }));
vi.mock('./useCheckoutSettings', () => ({
  useCheckoutSettings: () => ({
    accounts: [{ id: 'a1', provider: 'gcash', label: 'Store GCash', number: '0917' }],
    discounts: settings.discounts,
    deals: settings.deals,
  }),
}));

const line = (extra: Json = {}): Json => ({
  lineNo: 1,
  productId: 'chips',
  discountId: null,
  dealId: null,
  name: 'Chips',
  sku: 'CHIPS',
  unit: 'pack',
  qty: 2,
  unitPrice: 45,
  discount: 0,
  discountName: null,
  lineTotal: 90,
  ...extra,
});

const detail = (extra: Json = {}): Json => ({
  id: 's1',
  receiptNo: 'TT-20261219-KY96-1',
  madeAt: '2026-12-19T14:00:00+08:00',
  syncedAt: '2026-12-19T14:00:00+08:00',
  salesperson: 'Test Two',
  subtotal: 90,
  discountTotal: 0,
  rounding: 0,
  total: 90,
  change: 10,
  status: 'completed',
  flags: [],
  voidable: 'ok',
  correctable: 'ok',
  lines: [line()],
  payments: [{ method: 'cash', amount: 90, reference: null, accountLabel: null }],
  ...extra,
});

const plan = (extra: Json = {}): Json => ({
  lines: [{ name: 'Chips', unit: 'pack', qty: 3, unitPrice: 45, discount: 0, lineTotal: 135 }],
  payments: [{ method: 'cash', amount: 135, reference: null }],
  subtotal: 135,
  discountTotal: 0,
  total: 135,
  cashChange: 45,
  ewallet: [],
  ewalletBack: 0,
  ...extra,
});

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u1',
      email: 'u@x.co',
      displayName: 'U',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

function show(path = '/sales/s1/correct') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/sales/:saleId" element={<SaleDetailPage />} />
        <Route path="/sales/:saleId/correct" element={<CorrectSalePage />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const calls = (fn: string) => server.calls.filter((call) => call.fn === fn);

beforeEach(() => {
  server.detail = detail();
  server.plan = plan();
  server.calls = [];
  server.errors = {};
  settings.discounts = [];
  settings.deals = [];
  signInAs('sales');
});

describe('what each corrected line takes off', () => {
  const sale = toSaleDetail(
    detail({
      lines: [
        line({ discountId: 'promo', discount: 9, discountName: 'Promo 10%', lineTotal: 81 }),
        line({ lineNo: 2, productId: 'cola', name: 'Cola', qty: 1, unitPrice: 40, lineTotal: 40 }),
      ],
    }),
  );

  it('keeps an untouched discount even when the Admin switched it off since', () => {
    const pricing = priceEdit(sale, editLines(sale), new Map(), [{ ...PROMO, active: false }], []);
    expect(pricing.perLine.get('chips')).toEqual({
      kind: 'preset',
      id: 'promo',
      name: 'Promo 10%',
      amount: 9,
    });
    expect(pricing.discountCents).toBe(900);
  });

  it('works a changed line out again, at the price it was sold at', () => {
    const lines = editLines(sale).map((l) => (l.productId === 'chips' ? { ...l, qty: 3 } : l));
    expect(priceEdit(sale, lines, new Map(), [PROMO], []).perLine.get('chips')?.amount).toBe(13.5);
    expect(priceEdit(sale, lines, new Map(), [{ ...PROMO, active: false }], []).perLine.size).toBe(
      0,
    );
  });

  it('keeps an untouched deal as given, and works it out again once one line changes', () => {
    const dealt = toSaleDetail(
      detail({
        lines: [
          line({ dealId: 'trio', discount: 21, discountName: 'Any 3', lineTotal: 69 }),
          line({
            lineNo: 2,
            productId: 'cola',
            name: 'Cola',
            qty: 1,
            unitPrice: 40,
            dealId: 'trio',
            discount: 9,
            discountName: 'Any 3',
            lineTotal: 31,
          }),
        ],
      }),
    );
    // ₱130 for ₱100: ₱30 off, whatever the deal costs today.
    const dearer = { ...TRIO, price: 120 };
    expect(priceEdit(dealt, editLines(dealt), new Map(), [], [dearer]).discountCents).toBe(3000);
    const changed = editLines(dealt).map((l) => (l.productId === 'cola' ? { ...l, qty: 2 } : l));
    // The dearest three: 45 + 45 + 40 = ₱130, for ₱120.
    expect(priceEdit(dealt, changed, new Map(), [], [dearer]).discountCents).toBe(1000);
    const alone = editLines(dealt).filter((l) => l.productId === 'chips');
    expect(priceEdit(dealt, alone, new Map(), [], [dearer]).discountCents).toBe(0);
  });

  it('sends original lines by number and added ones by product', () => {
    const lines: EditLine[] = [
      ...editLines(sale),
      { productId: 'rice', name: 'Rice', unit: 'kg', price: 60, qty: 1.25 },
    ];
    const pricing = priceEdit(sale, lines, new Map(), [PROMO], []);
    expect(toChange(lines, pricing, { difference: { method: 'cash' } }, 196)).toEqual({
      lines: [
        { lineNo: 1, qty: 2, discountId: 'promo', discount: 9 },
        { lineNo: 2, qty: 1 },
        { productId: 'rice', qty: 1.25 },
      ],
      difference: { method: 'cash' },
      total: 196,
    });
  });
});

describe('the money in words', () => {
  it('collects or gives back, naming today’s drawer', () => {
    expect(moneyMoves({ cashChange: 45, ewallet: [], ewalletBack: 0 }, false)).toEqual([
      { label: 'Collect', value: '₱45.00', note: 'cash, into today’s drawer' },
    ]);
    expect(moneyMoves({ cashChange: -45, ewallet: [], ewalletBack: 0 }, false)).toEqual([
      { label: 'Cash back', value: '₱45.00', note: 'from today’s drawer' },
    ]);
    expect(
      moneyMoves(
        {
          cashChange: 0,
          ewallet: [{ method: 'gcash', amount: -45, reference: null }],
          ewalletBack: 45,
        },
        false,
      ),
    ).toEqual([{ label: 'Refund', value: '₱45.00', note: 'GCash, sent back by the Admin' }]);
  });

  it('a wrong payment method only moves the records: nothing is collected', () => {
    expect(
      moneyMoves(
        {
          cashChange: -90,
          ewallet: [{ method: 'gcash', amount: 90, reference: 'GC55' }],
          ewalletBack: 0,
        },
        true,
      ),
    ).toEqual([
      { label: 'Drawer', value: '−₱90.00', note: 'today’s expected cash' },
      { label: 'GCash', value: '+₱90.00', note: 'ref GC55' },
    ]);
  });

  it('has words for every refusal the server can give', () => {
    const unknown = describeCorrectionError({ message: 'something_else' });
    for (const message of [
      'feature_off',
      'not_found',
      'sale_not_completed',
      'sale_corrected',
      'sale_has_returns',
      'drawer_waiting',
      'correction_window_passed',
      'correction_same',
      'invalid_input',
      'product_inactive',
      'discount_changed',
      'deal_changed',
      'refund_too_large',
      'total_changed',
      'duplicate_reference',
      'refund_reference_required',
      'drawer_not_open',
      'request_pending',
    ]) {
      expect(describeCorrectionError({ message }), message).not.toBe(unknown);
    }
  });
});

describe('Correct this sale (POS-11)', () => {
  it('staff change a quantity, compare, and send it to the Admin with a reason', async () => {
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'More chips' }));
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    const sheet = within(await screen.findByRole('dialog'));
    const changed = within(sheet.getByRole('list', { name: 'What changed' }));
    // Only what is different: the quantity and the total, not the payment.
    expect(changed.getAllByRole('listitem')).toHaveLength(2);
    expect(changed.getByText('Chips').closest('li')).toHaveTextContent('2 → , now 3');
    expect(changed.getByText('Total').closest('li')).toHaveTextContent('₱90.00 → , now ₱135.00');
    expect(sheet.getByText('Collect').closest('li')).toHaveTextContent('₱45.00');
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(sheet.getByRole('alert')).toHaveTextContent('Say what was wrong.');
    await user.type(sheet.getByLabelText('What was wrong'), ' Sold 3, not 2 ');
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    await waitFor(() => expect(calls('request_sale_correction')).toHaveLength(1));
    expect(calls('request_sale_correction')[0]!.args).toMatchObject({
      p_sale_id: 's1',
      p_reason: 'Sold 3, not 2',
      p_change: {
        lines: [{ lineNo: 1, qty: 3 }],
        difference: { method: 'cash' },
        total: 135,
      },
    });
    expect(calls('correct_sale')).toHaveLength(0);
    expect(await screen.findByRole('button', { name: /Correct this sale/ })).toBeVisible();
  });

  // Today's patterns (Dec 22, 2026): Cancel under the main button, and the result in the green
  // line on the sale's page.
  it('the sheet has Cancel, and the sale’s page says the request was sent', async () => {
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'More chips' }));
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    let sheet = within(await screen.findByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    sheet = within(await screen.findByRole('dialog'));
    await user.type(sheet.getByLabelText('What was wrong'), 'Sold 3');
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    const line = (await screen.findByText(/Request sent\. The Admin will decide/)).closest(
      '[role="status"]',
    );
    expect(line).not.toBeNull();
  });

  it('adds an item at today’s price and takes one off', async () => {
    const user = show();
    await user.type(await screen.findByLabelText('Add an item'), 'cola');
    await user.click(within(screen.getByRole('list', { name: 'Found' })).getByRole('button'));
    expect(screen.getByText(/₱40.00 each · today’s price/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take off Chips' }));
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    await waitFor(() => expect(calls('preview_sale_correction')).toHaveLength(1));
    expect(calls('preview_sale_correction')[0]!.args.p_change).toEqual({
      lines: [{ productId: 'cola', qty: 1 }],
      difference: { method: 'cash' },
    });
  });

  it('an item taken off by mistake comes back as it was sold, not at today’s price', async () => {
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'Take off Chips' }));
    await user.type(screen.getByLabelText('Add an item'), 'chips');
    await user.click(within(screen.getByRole('list', { name: 'Found' })).getByRole('button'));
    expect(screen.getByText('₱45.00 each')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    await waitFor(() => expect(calls('preview_sale_correction')).toHaveLength(1));
    expect(calls('preview_sale_correction')[0]!.args.p_change).toMatchObject({
      lines: [{ lineNo: 1, qty: 2 }],
    });
  });

  it('a weighed item added again starts over, whatever was typed before', async () => {
    const user = show();
    const add = async () => {
      await user.type(await screen.findByLabelText('Add an item'), 'rice');
      await user.click(within(screen.getByRole('list', { name: 'Found' })).getByRole('button'));
    };
    await add();
    await user.clear(screen.getByLabelText('Rice: kg'));
    await user.type(screen.getByLabelText('Rice: kg'), '2.5');
    await user.click(screen.getByRole('button', { name: 'Take off Rice' }));
    await add();
    expect(screen.getByLabelText('Rice: kg')).toHaveValue('1');
  });

  it('can’t be sent with nothing left on it', async () => {
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'Take off Chips' }));
    expect(screen.getByText(/Void or return the sale instead/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check it' })).toBeDisabled();
  });

  it('a wrong payment method: the whole sale, with the typed reference', async () => {
    server.plan = plan({
      lines: [{ name: 'Chips', unit: 'pack', qty: 2, unitPrice: 45, discount: 0, lineTotal: 90 }],
      payments: [{ method: 'gcash', amount: 90, reference: 'GC5501' }],
      total: 90,
      cashChange: -90,
      ewallet: [{ method: 'gcash', amount: 90, reference: 'GC5501' }],
    });
    const user = show();
    await user.selectOptions(await screen.findByLabelText('How it was paid'), 'gcash');
    await user.type(screen.getByLabelText(/GCash reference no/), 'GC5501');
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    const sheet = within(await screen.findByRole('dialog'));
    expect(calls('preview_sale_correction')[0]!.args.p_change).toEqual({
      lines: [{ lineNo: 1, qty: 2 }],
      paid: { method: 'gcash', reference: 'GC5501', accountId: 'a1' },
    });
    const money = within(sheet.getByRole('list', { name: 'Money' }));
    expect(money.getByText('Drawer').closest('li')).toHaveTextContent('−₱90.00');
    expect(sheet.queryByText('Cash back')).toBeNull();
    expect(sheet.queryByText(/Wait for the Admin/)).toBeNull();
  });

  it('the Admin corrects directly, with the reference of a GCash refund', async () => {
    signInAs('owner');
    server.detail = detail({
      payments: [{ method: 'gcash', amount: 90, reference: 'GC1', accountLabel: null }],
    });
    server.plan = plan({
      total: 45,
      cashChange: 0,
      ewallet: [{ method: 'gcash', amount: -45, reference: null }],
      ewalletBack: 45,
    });
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'Less chips' }));
    // Paid one way, so there is nothing to choose: the total card says it.
    expect(screen.getByText('Give back by GCash').nextSibling).toHaveTextContent('₱45.00');
    expect(screen.queryByRole('radiogroup', { name: 'Give back by' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check it' }));
    const sheet = within(await screen.findByRole('dialog'));
    await user.type(sheet.getByLabelText('What was wrong'), 'One only');
    await user.type(sheet.getByLabelText('GCash refund reference'), 'BACK1234');
    await user.click(sheet.getByRole('button', { name: 'Correct the sale' }));
    await waitFor(() => expect(calls('correct_sale')).toHaveLength(1));
    expect(calls('correct_sale')[0]!.args).toMatchObject({
      p_reason: 'One only',
      p_refund_reference: 'BACK1234',
    });
    expect(calls('request_sale_correction')).toHaveLength(0);
    expect(await screen.findByText('Sale corrected.')).toBeVisible();
  });

  it('the discount list opens only when asked for, and closes once picked', async () => {
    settings.discounts = [PROMO];
    const user = show();
    const link = await screen.findByRole('button', { name: 'Add discount, Chips' });
    expect(screen.queryByLabelText('Discount on Chips')).toBeNull();
    await user.click(link);
    await user.selectOptions(screen.getByLabelText('Discount on Chips'), 'promo');
    expect(screen.queryByLabelText('Discount on Chips')).toBeNull();
    expect(screen.getByRole('button', { name: 'Change discount, Chips' })).toBeInTheDocument();
    expect(screen.getByText('Promo 10% −₱9.00')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'New total' })).toHaveTextContent('₱81.00');
  });

  it('shows why the server refused, and keeps the work', async () => {
    server.errors = { preview_sale_correction: 'correction_same' };
    const user = show();
    await user.click(await screen.findByRole('button', { name: 'Check it' }));
    expect(await screen.findByText(/Nothing changed yet/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'More chips' })).toBeInTheDocument();
  });

  it('with the switch off there is no form, even by address', async () => {
    server.detail = detail({ correctable: 'feature_off' });
    show();
    expect(await screen.findByText(/Corrections are off/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check it' })).toBeNull();
  });
});

describe('the sale’s page', () => {
  it('offers the correction only when the server allows it', async () => {
    show('/sales/s1');
    expect(await screen.findByRole('button', { name: /Correct this sale/ })).toBeEnabled();
  });

  it('with the switch off nothing about corrections shows', async () => {
    server.detail = detail({ correctable: 'feature_off' });
    show('/sales/s1');
    expect(await screen.findByRole('button', { name: /Void the sale/ })).toBeInTheDocument();
    expect(screen.queryByText(/correct/i)).toBeNull();
  });

  it('links the original and the corrected sale both ways', async () => {
    const link = {
      id: 's2',
      receiptNo: 'TT-20261219-KY96-1-C',
      at: '2026-12-19T15:00:00+08:00',
      by: 'Admin',
      reason: 'Sold 3',
    };
    server.detail = detail({
      status: 'corrected',
      correctable: 'sale_corrected',
      correctedTo: link,
    });
    show('/sales/s1');
    expect(await screen.findByRole('link', { name: 'See the corrected sale' })).toHaveAttribute(
      'href',
      '/sales/s2',
    );
    expect(screen.queryByRole('button', { name: /Void the sale/ })).toBeNull();
  });

  it('a corrected copy can’t be voided; it can be returned', async () => {
    server.detail = detail({
      voidable: 'sale_is_correction',
      correctable: 'sale_corrected',
      correctionOf: {
        id: 's0',
        receiptNo: 'TT-1',
        at: '2026-12-19T15:00:00+08:00',
        by: 'Admin',
        reason: 'x',
      },
    });
    show('/sales/s1');
    expect(await screen.findByRole('link', { name: 'See the original' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Void the sale/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Return/ })).toBeInTheDocument();
  });

  it('one request at a time: a waiting correction hides the other actions', async () => {
    server.detail = detail({ pendingCorrection: { id: 'r1', mine: true, reason: 'x' } });
    show('/sales/s1');
    expect(await screen.findByText('Correction asked.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Void the sale|Return|Correct/ })).toBeNull();
  });

  it('shows Deals and Discount on their own lines', async () => {
    server.detail = detail({
      discountTotal: 14,
      lines: [
        line({ dealId: 'trio', discount: 10, discountName: 'Any 3' }),
        line({ lineNo: 2, productId: 'cola', name: 'Cola', discountId: 'promo', discount: 4 }),
      ],
    });
    show('/sales/s1');
    expect((await screen.findByText('Deals')).parentElement).toHaveTextContent('−₱10.00');
    expect(screen.getByText('Discount').parentElement).toHaveTextContent('−₱4.00');
  });
});

describe('the audit log', () => {
  it('says what changed and where the money went', () => {
    const said = describeAudit(
      {
        id: '1',
        action: 'sale.correct',
        before: null,
        after: {
          receiptNo: 'TT-1',
          salesperson: 'Test Two',
          totalBefore: 90,
          totalAfter: 135,
          cash: 45,
          ewallet: [],
          items: [{ name: 'Chips', unit: 'pack', from: 2, to: 3 }],
          requestId: 'r1',
        },
        reason: 'Sold 3',
      } as never,
      {} as never,
    );
    expect(said.what).toBe('corrected sale TT-1 by Test Two');
    expect(said.change).toBe(
      '₱90.00 → ₱135.00 · Chips 2 → 3 · +₱45.00 cash, today’s drawer · approved request · Reason: Sold 3',
    );
  });
});
