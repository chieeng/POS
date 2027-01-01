import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession, type SessionUser } from '@/stores/session';
import { manilaDay, toSaleDetail } from './history';
import { planRefund, refundableBy } from './returns';
import { SaleDetailPage } from './SaleDetailPage';

type Json = Record<string, unknown>;

const server = vi.hoisted(() => ({
  details: [] as Json[],
  calls: [] as { fn: string; args: Json }[],
  error: null as string | null,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (fn: string, args: Json) => {
      server.calls.push({ fn, args });
      if (fn === 'credit_customers') {
        return Promise.resolve({
          data: { customers: [{ id: 'nena', name: 'Nena', balance: 25 }] },
          error: null,
        });
      }
      if (fn === 'sale_detail') {
        const detail = server.details.length > 1 ? server.details.shift() : server.details[0];
        return Promise.resolve({ data: detail, error: null });
      }
      if (server.error) {
        return Promise.resolve({ data: null, error: { message: server.error } });
      }
      return Promise.resolve({ data: null, error: null });
    },
  },
}));

const today = manilaDay(new Date());

// 3 chips in a "3 for ₱120" deal and 1.25 kg rice (₱68.75), cash ₱189 (rounded).
const detail = (extra: Json = {}): Json => ({
  id: 's1',
  receiptNo: 'TT-20261120-KY96-1',
  madeAt: `${today}T10:00:00+08:00`,
  syncedAt: `${today}T10:00:00+08:00`,
  salesperson: 'Test Two',
  subtotal: 203.75,
  discountTotal: 15,
  rounding: 0.25,
  total: 189,
  vatRate: null,
  vatAmount: null,
  change: 11,
  status: 'completed',
  flags: [],
  madeOffline: false,
  voidable: 'drawer_closed',
  void: null,
  pendingVoid: null,
  pendingReturn: null,
  returnWindow: { days: 30, late: false },
  roundCash: true,
  refunded: {},
  returns: [],
  lines: [
    {
      lineNo: 1,
      name: 'Test Chips',
      sku: 'CK',
      unit: 'pack',
      qty: 3,
      unitPrice: 45,
      discount: 15,
      discountName: '3 for ₱120',
      lineTotal: 120,
      returnedQty: 0,
      refunded: 0,
    },
    {
      lineNo: 2,
      name: 'Demo Rice',
      sku: 'R',
      unit: 'kg',
      qty: 1.25,
      unitPrice: 55,
      discount: 0,
      discountName: null,
      lineTotal: 68.75,
      returnedQty: 0,
      refunded: 0,
    },
  ],
  payments: [{ method: 'cash', amount: 189, reference: null, accountLabel: null }],
  ...extra,
});

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: role === 'owner' ? 'u1' : 'u2',
      email: 'u@x.co',
      displayName: role === 'owner' ? 'Admin' : 'Test Two',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

function renderSale() {
  render(
    <MemoryRouter initialEntries={['/sales/s1']}>
      <Routes>
        <Route path="/sales/:saleId" element={<SaleDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const calls = (fn: string) => server.calls.filter((call) => call.fn === fn);

beforeEach(() => {
  server.details = [detail()];
  server.calls = [];
  server.error = null;
  signInAs('sales');
});

describe('the refund (POS-10)', () => {
  const sale = toSaleDetail(detail());

  it('is each unit’s share of what the line was paid, deal included', () => {
    expect(planRefund(sale, [{ lineNo: 1, qty: 1, condition: 'stock' }], 'cash')).toEqual({
      refund: 40,
      handed: 40,
      lines: [{ lineNo: 1, refund: 40 }],
    });
  });

  it('the last units get exactly what is left; cash rounds to the peso', () => {
    const after = toSaleDetail(
      detail({
        lines: [
          { ...(detail().lines as Json[])[0], returnedQty: 1, refunded: 40 },
          (detail().lines as Json[])[1],
        ],
      }),
    );
    expect(
      planRefund(
        after,
        [
          { lineNo: 1, qty: 2, condition: 'damaged' },
          { lineNo: 2, qty: 1.25, condition: 'stock' },
        ],
        'cash',
      ),
    ).toEqual({
      refund: 148.75,
      handed: 149,
      lines: [
        { lineNo: 1, refund: 80 },
        { lineNo: 2, refund: 68.75 },
      ],
    });
  });

  it('never more than was paid each way', () => {
    const split = toSaleDetail(
      detail({
        payments: [
          { method: 'cash', amount: 45, reference: null, accountLabel: null },
          { method: 'gcash', amount: 45, reference: 'G1', accountLabel: null },
        ],
        refunded: { gcash: 45 },
      }),
    );
    expect(refundableBy(split)).toEqual([
      { method: 'cash', left: 45 },
      { method: 'gcash', left: 0 },
    ]);
  });
});

// The money that goes back: the big figure beside "Cash back" (the owner, Dec 6, 2026).
const moneyBack = (sheet: ReturnType<typeof within>, label: string) =>
  sheet.getByText(label).parentElement?.nextElementSibling;

/** Taps + on an item's stepper. */
const more = async (
  user: ReturnType<typeof userEvent.setup>,
  sheet: ReturnType<typeof within>,
  name: string,
  times: number,
) => {
  for (let tap = 0; tap < times; tap += 1) {
    await user.click(sheet.getByRole('button', { name: `More ${name.toLowerCase()}` }));
  }
};

describe('returning items', () => {
  it('the big number is the cash handed back, rounded to the peso (Nov 29)', async () => {
    server.details = [detail()];
    const user = renderSale();
    await user.click(await screen.findByRole('button', { name: /Return items/ }));
    const sheet = within(screen.getByRole('dialog'));
    await user.type(sheet.getByRole('textbox', { name: /Demo Rice/ }), '1.25');
    expect(moneyBack(sheet, 'Cash back')).toHaveTextContent('₱69.00');
    expect(sheet.getByText('Rounded from ₱68.75')).toBeInTheDocument();
  });

  it('Sales picks items and where they go, sees the refund, and asks the Admin', async () => {
    server.details = [
      detail(),
      detail({
        pendingReturn: {
          id: 'r1',
          mine: true,
          reason: 'Wrong flavour',
          refund: 40,
          method: 'cash',
        },
      }),
    ];
    const user = renderSale();
    const row = await screen.findByRole('button', { name: /Return items/ });
    expect(row).toHaveTextContent('Up to 30 days after the sale');
    await user.click(row);
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText('Ask to return items')).toBeInTheDocument();
    expect(sheet.getByText('The Admin approves first.')).toBeInTheDocument();

    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(sheet.getByText('Pick at least one item to return.')).toBeInTheDocument();

    // The stepper stops at what is left: 3 (the owner, Dec 6, 2026).
    await more(user, sheet, 'Test Chips', 4);
    expect(sheet.getByRole('spinbutton', { name: 'Test Chips' })).toHaveAttribute(
      'aria-valuenow',
      '3',
    );
    await user.click(sheet.getByRole('button', { name: 'Less test chips' }));
    await user.click(sheet.getByRole('button', { name: 'Less test chips' }));
    // The big number is the cash that goes back (the owner's check of Nov 29).
    expect(moneyBack(sheet, 'Cash back')).toHaveTextContent('₱40.00');
    await user.click(sheet.getByRole('radio', { name: 'Damaged' }));
    await user.type(sheet.getByLabelText('Reason'), 'Wrong flavour');
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));

    expect(calls('request_sale_return')[0]?.args).toMatchObject({
      p_sale_id: 's1',
      p_items: [{ lineNo: 1, qty: 1, condition: 'damaged' }],
      p_refund_method: 'cash',
      p_reason: 'Wrong flavour',
      p_defective: false,
    });
    expect(await screen.findByText(/Return asked/)).toBeInTheDocument();
    // One message, the one with the amount (the Tester, Nov 29, 2026).
    expect(screen.queryByText(/Request sent/)).toBeNull();
  });

  it('a defective or expired item can’t be sent back to stock', async () => {
    const user = renderSale();
    await user.click(await screen.findByRole('button', { name: /Return items/ }));
    const sheet = within(screen.getByRole('dialog'));
    await more(user, sheet, 'Test Chips', 1);
    await user.click(sheet.getByRole('button', { name: 'Expired' }));
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(sheet.getByText('Mark it Damaged, or change the reason.')).toBeInTheDocument();
    expect(calls('request_sale_return')).toHaveLength(0);
    await user.click(sheet.getByRole('radio', { name: 'Damaged' }));
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(calls('request_sale_return')[0]?.args).toMatchObject({
      p_items: [{ lineNo: 1, qty: 1, condition: 'damaged' }],
      p_reason: 'Expired',
    });
  });

  it('off the utang: says when the store ends up owing the customer', async () => {
    server.details = [
      detail({
        customer: { id: 'nena', name: 'Nena' },
        payments: [{ method: 'credit', amount: 120, reference: null, accountLabel: null }],
      }),
    ];
    const user = renderSale();
    await user.click(await screen.findByRole('button', { name: /Return items/ }));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText('no cash moves')).toBeInTheDocument();
    // ₱40.00 comes off the ₱25.00 she owes.
    await more(user, sheet, 'Test Chips', 1);
    expect(await sheet.findByText('the store will owe Nena ₱15.00')).toBeInTheDocument();
  });

  it('past the window, only a defective item, marked so', async () => {
    server.details = [detail({ returnWindow: { days: 30, late: true } })];
    const user = renderSale();
    const row = await screen.findByRole('button', { name: /Return items/ });
    expect(row).toHaveTextContent('Past 30 days: defective items only');
    await user.click(row);
    const sheet = within(screen.getByRole('dialog'));
    await more(user, sheet, 'Test Chips', 1);
    await user.type(sheet.getByLabelText('Reason'), 'Seal broken');
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(sheet.getByText(/Only a defective item can be returned/)).toBeInTheDocument();
    await user.click(sheet.getByRole('checkbox', { name: /The item is defective/ }));
    await user.click(sheet.getByRole('button', { name: 'Send to the Admin' }));
    expect(calls('request_sale_return')[0]?.args).toMatchObject({ p_defective: true });
  });

  it('the Admin returns directly; a GCash refund needs its reference', async () => {
    signInAs('owner');
    server.details = [
      detail({
        payments: [
          { method: 'cash', amount: 89, reference: null, accountLabel: null },
          { method: 'gcash', amount: 100, reference: 'G1', accountLabel: null },
        ],
      }),
    ];
    const user = renderSale();
    await user.click(await screen.findByRole('button', { name: /Return items/ }));
    const sheet = within(screen.getByRole('dialog'));
    await more(user, sheet, 'Test Chips', 2);
    await user.click(sheet.getByRole('radio', { name: 'GCash' }));
    expect(sheet.getByText('you send it back')).toBeInTheDocument();
    expect(sheet.getByText('you send it back').parentElement?.nextElementSibling).toHaveTextContent(
      '₱80.00',
    );
    await user.type(sheet.getByLabelText('Reason'), 'Wrong item');
    await user.click(sheet.getByRole('button', { name: 'Return items' }));
    expect(sheet.getByText('Type the reference of the GCash refund you sent.')).toBeInTheDocument();
    await user.type(sheet.getByLabelText('GCash refund reference'), 'GC888');
    await user.click(sheet.getByRole('button', { name: 'Return items' }));
    expect(calls('return_sale')[0]?.args).toMatchObject({
      p_items: [{ lineNo: 1, qty: 2, condition: 'stock' }],
      p_refund_method: 'gcash',
      p_refund_reference: 'GC888',
    });
  });

  it('while a return waits for the Admin, no void is offered either (review of Nov 21)', async () => {
    server.details = [
      detail({
        voidable: 'ok',
        pendingReturn: {
          id: 'r1',
          mine: true,
          reason: 'Wrong flavour',
          refund: 45,
          method: 'cash',
        },
      }),
    ];
    renderSale();
    expect(await screen.findByText(/Return asked/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Void the sale/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Return items/ })).toBeNull();
  });

  it.each([
    { method: 'cash', roundCash: true, text: /₱101\.00 Cash/ },
    { method: 'cash', roundCash: false, text: /₱100\.80 Cash/ },
    { method: 'gcash', roundCash: true, text: /₱100\.80 GCash/ },
  ])('a waiting return shows the money really given back: $method', async (given) => {
    server.details = [
      detail({
        roundCash: given.roundCash,
        pendingReturn: {
          id: 'r1',
          mine: true,
          reason: 'Wrong flavour',
          refund: 100.8,
          method: given.method,
        },
      }),
    ];
    renderSale();
    expect(
      (await screen.findByText(/Return asked/)).closest('[role=alert], [role=status]') ??
        document.body,
    ).toHaveTextContent(given.text);
  });

  it('after a partial return: the tag, and what is left to refund on each line', async () => {
    server.details = [
      detail({
        refunded: { cash: 40 },
        returns: [
          {
            at: `${today}T11:00:00+08:00`,
            by: 'Admin',
            reason: 'Wrong flavour',
            refund: 40,
            cashRefund: 40,
            method: 'cash',
            refundReference: null,
            defective: false,
            items: [{ name: 'Test Chips', unit: 'pack', qty: 1, condition: 'stock', refund: 40 }],
          },
        ],
        lines: [
          { ...(detail().lines as Json[])[0], returnedQty: 1, refunded: 40 },
          (detail().lines as Json[])[1],
        ],
      }),
    ];
    const user = renderSale();
    expect(await screen.findByText('Part returned')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Return items/ }));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText(/2 left · ₱80.00 of ₱120.00/)).toBeInTheDocument();
    expect(sheet.getByText(/1.25 kg left · ₱68.75 paid/)).toBeInTheDocument();
  });

  it('shows the returns made, and stops offering what is all back', async () => {
    server.details = [
      detail({
        voidable: 'sale_has_returns',
        refunded: { cash: 188.75 },
        returns: [
          {
            at: `${today}T11:00:00+08:00`,
            by: 'Admin',
            reason: 'Spoiled',
            refund: 148.75,
            cashRefund: 149,
            method: 'cash',
            refundReference: null,
            defective: false,
            items: [
              { name: 'Test Chips', unit: 'pack', qty: 2, condition: 'damaged', refund: 80 },
              { name: 'Demo Rice', unit: 'kg', qty: 1.25, condition: 'stock', refund: 68.75 },
            ],
          },
        ],
        lines: (detail().lines as Json[]).map((line) => ({
          ...line,
          returnedQty: line.qty,
          refunded: line.lineTotal,
        })),
      }),
    ];
    renderSale();
    const made = within(await screen.findByRole('region', { name: 'Returns' }));
    expect(made.getByText(/11:00\sAM · Admin · Spoiled/)).toBeInTheDocument();
    expect(made.getByText(/Test Chips × 2 · damaged/).parentElement).toHaveTextContent('₱80.00');
    expect(made.getByText(/Demo Rice × 1.25 kg · back to stock/).parentElement).toHaveTextContent(
      '₱68.75',
    );
    expect(made.getByText('Cash back').parentElement).toHaveTextContent('₱148.75');
    expect(made.getByText('₱149.00 from the drawer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Return items/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Void the sale/ })).toBeNull();
    expect(screen.queryByText(/Something wrong\?/)).toBeNull();
  });

  it('the Admin’s note is hidden when nothing can be done (review of Nov 19)', async () => {
    signInAs('owner');
    server.details = [
      detail({
        refunded: { cash: 189 },
        lines: (detail().lines as Json[]).map((line) => ({ ...line, returnedQty: 0 })),
      }),
    ];
    renderSale();
    expect(await screen.findByRole('button', { name: /Void the sale/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Return items/ })).toBeNull();
    expect(screen.queryByText(/You do these straight away/)).toBeNull();
  });
});
