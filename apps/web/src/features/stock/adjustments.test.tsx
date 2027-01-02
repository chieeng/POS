import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { ApprovalRequest } from '@/features/approvals/data';
import { RequestDetails } from '@/features/approvals/RequestDetails';
import type { RequestContext } from '@/features/approvals/context';
import { describeAudit } from '@/features/audit/describe';
import type { Product, Supplier } from '@/features/catalog/data';
import type { AuditRecord } from '@/features/users/data';
import { useSession, type SessionUser } from '@/stores/session';
import { AdjustStockPanel } from './AdjustStockPanel';
import { CorrectionPanel } from './CorrectionPanel';
import {
  adjustStock,
  correctStockIn,
  describeStockError,
  requestStockAdjustment,
  requestStockInCorrection,
  type StockReceipt,
} from './data';
import { StockInListPage } from './StockInListPage';
import { StockReceiptPage } from './StockReceiptPage';

const state = vi.hoisted(() => ({
  requests: [] as ApprovalRequest[],
  receipts: [] as StockReceipt[],
  products: [] as Product[],
  suppliers: [] as Supplier[],
}));

vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
vi.mock('@/features/approvals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/approvals/data')>()),
  useApprovalRequests: () => ({ data: state.requests, loading: false, error: false }),
  withdrawRequest: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({ data: state.products, loading: false, error: false }),
  useSuppliers: () => ({ data: state.suppliers, loading: false, error: false }),
}));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  useStockReceipt: () => ({ data: state.receipts, loading: false, error: false }),
  useStockReceipts: () => ({ data: state.receipts, loading: false, error: false }),
  adjustStock: vi.fn(),
  requestStockAdjustment: vi.fn(),
  correctStockIn: vi.fn(),
  requestStockInCorrection: vi.fn(),
}));

const CHIPS: Product = {
  id: 'p1',
  sku: 'CK-12',
  name: 'Chips Classic',
  categoryId: 'c1',
  unit: 'pack',
  sellPrice: 45,
  stockQty: 10,
  reorderLevel: 0,
  active: true,
  photoKey: null,
};

const RECEIPT: StockReceipt = {
  id: 'r1',
  supplierId: 's1',
  reference: 'DR 30',
  receivedByName: 'Maria',
  createdAt: new Date('2026-10-22T10:00:00+08:00'),
  lines: [{ lineNo: 1, productId: 'p1', qty: 10, unitCost: 30 }],
  correctsReceiptId: null,
  isDeletion: false,
  correctedByName: null,
};

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u1',
      email: 'u@x.co',
      displayName: 'User',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(adjustStock).mockResolvedValue(undefined);
  vi.mocked(requestStockAdjustment).mockResolvedValue('q1');
  vi.mocked(correctStockIn).mockResolvedValue('r2');
  vi.mocked(requestStockInCorrection).mockResolvedValue('q2');
  state.requests = [];
  state.receipts = [RECEIPT];
  state.products = [CHIPS];
  state.suppliers = [
    {
      id: 's1',
      name: 'ABC Trading',
      contactPerson: null,
      phone: null,
      address: null,
      active: true,
    },
    { id: 's2', name: 'XYZ Foods', contactPerson: null, phone: null, address: null, active: true },
  ];
  signInAs('owner');
});

const panel = (isOwner: boolean) => {
  render(
    <MemoryRouter>
      <AdjustStockPanel product={CHIPS} isOwner={isOwner} />
    </MemoryRouter>,
  );
  return userEvent.setup();
};

describe('Adjust stock (INV-04)', () => {
  test('the Admin writes off damaged stock directly', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Damage' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '2');
    await user.type(screen.getByLabelText('Note (optional)'), 'Crushed in delivery');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(adjustStock).toHaveBeenCalledWith('p1', 'damage', -2, 'Crushed in delivery');
    expect(await screen.findByText('Stock adjusted: −2 pack.')).toBeInTheDocument();
  });

  // The owner's decision of Dec 20, 2026: the direction first, then only the reasons that fit.
  test('direction first; each direction offers only the reasons that fit', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    const why = () =>
      within(screen.getByRole('radiogroup', { name: 'Why' }))
        .getAllByRole('radio')
        .map((radio) => radio.closest('label')?.textContent);
    expect(why()).toEqual(['Damage', 'Loss', 'Expiry', 'Store use', 'Other']);
    await user.click(screen.getByRole('radio', { name: 'Add' }));
    expect(why()).toEqual(['Found', 'Other']);
    await user.click(screen.getByRole('radio', { name: 'Found' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '3');
    await user.type(screen.getByLabelText('Note (optional)'), 'Behind the shelf');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(adjustStock).toHaveBeenCalledWith('p1', 'found', 3, 'Behind the shelf');
  });

  test('changing the direction clears a reason that no longer fits, and keeps Other', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Store use' }));
    await user.click(screen.getByRole('radio', { name: 'Add' }));
    expect(screen.queryByRole('radio', { name: 'Store use' })).toBeNull();
    expect(screen.getByRole('radio', { name: 'Found' })).not.toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    await user.click(screen.getByRole('radio', { name: 'Take out' }));
    expect(screen.getByRole('radio', { name: 'Other' })).toBeChecked();
  });

  // The owner's request of Dec 20, 2026 (point 3): the form opens as a bottom sheet over the
  // page, which keeps its shape; closing returns to the same place.
  test('opens as a sheet over the page, and Cancel closes it', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    const sheet = screen.getByRole('dialog', { name: 'Adjust stock' });
    expect(sheet).toContainElement(screen.getByRole('radiogroup', { name: 'Why' }));
    // The page's own button stays where it was, behind the sheet.
    expect(screen.getByRole('button', { name: 'Adjust stock', hidden: true })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Adjust stock' })).toBeVisible();
  });

  test('a saved adjustment closes the sheet', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Damage' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '1');
    await user.type(screen.getByLabelText('Note (optional)'), 'Crushed');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByText('Stock adjusted: −1 pack.')).toBeInTheDocument();
  });

  test('Special Sales gets the same sheet, titled for a request', async () => {
    signInAs('special_sales');
    const user = panel(false);
    await user.click(screen.getByRole('button', { name: 'Ask to adjust stock' }));
    expect(screen.getByRole('dialog', { name: 'Ask to adjust stock' })).toBeInTheDocument();
    expect(screen.getByText(/Nothing changes until the Admin approves/)).toBeInTheDocument();
  });

  // Hand-off's test of #237, Dec 22, 2026: the request's live row replaced the panel with the
  // waiting block, and "Request sent" went with it after 0.2 s.
  test('"Request sent" stays after the waiting request shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      signInAs('special_sales');
      const view = render(
        <MemoryRouter>
          <AdjustStockPanel product={CHIPS} isOwner={false} />
        </MemoryRouter>,
      );
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole('button', { name: 'Ask to adjust stock' }));
      await user.click(screen.getByRole('radio', { name: 'Add' }));
      await user.click(screen.getByRole('radio', { name: 'Found' }));
      await user.type(screen.getByLabelText('Quantity (pack)'), '1');
      await user.type(screen.getByLabelText('Note (optional)'), 'Behind the shelf');
      await user.click(screen.getByRole('button', { name: 'Send request' }));
      expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
      // The live list brings the new request in.
      state.requests = [
        {
          id: 'q2',
          type: 'stock_adjustment',
          targetId: 'p1',
          productId: 'p1',
          before: {},
          after: { type: 'found', qty: 1 },
          reason: 'Behind the shelf',
          requestedBy: 'u1',
          status: 'pending',
          decidedBy: null,
          decidedAt: null,
          ownerNote: null,
          createdAt: new Date(),
        },
      ];
      view.rerender(
        <MemoryRouter>
          <AdjustStockPanel product={CHIPS} isOwner={false} />
        </MemoryRouter>,
      );
      expect(screen.getByText('Adjustment asked')).toBeInTheDocument();
      expect(screen.getByText('Waiting for the Admin')).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.getByText(/Request sent/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('no reason is chosen in advance', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    for (const name of ['Damage', 'Loss', 'Expiry', 'Store use', 'Other'])
      expect(screen.getByRole('radio', { name })).not.toBeChecked();
    await user.type(screen.getByLabelText('Quantity (pack)'), '1');
    await user.type(screen.getByLabelText('Note (optional)'), 'Snack for the meeting');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Choose why.')).toBeInTheDocument();
    expect(adjustStock).not.toHaveBeenCalled();
  });

  test('a pair the server refuses is explained', async () => {
    vi.mocked(adjustStock).mockRejectedValue({ message: 'wrong_direction' });
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Loss' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '1');
    await user.type(screen.getByLabelText('Note (optional)'), 'Missing');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The reason doesn’t fit. Choose again.')).toBeInTheDocument();
  });

  test('needs a whole quantity; Other needs words, the rest say why by themselves', async () => {
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Loss' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '1.5');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Enter a whole quantity of at least 1.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Quantity (pack)'));
    await user.type(screen.getByLabelText('Quantity (pack)'), '1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(adjustStock).toHaveBeenCalledWith('p1', 'loss', -1, 'Loss');

    vi.mocked(adjustStock).mockClear();
    await user.click(await screen.findByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '1');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Say what happened.')).toBeInTheDocument();
    expect(adjustStock).not.toHaveBeenCalled();
  });

  test('a product sold by weight takes up to 3 decimals (PROD-01)', async () => {
    const rice = { ...CHIPS, id: 'p9', name: 'Rice', unit: 'kg' as const, stockQty: 5 };
    render(
      <MemoryRouter>
        <AdjustStockPanel product={rice} isOwner />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    expect(screen.getByText('5 kg')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Damage' }));
    const qty = screen.getByLabelText('Quantity (kg)');
    expect(qty).toHaveAttribute('inputmode', 'decimal');
    await user.type(qty, '0.0005');
    await user.type(screen.getByLabelText('Note (optional)'), 'Spilled');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Use kg, up to 3 decimals.')).toBeInTheDocument();
    await user.clear(qty);
    await user.type(qty, '0.25');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(adjustStock).toHaveBeenCalledWith('p9', 'damage', -0.25, 'Spilled');
    expect(await screen.findByText('Stock adjusted: −0.25 kg.')).toBeInTheDocument();
  });

  test('below zero is explained', async () => {
    vi.mocked(adjustStock).mockRejectedValue({
      message: 'stock_negative',
      details: '{"product_id": "p1", "stock": 10, "result": -1}',
    });
    const user = panel(true);
    await user.click(screen.getByRole('button', { name: 'Adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Loss' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '11');
    await user.type(screen.getByLabelText('Note (optional)'), 'Missing');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Chips Classic: only 10 in stock.')).toBeInTheDocument();
  });

  test('Special Sales sends a request instead', async () => {
    signInAs('special_sales');
    const user = panel(false);
    await user.click(screen.getByRole('button', { name: 'Ask to adjust stock' }));
    await user.click(screen.getByRole('radio', { name: 'Expiry' }));
    await user.type(screen.getByLabelText('Quantity (pack)'), '2');
    await user.type(screen.getByLabelText('Note (optional)'), 'Expired 20 Oct');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(requestStockAdjustment).toHaveBeenCalledWith('p1', 'expiry', -2, 'Expired 20 Oct');
    expect(adjustStock).not.toHaveBeenCalled();
  });

  test('a pending adjustment request shows with Withdraw', () => {
    state.requests = [
      {
        id: 'q1',
        type: 'stock_adjustment',
        targetId: 'p1',
        productId: 'p1',
        before: {},
        after: { type: 'expiry', qty: -2 },
        reason: 'Expired',
        requestedBy: 'u1',
        status: 'pending',
        decidedBy: null,
        decidedAt: null,
        ownerNote: null,
        createdAt: new Date(),
      },
    ];
    panel(false);
    expect(screen.getByText('Adjustment asked')).toBeInTheDocument();
    expect(screen.getByText('Expiry −2 packs')).toBeInTheDocument();
    expect(screen.getByText('Waiting for the Admin')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Withdraw' })).toBeInTheDocument();
  });
});

function renderReceipt(id = 'r1', state?: object) {
  const router = createMemoryRouter(
    [{ path: '/stock-in/:receiptId', element: <StockReceiptPage /> }],
    { initialEntries: [{ pathname: `/stock-in/${id}`, state }] },
  );
  render(<RouterProvider router={router} />);
  return { router, user: userEvent.setup() };
}

describe('Correct a stock-in (INV-04)', () => {
  test('the Admin corrects the cost; the correction opens', async () => {
    const { router, user } = renderReceipt();
    await user.click(screen.getByRole('button', { name: 'Correct this stock-in' }));
    const cost = screen.getByLabelText('Unit cost of Chips Classic');
    await user.clear(cost);
    await user.type(cost, '20');
    await user.type(screen.getByLabelText('Reason (optional)'), 'Typo');
    await user.click(screen.getByRole('button', { name: 'Save correction' }));
    expect(correctStockIn).toHaveBeenCalledWith('r1', {
      supplierId: 's1',
      reference: 'DR 30',
      lines: [{ product_id: 'p1', qty: 10, unit_cost: 20 }],
      delete: false,
      reason: 'Typo',
    });
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/stock-in/r2'));
  });

  test('the Admin deletes a stock-in', async () => {
    const { user } = renderReceipt();
    await user.click(screen.getByRole('button', { name: 'Delete this stock-in' }));
    const back = screen.getByRole('list', { name: 'Comes back out of stock' });
    expect(within(back).getByText('−10 packs')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete stock-in' }));
    expect(correctStockIn).toHaveBeenCalledWith('r1', expect.objectContaining({ delete: true }));
  });

  test('Special Sales requests a correction, with a reason', async () => {
    signInAs('special_sales');
    const { user } = renderReceipt();
    await user.click(screen.getByRole('button', { name: 'Ask to correct this stock-in' }));
    const qty = screen.getByLabelText('Quantity of Chips Classic');
    await user.clear(qty);
    await user.type(qty, '12');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(screen.getByText('Give a reason for the Admin.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reason'), 'Two more packs');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(requestStockInCorrection).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({ lines: [{ product_id: 'p1', qty: 12, unit_cost: 30 }] }),
    );
    expect(correctStockIn).not.toHaveBeenCalled();
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
  });

  test('the "Stock-in saved" line goes once a correction is started, and stays gone', async () => {
    signInAs('special_sales');
    const { router, user } = renderReceipt('r1', { saved: true });
    expect(screen.getByText('Stock-in saved. The stock is updated.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ask to correct this stock-in' }));
    await user.type(screen.getByLabelText('Reason'), 'Two more packs');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText(/Request sent/)).toBeInTheDocument();
    expect(screen.queryByText(/Stock-in saved/)).toBeNull();
    // A reload reads the same history entry: nothing brings the line back.
    expect(router.state.location.state).toBeNull();
    expect(router.state.location.pathname).toBe('/stock-in/r1');
  });

  test('a corrected stock-in links to its correction and cannot be corrected again', () => {
    state.receipts = [
      RECEIPT,
      {
        ...RECEIPT,
        id: 'r2',
        correctsReceiptId: 'r1',
        correctedByName: 'Rosario',
        lines: [{ lineNo: 1, productId: 'p1', qty: 10, unitCost: 20 }],
      },
    ];
    renderReceipt('r1');
    expect(screen.getByText(/^Corrected /)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the correction' })).toHaveAttribute(
      'href',
      '/stock-in/r2',
    );
    expect(screen.queryByRole('button', { name: 'Correct this stock-in' })).toBeNull();
  });

  test('a correction links back to what it corrects', () => {
    state.receipts = [
      { ...RECEIPT, id: 'r2', correctsReceiptId: 'r1', correctedByName: 'Rosario' },
    ];
    renderReceipt('r2');
    expect(screen.getByText('Corrects an earlier stock-in')).toBeInTheDocument();
    expect(screen.getByText('Rosario')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the original stock-in' })).toHaveAttribute(
      'href',
      '/stock-in/r1',
    );
  });

  test('the list says who corrected another person’s stock-in', () => {
    state.receipts = [
      { ...RECEIPT, id: 'r2', correctsReceiptId: 'r1', correctedByName: 'Rosario' },
      {
        ...RECEIPT,
        id: 'r3',
        reference: 'DR 31',
        correctsReceiptId: 'r9',
        correctedByName: 'Maria',
      },
      RECEIPT,
    ];
    render(
      <MemoryRouter>
        <StockInListPage />
      </MemoryRouter>,
    );
    expect(screen.getAllByText(/corrected by Rosario/)).toHaveLength(1);
    expect(screen.queryByText(/corrected by Maria/)).toBeNull();
  });

  test('the list tells a deleted stock-in from a corrected one', () => {
    state.receipts = [
      {
        ...RECEIPT,
        id: 'r2',
        reference: 'DR 32',
        isDeletion: true,
        correctsReceiptId: 'r1',
        lines: [],
      },
      RECEIPT,
    ];
    render(
      <MemoryRouter>
        <StockInListPage />
      </MemoryRouter>,
    );
    expect(screen.getByText('Deletion')).toBeInTheDocument();
    expect(screen.getByText('Deleted')).toBeInTheDocument();
    expect(screen.queryByText('Corrected')).toBeNull();
  });

  test('errors read as sentences', () => {
    expect(describeStockError({ message: 'receipt_corrected' }, () => '')).toBe(
      'Already corrected. Open the newer one.',
    );
  });

  test('the correction panel offers only active suppliers, plus the current one', async () => {
    state.suppliers = [
      {
        id: 's1',
        name: 'ABC Trading',
        contactPerson: null,
        phone: null,
        address: null,
        active: false,
      },
      {
        id: 's2',
        name: 'XYZ Foods',
        contactPerson: null,
        phone: null,
        address: null,
        active: true,
      },
      {
        id: 's3',
        name: 'Gone Ltd',
        contactPerson: null,
        phone: null,
        address: null,
        active: false,
      },
    ];
    render(
      <MemoryRouter>
        <CorrectionPanel
          receipt={RECEIPT}
          products={new Map([['p1', CHIPS]])}
          suppliers={state.suppliers}
          isOwner
        />
      </MemoryRouter>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Correct this stock-in' }));
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['No supplier', 'ABC Trading (inactive)', 'XYZ Foods']);
  });
});

describe('the new request types on the Approvals page', () => {
  const context = {
    loading: false,
    error: false,
    productById: new Map([['p1', CHIPS]]),
    receiptById: new Map(),
    categories: [],
    suppliers: [
      {
        id: 's1',
        name: 'ABC Trading',
        contactPerson: null,
        phone: null,
        address: null,
        active: true,
      },
      {
        id: 's2',
        name: 'XYZ Foods',
        contactPerson: null,
        phone: null,
        address: null,
        active: true,
      },
    ],
    outdated: () => false,
    title: () => ({ label: '', to: '' }),
  } as unknown as RequestContext;
  const base = {
    id: 'q',
    reason: 'r',
    requestedBy: 'u1',
    status: 'pending' as const,
    decidedBy: null,
    decidedAt: null,
    ownerNote: null,
    createdAt: new Date(),
  };

  test('an adjustment shows the type, the change and the stock now', () => {
    render(
      <RequestDetails
        request={{
          ...base,
          type: 'stock_adjustment',
          targetId: 'p1',
          productId: 'p1',
          before: {},
          after: { type: 'expiry', qty: -2 },
        }}
        context={context}
        outdated={false}
      />,
    );
    expect(screen.getByText('Expiry')).toBeInTheDocument();
    expect(screen.getByText('−2 pack')).toBeInTheDocument();
    expect(screen.getByText(/^10 now$/)).toBeInTheDocument();
  });

  test('a correction shows the lines as recorded and as requested, and a new supplier', () => {
    render(
      <RequestDetails
        request={{
          ...base,
          type: 'stock_in_correction',
          targetId: 'r1',
          productId: '',
          before: {
            supplier_id: 's1',
            reference: 'DR 30',
            lines: [{ product_id: 'p1', qty: 10, unit_cost: 30 }],
          },
          after: {
            supplier_id: 's2',
            reference: 'DR 30',
            delete: false,
            lines: [{ product_id: 'p1', qty: 10, unit_cost: 20 }],
          },
        }}
        context={context}
        outdated={false}
      />,
    );
    expect(screen.getByText('XYZ Foods')).toBeInTheDocument();
    // Only the cost changed, so only the cost is listed.
    expect(screen.getByText(/, cost each$/).closest('li')).toHaveTextContent(
      /₱30\.00 → to₱20\.00$/,
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  test('a deletion request says so', () => {
    render(
      <RequestDetails
        request={{
          ...base,
          type: 'stock_in_correction',
          targetId: 'r1',
          productId: '',
          before: {
            supplier_id: 's1',
            reference: 'DR 30',
            lines: [{ product_id: 'p1', qty: 10, unit_cost: 30 }],
          },
          after: { supplier_id: 's1', reference: 'DR 30', delete: true, lines: [] },
        }}
        context={context}
        outdated={false}
      />,
    );
    expect(screen.getByText('Its stock comes back out.')).toBeInTheDocument();
    expect(screen.getByText('removed')).toBeInTheDocument();
  });
});

describe('audit log', () => {
  const entry = (overrides: Partial<AuditRecord>): AuditRecord => ({
    id: '1',
    action: '',
    actorId: 'o1',
    targetId: 'x',
    deviceTag: null,
    before: null,
    after: null,
    reason: null,
    createdAt: null,
    ...overrides,
  });

  test('a stock-in with one line says "1 line"', () => {
    expect(
      describeAudit(
        entry({ action: 'stock.in', after: { reference: 'DR 1', lines: 1, units: 1, value: 30 } }),
        'x',
      ).change,
    ).toBe('1 line · 1 unit · ₱30.00');
  });

  test('adjustments and corrections read as sentences', () => {
    expect(
      describeAudit(
        entry({
          action: 'stock.adjust',
          after: {
            label: 'Chips Classic',
            type: 'store_use',
            qty: -1,
            unit: 'pack',
            stock_after: 9,
            via: 'approval',
          },
          reason: 'Snack',
        }),
        'x',
      ),
    ).toMatchObject({
      what: 'adjusted the stock of “Chips Classic” (approved request)',
      change: 'Store use −1 pack · now 9 · Snack',
    });
    expect(
      describeAudit(
        entry({
          action: 'stock.correct',
          before: { reference: 'DR 30' },
          after: { deleted: true },
          reason: 'Twice',
        }),
        'x',
      ),
    ).toMatchObject({ what: 'deleted the stock-in “DR 30”', change: 'Twice' });
    expect(
      describeAudit(
        entry({
          action: 'stock.correct',
          before: {
            reference: 'DR 30',
            supplier_id: 's1',
            lines: [
              { product_id: 'p1', name: 'Chips Classic', qty: 10, unit_cost: 34 },
              { product_id: 'p2', name: 'Soda 1 L', qty: 12, unit_cost: 50 },
              { product_id: 'p3', name: 'Water 500 ml', qty: 5, unit_cost: 8 },
            ],
          },
          after: {
            reference: 'DR 30',
            supplier_id: 's1',
            deleted: false,
            via: 'approval',
            lines: {
              p1: { qty: 10, unit_cost: 32 },
              p2: { qty: 10, unit_cost: 50 },
              p3: { qty: 6, unit_cost: 9 },
            },
          },
          reason: 'Price was wrong',
        }),
        'x',
      ),
    ).toMatchObject({
      what: 'corrected the stock-in “DR 30” (approved request)',
      change:
        'Chips Classic: ₱34.00 → ₱32.00 · Soda 1 L: 12 → 10 · Water 500 ml: 5 @ ₱8.00 → 6 @ ₱9.00 · Price was wrong',
    });
  });

  test('quantities in kg and L keep their decimals (PROD-01)', () => {
    expect(
      describeAudit(
        entry({
          action: 'stock.adjust',
          after: { label: 'Rice', type: 'damage', qty: -0.25, unit: 'kg', stock_after: '4.75' },
        }),
        'x',
      ).change,
    ).toBe('Damage −0.25 kg · now 4.75');
    expect(
      describeAudit(
        entry({ action: 'stock.in', after: { lines: 2, units: 26.5, value: 1200 } }),
        'x',
      ).change,
    ).toBe('2 lines · 26.5 units · ₱1,200.00');
    expect(
      describeAudit(
        entry({
          action: 'stock.correct',
          before: {
            reference: 'DR 31',
            lines: [{ product_id: 'p9', name: 'Rice', qty: 25, unit_cost: 48 }],
          },
          after: {
            reference: 'DR 31',
            deleted: false,
            lines: { p9: { qty: 24.5, unit_cost: 48 } },
          },
        }),
        'x',
      ).change,
    ).toBe('Rice: 25 → 24.5');
  });
});

describe('Correct a stock-in in kg (PROD-01)', () => {
  test('the correction takes decimals for kg and whole numbers for packs', async () => {
    const rice: Product = { ...CHIPS, id: 'p9', name: 'Rice', unit: 'kg', stockQty: 25 };
    state.products = [CHIPS, rice];
    state.receipts = [
      {
        ...RECEIPT,
        lines: [
          { lineNo: 1, productId: 'p1', qty: 10, unitCost: 30 },
          { lineNo: 2, productId: 'p9', qty: 25, unitCost: 48 },
        ],
      },
    ];
    const { user } = renderReceipt();
    expect(screen.getByText('25 kg')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Correct this stock-in' }));
    const chips = screen.getByLabelText('Quantity of Chips Classic');
    await user.clear(chips);
    await user.type(chips, '9.5');
    await user.click(screen.getByRole('button', { name: 'Save correction' }));
    expect(
      screen.getByText('Chips Classic: enter a whole quantity (0 takes it off).'),
    ).toBeInTheDocument();
    await user.clear(chips);
    await user.type(chips, '9');
    const riceQty = screen.getByLabelText('Quantity of Rice');
    expect(riceQty).toHaveAttribute('inputmode', 'decimal');
    await user.clear(riceQty);
    await user.type(riceQty, '24.75');
    await user.click(screen.getByRole('button', { name: 'Save correction' }));
    expect(correctStockIn).toHaveBeenCalledWith(
      'r1',
      expect.objectContaining({
        lines: [
          { product_id: 'p1', qty: 9, unit_cost: 30 },
          { product_id: 'p9', qty: 24.75, unit_cost: 48 },
        ],
      }),
    );
  });

  test('an adjustment request in kg shows its decimals on the Approvals page', () => {
    const rice: Product = { ...CHIPS, id: 'p9', name: 'Rice', unit: 'kg', stockQty: 4.75 };
    const context = {
      productById: new Map([['p9', rice]]),
      categories: [],
      suppliers: [],
    } as unknown as RequestContext;
    render(
      <RequestDetails
        request={
          {
            id: 'q9',
            type: 'stock_adjustment',
            productId: 'p9',
            targetId: 'p9',
            status: 'pending',
            before: {},
            after: { type: 'damage', qty: -0.25 },
          } as unknown as ApprovalRequest
        }
        context={context}
        outdated={false}
      />,
    );
    expect(screen.getByText('−0.25 kg')).toBeInTheDocument();
    expect(screen.getByText(/^4\.75 now$/)).toBeInTheDocument();
  });
});
