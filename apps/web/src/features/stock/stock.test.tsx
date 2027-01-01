import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import type { Category, Product, Supplier } from '@/features/catalog/data';
import type { AuditRecord } from '@/features/users/data';
import { useSession, type SessionUser } from '@/stores/session';
import {
  describeStockError,
  isLowStock,
  recordStockIn,
  type Movement,
  type StockReceipt,
} from './data';
import { formatWhen } from './format';
import { LowStockCard } from './LowStockCard';
import { NewStockInPage } from './NewStockInPage';
import { StockHistory } from './StockHistory';
import { StockReceiptPage } from './StockReceiptPage';

const state = vi.hoisted(() => ({
  products: [] as Product[],
  suppliers: [] as Supplier[],
  categories: [] as Category[],
  receipts: [] as StockReceipt[],
  history: [] as Movement[],
}));

vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({ data: state.products, loading: false, error: false }),
  useSuppliers: () => ({ data: state.suppliers, loading: false, error: false }),
  useCategories: () => ({ data: state.categories, loading: false, error: false }),
  createProduct: vi.fn(),
}));
vi.mock('@/features/approvals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/approvals/data')>()),
  useApprovalRequests: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  useStockReceipts: () => ({ data: state.receipts, loading: false, error: false }),
  useStockReceipt: () => ({ data: state.receipts, loading: false, error: false }),
  useStockHistory: () => ({ data: state.history, loading: false, error: false }),
  recordStockIn: vi.fn(),
}));

const product = (overrides: Partial<Product>): Product => ({
  id: 'p1',
  sku: 'CK-12',
  name: 'Chips Classic',
  categoryId: 'c1',
  unit: 'pack',
  sellPrice: 45,
  stockQty: 0,
  reorderLevel: 10,
  active: true,
  photoKey: null,
  ...overrides,
});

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
  vi.mocked(recordStockIn).mockResolvedValue('r9');
  state.products = [
    product({}),
    product({
      id: 'p2',
      sku: 'WATER-500',
      name: 'Water 500 ml',
      unit: 'pc',
      reorderLevel: 0,
      stockQty: 24,
    }),
    product({ id: 'p3', sku: 'OLD-1', name: 'Old candy', active: false }),
  ];
  state.suppliers = [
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
      name: 'Old Supplier',
      contactPerson: null,
      phone: null,
      address: null,
      active: false,
    },
  ];
  state.categories = [{ id: 'c1', name: 'Snacks', active: true }];
  signInAs('special_sales');
});

function renderNew(search = '') {
  const router = createMemoryRouter(
    [
      { path: '/stock-in/new', element: <NewStockInPage /> },
      { path: '/stock-in/:receiptId', element: <p>saved page</p> },
    ],
    { initialEntries: [`/stock-in/new${search}`] },
  );
  render(<RouterProvider router={router} />);
  return { router, user: userEvent.setup() };
}

async function addLine(user: ReturnType<typeof userEvent.setup>, search: string, name: string) {
  await user.type(screen.getByLabelText('Find a product by name or SKU'), search);
  const results = screen.getByRole('list', { name: 'Matching products' });
  await user.click(within(results).getByRole('button', { name: new RegExp(name) }));
}

describe('New stock-in (INV-02)', () => {
  test('records the lines with their quantity and unit cost', async () => {
    const { router, user } = renderNew();
    await user.selectOptions(screen.getByLabelText('Supplier (optional)'), 's1');
    await user.type(screen.getByLabelText('DR / invoice number (optional)'), 'DR 1234');
    await addLine(user, 'chips', 'Chips Classic');
    await addLine(user, 'water', 'Water 500 ml');
    await user.type(screen.getByLabelText('Quantity of Chips Classic'), '30');
    await user.type(screen.getByLabelText('Unit cost of Chips Classic'), '34');
    await user.type(screen.getByLabelText('Quantity of Water 500 ml'), '24');
    await user.type(screen.getByLabelText('Unit cost of Water 500 ml'), '8.50');
    expect(screen.getByText('₱1,224.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));

    expect(recordStockIn).toHaveBeenCalledWith('s1', 'DR 1234', [
      { product_id: 'p1', qty: 30, unit_cost: 34 },
      { product_id: 'p2', qty: 24, unit_cost: 8.5 },
    ]);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/stock-in/r9'));
  });

  test('opened from a low product, it is on the page; Enter goes on to the cost', async () => {
    const { user } = renderNew('?product=p1');
    expect(screen.getAllByRole('listitem', { name: /^Line / })).toHaveLength(1);
    const qty = screen.getByLabelText('Quantity of Chips Classic');
    expect(qty).toHaveFocus();
    await user.type(qty, '12{Enter}');
    expect(screen.getByLabelText('Unit cost of Chips Classic')).toHaveFocus();
    await user.keyboard('34{Enter}');
    expect(screen.getByLabelText('Find a product by name or SKU')).toHaveFocus();
    // Taken off, it stays off.
    await user.click(screen.getByRole('button', { name: 'Remove Chips Classic' }));
    expect(screen.queryByRole('listitem', { name: /^Line / })).toBeNull();
  });

  test('Opening stock is saved with that reference and no supplier', async () => {
    const { user } = renderNew();
    await user.selectOptions(screen.getByLabelText('Supplier (optional)'), 's1');
    await user.click(screen.getByRole('radio', { name: 'Opening stock' }));
    expect(screen.queryByLabelText('DR / invoice number (optional)')).toBeNull();
    expect(screen.queryByLabelText('Supplier (optional)')).toBeNull();
    await addLine(user, 'chips', 'Chips Classic');
    await user.type(screen.getByLabelText('Quantity of Chips Classic'), '6');
    await user.type(screen.getByLabelText('Unit cost of Chips Classic'), '34');
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));
    expect(recordStockIn).toHaveBeenCalledWith(null, 'Opening stock', [
      { product_id: 'p1', qty: 6, unit_cost: 34 },
    ]);
  });

  test('a product can be on one line only', async () => {
    const { user } = renderNew();
    await addLine(user, 'chips', 'Chips Classic');
    await addLine(user, 'water', 'Water 500 ml');
    await addLine(user, 'ck-12', 'Chips Classic');
    expect(screen.getByText('Already on this stock-in.')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem', { name: /^Line / })).toHaveLength(2);
  });

  test('only active products and suppliers can be chosen', async () => {
    const { user } = renderNew();
    expect(
      within(screen.getByLabelText('Supplier (optional)')).queryByText('Old Supplier'),
    ).toBeNull();
    await user.type(screen.getByLabelText('Find a product by name or SKU'), 'old');
    const results = within(screen.getByRole('list', { name: 'Matching products' }));
    expect(results.getByText('Old candy')).toBeInTheDocument();
    expect(results.getByText('Inactive. Ask the Admin.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Old candy/ })).toBeNull();
    await user.clear(screen.getByLabelText('Find a product by name or SKU'));
    await user.type(screen.getByLabelText('Find a product by name or SKU'), 'nothing like it');
    expect(screen.getByText(/No product matches/)).toBeInTheDocument();
  });

  test('every line needs a whole quantity and a unit cost of at least ₱0.01', async () => {
    const { user } = renderNew();
    expect(screen.getByRole('button', { name: 'Save stock-in' })).toBeDisabled();
    await addLine(user, 'chips', 'Chips Classic');
    await user.type(screen.getByLabelText('Quantity of Chips Classic'), '2.5');
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));
    expect(
      screen.getByText('Chips Classic: enter a whole quantity of at least 1.'),
    ).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Quantity of Chips Classic'));
    await user.type(screen.getByLabelText('Quantity of Chips Classic'), '10');
    await user.type(screen.getByLabelText('Unit cost of Chips Classic'), '0');
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));
    expect(screen.getByText('Chips Classic: enter a cost of ₱0.01 or more.')).toBeInTheDocument();
    expect(recordStockIn).not.toHaveBeenCalled();
  });

  test('a product in kg takes up to 3 decimals; the total follows (PROD-01)', async () => {
    state.products = [
      ...state.products,
      product({ id: 'p9', sku: 'RICE-25', name: 'Rice', unit: 'kg', stockQty: 12.5 }),
    ];
    const { user } = renderNew();
    await user.type(screen.getByLabelText('Find a product by name or SKU'), 'rice');
    expect(screen.getByText(/12\.5 kg in stock/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Rice/ }));
    const qty = screen.getByLabelText('Quantity of Rice');
    expect(qty).toHaveAttribute('inputmode', 'decimal');
    await user.type(qty, '2.5005');
    await user.type(screen.getByLabelText('Unit cost of Rice'), '48');
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));
    expect(screen.getByText('Rice: use kg, up to 3 decimals.')).toBeInTheDocument();
    await user.clear(qty);
    await user.type(qty, '2.25');
    expect(screen.getAllByText('₱108.00')).not.toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Save stock-in' }));
    expect(recordStockIn).toHaveBeenCalledWith(null, '', [
      { product_id: 'p9', qty: 2.25, unit_cost: 48 },
    ]);
  });

  test('a line can be removed', async () => {
    const { user } = renderNew();
    await addLine(user, 'chips', 'Chips Classic');
    await user.click(screen.getByRole('button', { name: 'Remove Chips Classic' }));
    expect(screen.queryByRole('listitem', { name: /^Line / })).toBeNull();
  });
});

describe('server messages', () => {
  const name = (id: string) => (id === 'p1' ? 'Chips Classic' : 'Water 500 ml');
  test('read as sentences, naming the product', () => {
    expect(
      describeStockError(
        { message: 'duplicate_product', details: '{"product_id": "p1", "line": 3}' },
        name,
      ),
    ).toBe('Chips Classic is already on line 3.');
    expect(describeStockError({ message: 'product_inactive', details: 'p2' }, name)).toBe(
      'Water 500 ml is inactive.',
    );
    expect(describeStockError({ message: 'supplier_inactive' }, name)).toBe(
      'Inactive supplier. Choose another.',
    );
  });

  test('stock below zero shows the decimals the database sends', () => {
    expect(
      describeStockError(
        {
          message: 'stock_negative',
          details: '{"product_id": "p1", "stock": 1.250, "result": -0.5}',
        },
        name,
      ),
    ).toBe('Chips Classic: only 1.25 in stock.');
  });
});

describe('Stock-in page', () => {
  test('the line after saving a correction shows, even right after saving the stock-in', async () => {
    const receipt: StockReceipt = {
      id: 'r1',
      supplierId: null,
      reference: null,
      receivedByName: 'Maria',
      createdAt: new Date('2026-10-22T10:00:00+08:00'),
      correctsReceiptId: null,
      isDeletion: false,
      correctedByName: null,
      lines: [{ lineNo: 1, productId: 'p1', qty: 1, unitCost: 1 }],
    };
    state.receipts = [receipt, { ...receipt, id: 'r2', correctsReceiptId: 'r1' }];
    const router = createMemoryRouter(
      [{ path: '/stock-in/:receiptId', element: <StockReceiptPage /> }],
      { initialEntries: [{ pathname: '/stock-in/r1', state: { saved: true } }] },
    );
    render(<RouterProvider router={router} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/Stock-in saved/)).toBeNull();
    await act(() => router.navigate('/stock-in/r2', { state: { corrected: true } }));
    expect(screen.getByText('Correction saved. Stock is updated.')).toBeInTheDocument();
  });

  test('shows the lines with their costs and the total', () => {
    state.receipts = [
      {
        id: 'r1',
        supplierId: 's1',
        reference: 'DR 1234',
        receivedByName: 'Maria',
        createdAt: new Date('2026-10-22T10:00:00+08:00'),
        correctsReceiptId: null,
        isDeletion: false,
        correctedByName: null,
        lines: [
          { lineNo: 1, productId: 'p1', qty: 30, unitCost: 34 },
          { lineNo: 2, productId: 'p2', qty: 24, unitCost: 8.5 },
        ],
      },
    ];
    const router = createMemoryRouter(
      [{ path: '/stock-in/:receiptId', element: <StockReceiptPage /> }],
      {
        initialEntries: ['/stock-in/r1'],
      },
    );
    render(<RouterProvider router={router} />);
    expect(screen.getByText('DR 1234')).toBeInTheDocument();
    expect(screen.getByText('ABC Trading')).toBeInTheDocument();
    expect(screen.getByText('₱1,020.00')).toBeInTheDocument();
    expect(screen.getByText('₱1,224.00')).toBeInTheDocument();
  });
});

describe('Stock history (INV-06)', () => {
  beforeEach(() => {
    state.history = [
      {
        id: '2',
        createdAt: new Date('2026-10-22T10:00:00+08:00'),
        type: 'stock_in',
        qtyChange: 30,
        stockAfter: 40,
        unitCost: 34,
        userName: 'Maria',
        refType: 'stock_receipt',
        refId: 'r1',
        receiptNo: null,
        canOpenSale: false,
        adjustmentType: null,
        reason: null,
        damagedQty: null,
      },
    ];
  });

  const base = () => state.history[0]!;

  test('sale, void and return rows show the receipt number, a link only when the sale opens', () => {
    state.history = [
      {
        ...base(),
        id: '5',
        type: 'sale',
        qtyChange: -2,
        stockAfter: 38,
        refType: 'sale',
        refId: 's1',
        receiptNo: 'S1-20261128-A1B2-1',
        canOpenSale: true,
      },
      {
        ...base(),
        id: '6',
        type: 'void',
        qtyChange: 1,
        stockAfter: 39,
        refType: 'sale',
        refId: 's2',
        receiptNo: 'S1-20261128-A1B2-2',
        canOpenSale: false,
      },
    ];
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost={false} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Open sale S1-20261128-A1B2-1' })).toHaveAttribute(
      'href',
      '/sales/s1',
    );
    expect(screen.getByText(/S1-20261128-A1B2-2/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open sale S1-20261128-A1B2-2' })).toBeNull();
  });

  test('a damaged write-off shows its quantity at stock ±0, with the receipt and the reason', () => {
    state.history = [
      {
        ...base(),
        id: 'damaged:r1:1',
        type: 'damaged',
        qtyChange: 0,
        stockAfter: null,
        unitCost: null,
        refType: 'sale',
        refId: 's1',
        receiptNo: 'S1-20261128-A1B2-1',
        canOpenSale: true,
        reason: 'Torn pack',
        damagedQty: 1,
      },
    ];
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost />
      </MemoryRouter>,
    );
    expect(within(screen.getByRole('list')).getByText('Damaged')).toBeInTheDocument();
    // Round 3, set 3: "1 pack written off", the change ±0 and "stock unchanged".
    expect(screen.getByText(/1 pack written off/)).toBeInTheDocument();
    expect(screen.getByText('±0')).toBeInTheDocument();
    expect(screen.getByText('stock unchanged')).toBeInTheDocument();
    expect(screen.queryByText(/→/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Open sale S1-20261128-A1B2-1' })).toBeInTheDocument();
    expect(screen.getByText('Torn pack')).toBeInTheDocument();
  });

  test('an adjustment shows its type and reason', () => {
    state.history = [
      {
        ...base(),
        id: '7',
        type: 'adjustment',
        qtyChange: -2,
        stockAfter: 36,
        refType: 'adjustment',
        refId: 'a1',
        adjustmentType: 'damage',
        reason: 'Crushed in delivery',
      },
    ];
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost={false} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Adjustment · Damage')).toBeInTheDocument();
    expect(screen.getByText('Crushed in delivery')).toBeInTheDocument();
  });

  test('the Admin sees the cost; the change links to its stock-in', () => {
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost />
      </MemoryRouter>,
    );
    expect(screen.getByText('+30 pack')).toBeInTheDocument();
    expect(screen.getByText('40 left')).toBeInTheDocument();
    expect(screen.getByText(/cost ₱34\.00/)).toHaveClass('whitespace-nowrap');
    expect(screen.getByRole('link', { name: 'Open the stock-in' })).toHaveAttribute(
      'href',
      '/stock-in/r1',
    );
  });

  test('an empty From or To says "Any date" until a day is picked (the owner, Dec 3)', () => {
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost={false} />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('Any date')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
    expect(screen.getAllByText('Any date')).toHaveLength(1);
  });

  test('Special Sales sees no cost', () => {
    state.history = [{ ...state.history[0]!, unitCost: null }];
    render(
      <MemoryRouter>
        <StockHistory productId="p1" unit="pack" showCost={false} />
      </MemoryRouter>,
    );
    expect(screen.queryByText(/₱/)).toBeNull();
  });
});

describe('Low stock (INV-05)', () => {
  test('at or below the reorder level, active, with a reorder level set', () => {
    expect(isLowStock(product({ stockQty: 10, reorderLevel: 10 }))).toBe(true);
    expect(isLowStock(product({ stockQty: 11, reorderLevel: 10 }))).toBe(false);
    // Out of stock counts with no reorder level (the owner's finding of Dec 3, 2026).
    expect(isLowStock(product({ stockQty: 0, reorderLevel: 0 }))).toBe(true);
    expect(isLowStock(product({ stockQty: -2, reorderLevel: 0 }))).toBe(true);
    expect(isLowStock(product({ stockQty: 1, reorderLevel: 0 }))).toBe(false);
    expect(isLowStock(product({ stockQty: 0, reorderLevel: 5, active: false }))).toBe(false);
  });

  test('the Admin home card lists them, out of stock first, then lowest', () => {
    state.products = [
      product({ id: 'a', name: 'A', stockQty: 9, reorderLevel: 10 }),
      product({ id: 'b', name: 'B', stockQty: 0, reorderLevel: 10 }),
      product({ id: 'c', name: 'C', stockQty: 50, reorderLevel: 10 }),
      product({ id: 'd', name: 'D', stockQty: 0, reorderLevel: 0 }),
      product({ id: 'e', name: 'E', stockQty: 4, reorderLevel: 0 }),
    ];
    render(
      <MemoryRouter>
        <LowStockCard />
      </MemoryRouter>,
    );
    expect(screen.getByText('Low stock · 3')).toBeInTheDocument();
    expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'BOut of stock',
      'DOut of stock',
      'A9 packs',
    ]);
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

  test('a stock-in reads as a sentence', () => {
    expect(
      describeAudit(
        entry({
          action: 'stock.in',
          after: { reference: 'Opening stock', supplier: null, lines: 2, units: 34, value: 504 },
        }),
        'x',
      ),
    ).toMatchObject({
      what: 'recorded a stock-in “Opening stock”',
      change: '2 lines · 34 units · ₱504.00',
    });
  });

  test('a product change applied by an approval says so', () => {
    expect(
      describeAudit(
        entry({
          action: 'product.update',
          before: { sell_price: 48.5, label: 'Chips Classic', via: 'approval' },
          after: { sell_price: 50 },
        }),
        'x',
      ).what,
    ).toBe('changed product “Chips Classic” (approved request)');
  });
});

describe('formatWhen', () => {
  test('leaves the year out in the same year, and shows it for an older date', () => {
    const today = new Date(2026, 11, 25);
    expect(formatWhen(new Date(2026, 11, 14, 7, 10), today)).not.toContain('2026');
    expect(formatWhen(new Date(2026, 11, 14, 7, 10), today)).toContain('Dec 14');
    expect(formatWhen(new Date(2025, 11, 14, 7, 10), today)).toContain('2025');
  });
});
