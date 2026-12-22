import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import { CatalogLayout } from '@/features/catalog/CatalogLayout';
import type { Product } from '@/features/catalog/data';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import type { AuditRecord } from '@/features/users/data';
import { forgetDeviceNotes, STOCK_COUNT_KEY } from '@/lib/deviceNotes';
import { useSession } from '@/stores/session';
import type { Role } from '@/features/auth/roles';
import { countFor, useStockCount } from './count';
import { CountDetails } from './CountDetails';
import { CountPage } from './CountPage';

const db = vi.hoisted(() => ({
  rpc: vi.fn(),
  products: [] as Product[],
  items: [] as Record<string, unknown>[],
  from: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  env: {},
  supabase: {
    rpc: db.rpc,
    from: (table: string) => {
      db.from(table);
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => Promise.resolve({ data: db.items, error: null }),
      };
      return query;
    },
  },
}));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({ data: db.products, loading: false, error: false }),
  useCategories: () => ({
    data: [{ id: 'c1', name: 'Snacks', active: true }],
    loading: false,
    error: false,
  }),
}));

const product = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  id,
  sku: id.toUpperCase(),
  name,
  categoryId: 'c1',
  unit: 'pack',
  sellPrice: 45,
  stockQty: 1234,
  reorderLevel: 0,
  active: true,
  photoKey: null,
  ...extra,
});

const signIn = (role: Role) =>
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u1',
      email: 'u@x.co',
      displayName: 'User',
      role,
      branchId: 'main',
      secondFactor: true,
    },
  });

function show(on: boolean) {
  const branch = { id: 'main', features: on ? { physicalCount: true } : {} } as BranchSettings;
  return render(
    <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
      <MemoryRouter initialEntries={['/products/count']}>
        <Routes>
          <Route path="/products" element={<CatalogLayout />}>
            <Route path="count" element={<CountPage />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </BranchContext.Provider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  db.rpc.mockReset().mockResolvedValue({ data: 'r1', error: null });
  db.from.mockReset();
  db.items = [];
  useStockCount.setState({ uid: null, lines: {} });
  db.products = [
    product('chips', 'Chips Classic'),
    product('cola', 'Cola 1.5 L'),
    product('rice', 'Rice', { unit: 'kg' }),
    product('old', 'Old one', { active: false }),
  ];
  signIn('special_sales');
});

describe('physical count (INV-07)', () => {
  test('with the switch OFF there is no Count tab and nothing to type', () => {
    show(false);
    expect(screen.queryByRole('link', { name: 'Count' })).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText(/Physical count is off/)).toBeInTheDocument();
  });

  test('is blind: the stock on record is nowhere on the page', () => {
    const { container } = show(true);
    expect(screen.getByRole('link', { name: 'Count' })).toBeInTheDocument();
    expect(screen.getByLabelText('Counted Chips Classic')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/1,?234/);
    expect(screen.queryByLabelText('Counted Rice')).toBeNull();
    expect(screen.queryByLabelText('Counted Old one')).toBeNull();
  });

  test('sends what was typed, 0 included, whole numbers only, and then starts empty', async () => {
    const user = userEvent.setup();
    show(true);
    await user.type(screen.getByLabelText('Counted Chips Classic'), '1.8-');
    await user.type(screen.getByLabelText('Counted Cola 1.5 L'), '0');
    expect(screen.getByLabelText('Counted Chips Classic')).toHaveValue('18');
    expect(localStorage.getItem(STOCK_COUNT_KEY)).toContain('chips');
    await user.click(screen.getByRole('button', { name: 'Send count · 2 products' }));
    await user.type(screen.getByLabelText('Note (optional)'), 'Snack shelf');
    await user.click(screen.getByRole('button', { name: 'Send to the Owner' }));
    expect(db.rpc).toHaveBeenCalledWith('submit_stock_count', {
      p_lines: [
        { productId: 'chips', counted: 18, age: expect.any(Number) as number },
        { productId: 'cola', counted: 0, age: expect.any(Number) as number },
      ],
      p_note: 'Snack shelf',
      p_device_tag: expect.any(String) as string,
    });
    expect(
      await screen.findByText(/2 products sent\. The Owner decides\. Stock has not changed yet\./),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Counted Chips Classic')).toHaveValue('');
  });

  // Today's patterns (Dec 22, 2026): the result is the green line, which closes itself; the
  // send sheet has Cancel under the main button.
  test('the result is the green line, and the sheet has Cancel', async () => {
    const user = userEvent.setup();
    show(true);
    await user.type(screen.getByLabelText('Counted Chips Classic'), '5');
    await user.click(screen.getByRole('button', { name: 'Send count · 1 product' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Counted Chips Classic')).toHaveValue('5');
    await user.click(screen.getByRole('button', { name: 'Send count · 1 product' }));
    await user.click(screen.getByRole('button', { name: 'Send to the Owner' }));
    const line = (await screen.findByText(/1 product sent\./)).closest('[role="status"]');
    expect(line).not.toBeNull();
    expect(within(line as HTMLElement).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  test('a refused count stays typed and names the product', async () => {
    db.rpc.mockResolvedValue({
      data: null,
      error: { message: 'count_pending', code: '23505', details: '{"product": "Chips Classic"}' },
    });
    const user = userEvent.setup();
    show(true);
    await user.type(screen.getByLabelText('Counted Chips Classic'), '18');
    await user.click(screen.getByRole('button', { name: 'Send count · 1 product' }));
    await user.click(screen.getByRole('button', { name: 'Send to the Owner' }));
    expect(await screen.findByText(/Chips Classic is in an earlier count/)).toBeInTheDocument();
    expect(countFor(useStockCount.getState(), 'u1')).toHaveProperty('chips');
  });

  test('sign-out deletes it; another person never sees it', () => {
    useStockCount.getState().set('u1', 'chips', 3);
    expect(countFor(useStockCount.getState(), 'u2')).toEqual({});
    act(() => {
      useSession.getState().setSignedOut();
      forgetDeviceNotes();
    });
    expect(localStorage.getItem(STOCK_COUNT_KEY)).toBeNull();
    expect(countFor(useStockCount.getState(), 'u1')).toEqual({});
  });
});

describe('the request (INV-07)', () => {
  const rows = [
    {
      product_id: 'chips',
      product_name: 'Chips Classic',
      unit: 'pack',
      expected: 20,
      counted: 18,
      difference: -2,
    },
    {
      product_id: 'cola',
      product_name: 'Cola 1.5 L',
      unit: 'bottle',
      expected: 12,
      counted: 12,
      difference: 0,
    },
  ];

  test('the Owner sees each difference, and how many are right', async () => {
    db.items = rows;
    signIn('owner');
    render(<CountDetails countId="c1" total={2} />);
    const row = within(await screen.findByRole('row', { name: /Chips Classic/ }));
    expect(row.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['20', '18', '−2']);
    expect(screen.queryByRole('row', { name: /Cola/ })).toBeNull();
    expect(screen.getByText('1 product as on record.')).toBeInTheDocument();
  });

  test('whoever counted sees only how many products, and nothing is asked for', () => {
    db.items = rows;
    render(<CountDetails countId="c1" total={2} />);
    expect(screen.getByText('2 products')).toBeInTheDocument();
    expect(screen.queryByText(/Different/)).toBeNull();
    expect(db.from).not.toHaveBeenCalled();
  });

  test('the audit log says what changed', () => {
    const line = describeAudit(
      {
        action: 'stock.count',
        after: {
          by: 'Maria',
          products: 2,
          changed: 1,
          items: [{ name: 'Chips Classic', qty: -2 }],
        },
        reason: 'Snack shelf',
      } as unknown as AuditRecord,
      '',
    );
    expect(line.what).toBe('corrected the stock from Maria’s count of 2 products');
    expect(line.change).toBe('Chips Classic −2 · Snack shelf');
  });
});
