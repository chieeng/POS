import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Product } from '@/features/catalog/data';
import type { DealRule } from '@/features/deals/rules';
import { BranchContext, type BranchSettings } from '@/features/store/data';
import { forgetDeviceNotes, HELD_SALES_KEY } from '@/lib/deviceNotes';
import { useSession } from '@/stores/session';
import { useCart } from './cart';
import { heldFor, MAX_HELD, useHeldSales } from './held';
import { SellPage } from './SellPage';

const state = vi.hoisted(() => ({
  products: [] as Product[],
  loading: false,
  error: false,
  deals: [] as DealRule[],
}));
const rpc = vi.hoisted(() => vi.fn());

vi.mock('@/features/attendance/clock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/attendance/clock')>()),
  useClockState: () => ({
    loading: false,
    canClock: true,
    record: null,
    rules: null,
    storeLocationSet: true,
    waitingIn: null,
    waitingOut: null,
    refused: null,
    clockedIn: true,
    clockedOut: false,
    reload: () => undefined,
  }),
}));
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({
    data: state.products,
    loading: state.loading,
    error: state.error,
  }),
  useCategories: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/store/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/store/data')>()),
  usePaymentAccounts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/deals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/deals/data')>()),
  useDeals: () => ({ data: state.deals, loading: false, error: false }),
}));
vi.mock('@/features/discounts/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/discounts/data')>()),
  useDiscounts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/drawer/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/drawer/data')>()),
  useDrawerToday: () => ({
    data: { today: '2026-12-19', session: { status: 'open' }, staleOpen: false, stale: null },
    loading: false,
    error: false,
    reload: () => {},
  }),
}));

const product = (overrides: Partial<Product>): Product => ({
  id: 'p1',
  sku: 'CK-12',
  name: 'Chips Classic',
  categoryId: 'c1',
  unit: 'pack',
  sellPrice: 45,
  stockQty: 20,
  reorderLevel: 0,
  active: true,
  photoKey: null,
  ...overrides,
});
const CHIPS = product({});
const COLA = product({ id: 'p3', sku: 'COLA', name: 'Cola 1.5 L', sellPrice: 75 });

function signInAs(uid = 'u1') {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid,
      email: 'u@x.co',
      displayName: 'User',
      role: 'sales',
      branchId: 'main',
      secondFactor: false,
    },
  });
}

/** The page with the Held sales switch ON or OFF. */
function page(on: boolean) {
  const branch = { id: 'main', features: on ? { heldSales: true } : {} } as BranchSettings;
  return (
    <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
      <MemoryRouter>
        <SellPage />
      </MemoryRouter>
    </BranchContext.Provider>
  );
}
const tapProduct = (user: ReturnType<typeof userEvent.setup>, name: RegExp) =>
  user.click(
    within(screen.getByRole('list', { name: 'Products' })).getAllByRole('button', { name })[0]!,
  );
const cart = () => within(screen.getByRole('complementary', { name: 'Cart' }));
/** The cart sheet, open after Resume. */
const cartSheet = async () => within(await screen.findByRole('dialog', { name: /^Cart/ }));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  rpc.mockReset();
  useCart.setState({ uid: null, lines: [] });
  useHeldSales.setState({ uid: null, held: [] });
  state.products = [CHIPS, COLA];
  state.loading = false;
  state.error = false;
  state.deals = [];
  signInAs();
});

describe('held sales (POS-05)', () => {
  test('with the switch OFF nothing shows, even when sales were held before', async () => {
    useHeldSales.getState().hold('u1', [{ productId: 'p1', qty: 1, name: 'Chips', price: 45 }], 45);
    const user = userEvent.setup();
    render(page(false));
    await tapProduct(user, /Chips Classic/);
    expect(screen.queryByText(/held/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /hold/i })).toBeNull();
  });

  test('hold empties the cart, keeps the sale on the phone only, and resume brings it back', async () => {
    const user = userEvent.setup();
    render(page(true));
    await tapProduct(user, /Chips Classic/);
    await tapProduct(user, /Chips Classic/);
    await user.click(cart().getByRole('button', { name: 'Hold this sale' }));
    expect(cart().getByText(/The cart is empty/)).toBeInTheDocument();
    expect(localStorage.getItem(HELD_SALES_KEY)).toContain('p1');
    expect(rpc).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    const sheet = within(await screen.findByRole('dialog'));
    expect(sheet.getByText('2 Chips Classic')).toBeInTheDocument();
    expect(sheet.getByText('₱90.00')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: /^Resume/ }));
    expect((await cartSheet()).getByLabelText('Quantity of Chips Classic')).toHaveTextContent('2');
    expect(screen.queryByRole('button', { name: /^Held sales/ })).toBeNull();
    expect(heldFor(useHeldSales.getState(), 'u1')).toHaveLength(0);
  });

  // QA of Dec 21, 2026 (#17): nothing said the sale was held. The green line at the top does.
  test('holding says so in the green line', async () => {
    const user = userEvent.setup();
    render(page(true));
    await tapProduct(user, /Chips Classic/);
    await user.click(cart().getByRole('button', { name: 'Hold this sale' }));
    expect(await screen.findByText('Sale held.')).toBeInTheDocument();
  });

  // The review of Dec 19, 2026: the held sale was removed and the cart came back empty.
  test.each([
    ['still loading', { loading: true, error: false }],
    ['failed to load', { loading: false, error: true }],
  ])('no Resume while the products are %s; the held sale stays', async (_name, products) => {
    useHeldSales
      .getState()
      .hold('u1', [{ productId: 'p1', qty: 2, name: 'Chips Classic', price: 45 }], 90);
    Object.assign(state, products, { products: [] });
    const user = userEvent.setup();
    const { rerender } = render(page(true));
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    const sheet = within(await screen.findByRole('dialog'));
    const resume = sheet.getByRole('button', { name: /^Resume/ });
    expect(resume).toBeDisabled();
    expect(sheet.getByText('Loading products…')).toBeInTheDocument();
    // What it was when held, not ₱0.00.
    expect(sheet.getByText('₱90.00')).toBeInTheDocument();
    await user.click(resume);
    expect(heldFor(useHeldSales.getState(), 'u1')).toHaveLength(1);

    Object.assign(state, { products: [CHIPS, COLA], loading: false, error: false });
    rerender(page(true));
    await user.click(sheet.getByRole('button', { name: /^Resume/ }));
    expect((await cartSheet()).getByLabelText('Quantity of Chips Classic')).toHaveTextContent('2');
  });

  test("today's price applies, and the changed price is shown before and after resuming", async () => {
    const user = userEvent.setup();
    const { rerender } = render(page(true));
    await tapProduct(user, /Chips Classic/);
    await user.click(cart().getByRole('button', { name: 'Hold this sale' }));
    state.products = [product({ sellPrice: 47.5 }), COLA];
    rerender(page(true));
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    const sheet = within(await screen.findByRole('dialog'));
    expect(sheet.getByText('₱47.50')).toBeInTheDocument();
    expect(sheet.getByText('was ₱45.00')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: /^Resume/ }));
    expect((await cartSheet()).getByText(/was ₱45.00 when held/)).toBeInTheDocument();
    expect((await cartSheet()).getByRole('button', { name: 'Pay ₱47.50' })).toBeInTheDocument();
  });

  test('a deal switched off since no longer takes anything off, and the cart says so', async () => {
    state.deals = [
      {
        id: 'd1',
        name: '2 for 80',
        kind: 'quantity',
        price: 80,
        setSize: 2,
        productIds: ['p1'],
        qtys: [],
        active: true,
      },
    ];
    useHeldSales
      .getState()
      .hold(
        'u1',
        [{ productId: 'p1', qty: 2, name: 'Chips Classic', price: 45, dealId: 'd1' }],
        80,
      );
    state.deals = [];
    const user = userEvent.setup();
    render(page(true));
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /^Resume/ }),
    );
    expect((await cartSheet()).getByText(/A deal or discount has ended/)).toBeInTheDocument();
    // Said once: the page behind the cart doesn't repeat it.
    expect(screen.getAllByText(/A deal or discount has ended/)).toHaveLength(1);
    expect((await cartSheet()).getByRole('button', { name: 'Pay ₱90.00' })).toBeInTheDocument();
  });

  test('an item no longer sold is left out, by name', async () => {
    useHeldSales.getState().hold(
      'u1',
      [
        { productId: 'p1', qty: 1, name: 'Chips Classic', price: 45 },
        { productId: 'p3', qty: 1, name: 'Cola 1.5 L', price: 75 },
      ],
      120,
    );
    state.products = [CHIPS, { ...COLA, active: false }];
    const user = userEvent.setup();
    render(page(true));
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /^Resume/ }),
    );
    expect((await cartSheet()).getByText(/No longer sold: Cola 1.5 L/)).toBeInTheDocument();
    expect((await cartSheet()).getByRole('button', { name: 'Pay ₱45.00' })).toBeInTheDocument();
  });

  test('resuming with items in the cart holds those instead', async () => {
    useHeldSales.getState().hold('u1', [{ productId: 'p3', qty: 1, name: 'Cola', price: 75 }], 75);
    const user = userEvent.setup();
    render(page(true));
    await tapProduct(user, /Chips Classic/);
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: /^Resume/ }),
    );
    expect((await cartSheet()).getByRole('button', { name: 'Pay ₱75.00' })).toBeInTheDocument();
    const held = heldFor(useHeldSales.getState(), 'u1');
    expect(held.map((sale) => sale.lines[0]?.productId)).toEqual(['p1']);
    expect((await cartSheet()).getByText(/The sale in the cart was held/)).toBeInTheDocument();
  });

  test(`at most ${MAX_HELD} on a phone`, async () => {
    for (let i = 0; i < MAX_HELD; i++) {
      expect(
        useHeldSales.getState().hold('u1', [{ productId: 'p1', qty: 1, name: 'C', price: 45 }], 45),
      ).toBe(true);
    }
    expect(
      useHeldSales.getState().hold('u1', [{ productId: 'p1', qty: 1, name: 'C', price: 45 }], 45),
    ).toBe(false);
    const user = userEvent.setup();
    render(page(true));
    await tapProduct(user, /Chips Classic/);
    await user.click(cart().getByRole('button', { name: 'Hold this sale' }));
    expect(cart().getByText('10 sales are held. Finish or delete one.')).toBeInTheDocument();
    // Nothing was held and the cart is as it was.
    expect(heldFor(useHeldSales.getState(), 'u1')).toHaveLength(MAX_HELD);
    expect(cart().getByRole('button', { name: 'Pay ₱45.00' })).toBeInTheDocument();
  });

  test('deleting one asks first', async () => {
    useHeldSales.getState().hold('u1', [{ productId: 'p1', qty: 1, name: 'C', price: 45 }], 45);
    const user = userEvent.setup();
    render(page(true));
    await user.click(screen.getByRole('button', { name: 'Held sales · 1' }));
    await user.click(await screen.findByRole('button', { name: /^Delete the sale held/ }));
    expect(heldFor(useHeldSales.getState(), 'u1')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(heldFor(useHeldSales.getState(), 'u1')).toHaveLength(0);
  });

  test('sign-out deletes them, from the phone and from memory; another user never sees them', () => {
    useHeldSales.getState().hold('u1', [{ productId: 'p1', qty: 1, name: 'C', price: 45 }], 45);
    expect(heldFor(useHeldSales.getState(), 'u2')).toEqual([]);
    act(() => {
      useSession.getState().setSignedOut();
      forgetDeviceNotes();
    });
    expect(localStorage.getItem(HELD_SALES_KEY)).toBeNull();
    signInAs();
    expect(heldFor(useHeldSales.getState(), 'u1')).toEqual([]);
  });
});
