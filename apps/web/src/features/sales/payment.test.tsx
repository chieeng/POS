import 'fake-indexeddb/auto';
import { act, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { Product } from '@/features/catalog/data';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import type { BranchSettings, PaymentAccount } from '@/features/store/data';
import { BranchContext } from '@/features/store/data';
import {
  addToOutbox,
  resetOutboxForTests,
  watchOutboxItem,
  watchOutboxSales,
  type OutboxItem,
} from '@/lib/outbox';
import { reloadTable } from '@/lib/realtime';
import { useSession } from '@/stores/session';
import { useCart } from './cart';
import {
  checkout,
  CheckoutError,
  DEFAULT_SETTINGS,
  referenceUsedOnDevice,
  rememberedSettings,
  rememberSettings,
  settingsFrom,
  type CheckoutSettings,
} from './checkout';
import { completeSale } from './data';
import { SellPage } from './SellPage';
import { quickCash } from './totals';

const state = vi.hoisted(() => ({
  products: [] as Product[],
  accounts: [] as PaymentAccount[],
  discounts: [] as DiscountRule[],
  deals: [] as DealRule[],
}));

vi.mock('@/features/attendance/clock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/attendance/clock')>()),
  // Clocked in for the day: these tests are about selling (the gate has its own tests).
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
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: {} }));
vi.mock('@/lib/realtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/realtime')>()),
  reloadTable: vi.fn(),
}));
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'A1B2' }));
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  addToOutbox: vi.fn(),
  watchOutboxItem: vi.fn(() => () => undefined),
}));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  completeSale: vi.fn(),
}));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useProducts: () => ({ data: state.products, loading: false, error: false }),
  useCategories: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/store/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/store/data')>()),
  usePaymentAccounts: () => ({ data: state.accounts, loading: false, error: false }),
}));
vi.mock('@/features/deals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/deals/data')>()),
  useDeals: () => ({ data: state.deals, loading: false, error: false }),
}));
vi.mock('@/features/discounts/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/discounts/data')>()),
  useDiscounts: () => ({ data: state.discounts, loading: false, error: false }),
}));
vi.mock('@/features/drawer/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/drawer/data')>()),
  useDrawerToday: () => ({ data: null, loading: false, error: false, reload: () => {} }),
}));

const RICE: Product = {
  id: 'p2',
  sku: 'RICE',
  name: 'Rice',
  categoryId: 'c1',
  unit: 'kg',
  sellPrice: 99,
  stockQty: 10,
  reorderLevel: 0,
  active: true,
  photoKey: null,
};
const CHIPS: Product = {
  ...RICE,
  id: 'p1',
  sku: 'CK-12',
  name: 'Chips Classic',
  unit: 'pack',
  sellPrice: 45,
};

const BRANCH: BranchSettings = {
  id: 'main',
  name: 'Eragon Store',
  address: '12 Rizal St.',
  contact: '0917 000 0000',
  tin: null,
  receiptFooter: 'Salamat po!',
  vatRegistered: false,
  vatRate: 12,
  roundCash: true,
  idleLockMinutes: 15,
  returnWindowDays: 30,
  storeLat: null,
  storeLng: null,
  radiusM: 100,
  morningClockIn: '06:00',
  afternoonClockIn: '13:00',
  afternoonLine: '12:00',
  morningOutLine: '15:00',
  earliestOut: '18:00',
  graceMinutes: 15,
  lateDeduction: 'none',
  latePenalty: 0,
  paidMinutesPerDay: 480,
  afternoonDayCredit: 0.5,
  ownerClocksIn: false,
  features: {},
};

const GCASH: PaymentAccount = {
  id: 'a1',
  provider: 'gcash',
  label: 'Main GCash',
  number: '0917 123 4567',
  active: true,
};

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
}

function renderSell(branch: BranchSettings = BRANCH) {
  render(
    <MemoryRouter>
      <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
        <SellPage />
      </BranchContext.Provider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

/** The cart's own Pay (the bar over the products has one too). */
const payButton = (name: string) =>
  within(screen.getByRole('complementary', { name: 'Cart' })).getByRole('button', { name });

/** The slip: shown with change to give, one tap away when there is none. */
async function openSlip(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => expect(useCart.getState().lines).toEqual([]));
  const link = screen.queryByRole('button', { name: 'Slip' });
  if (link) await user.click(link);
  return screen.findByRole('article', { name: /^Slip / });
}

/** 1.25 kg of rice: ₱123.75, charged ₱124.00 in cash. */
async function cartWithRice(user: ReturnType<typeof userEvent.setup>) {
  act(() => useCart.getState().add('u1', RICE, 1.25));
  await user.click(payButton('Pay ₱123.75'));
  return screen.getByRole('dialog');
}

/** What this phone keeps right now. */
const onPhone = () =>
  new Promise<OutboxItem[]>((resolve) => {
    const stop = watchOutboxSales('u1', (items) => {
      resolve(items);
      setTimeout(() => stop());
    });
  });

beforeEach(async () => {
  vi.clearAllMocks();
  await resetOutboxForTests();
  localStorage.clear();
  sessionStorage.clear();
  useCart.setState({ uid: null, lines: [] });
  state.products = [RICE, CHIPS];
  state.accounts = [];
  state.discounts = [];
  state.deals = [];
  setOnline(true);
  vi.mocked(completeSale).mockResolvedValue({} as never);
  vi.mocked(addToOutbox).mockResolvedValue();
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u1',
      email: 'u@x.co',
      displayName: 'Test Two',
      role: 'sales',
      branchId: 'main',
      secondFactor: false,
      userCode: 'TT',
    },
  });
});

describe('back to the cart (the owner, Nov 29)', () => {
  test('"Back to the cart" opens the cart again with its lines and the same total', async () => {
    const user = userEvent.setup();
    renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Back to the cart' }));
    const cart = within(await screen.findByRole('dialog'));
    expect(cart.getByRole('heading', { name: 'Cart · 1 item' })).toBeInTheDocument();
    expect(cart.getByRole('button', { name: 'Pay ₱123.75' })).toBeInTheDocument();
    expect(useCart.getState().lines).toHaveLength(1);
  });
});

describe('faster selling (Dec 26, 2026)', () => {
  test('the bar pays at once', async () => {
    act(() => useCart.getState().add('u1', CHIPS, 1));
    const user = renderSell();
    const bar = screen.getByRole('button', { name: /^View cart/ }).parentElement!;
    await user.click(within(bar).getByRole('button', { name: 'Pay ₱45.00' }));
    expect(screen.getByLabelText('Total to pay ₱45.00')).toBeInTheDocument();
  });

  test('more than the stock on record is looked at in the cart first', async () => {
    act(() => useCart.getState().add('u1', CHIPS, 100000));
    const user = renderSell();
    const bar = screen.getByRole('button', { name: /^View cart/ }).parentElement!;
    expect(within(bar).queryByRole('button', { name: /^Pay/ })).toBeNull();
    await user.click(within(bar).getByRole('button', { name: 'Check stock' }));
    expect(within(screen.getByRole('dialog')).getByText(/will go to -/)).toBeInTheDocument();
  });

  test('no change to give: back to Sell with one line, and the slip one tap away', async () => {
    act(() => useCart.getState().add('u1', CHIPS, 1));
    const user = renderSell();
    await user.click(payButton('Pay ₱45.00'));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'Exact' }));
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText('No change · ₱45.00 saved')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New sale' })).toBeNull();
    expect(useCart.getState().lines).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Slip' }));
    expect(screen.getByRole('article', { name: /^Slip TT-/ })).toBeInTheDocument();
  });

  test('the line of the last sale goes when the next one is being paid', async () => {
    act(() => useCart.getState().add('u1', CHIPS, 1));
    const user = renderSell();
    await user.click(payButton('Pay ₱45.00'));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'Exact' }));
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText('No change · ₱45.00 saved')).toBeInTheDocument();
    act(() => useCart.getState().add('u1', CHIPS, 1));
    await user.click(payButton('Pay ₱45.00'));
    expect(screen.queryByText('No change · ₱45.00 saved')).toBeNull();
  });
});

describe('cash (POS-04)', () => {
  test('quick amounts: exact, then round amounts above it', () => {
    expect(quickCash(311)).toEqual([311, 320, 350, 400, 500, 1000]);
    expect(quickCash(124)).toEqual([124, 140, 150, 200, 500, 1000]);
    // Always smallest first (Dec 24, 2026: ₱60 stood before ₱50).
    expect(quickCash(49)).toEqual([49, 50, 60, 100, 500, 1000]);
    expect(quickCash(0)).toEqual([]);
  });

  test('before any cash is typed the box holds no amount and Change shows nothing (QA row 40)', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    const box = within(sheet).getByLabelText('Cash received');
    expect(box).toHaveValue('');
    expect(box.getAttribute('placeholder')).not.toMatch(/₱|\d/);
    expect(within(sheet).getByLabelText('Change')).toHaveTextContent(/^$/);
    await user.type(box, '200');
    expect(within(sheet).getByLabelText('Change')).toHaveTextContent('₱76.00');
  });

  test('cash below the total says how much is short, not Change ₱0.00', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    const box = within(sheet).getByLabelText('Cash received');
    await user.type(box, '120');
    expect(within(sheet).getByLabelText('Short')).toHaveTextContent('₱4.00');
    expect(within(sheet).queryByLabelText('Change')).toBeNull();
    await user.clear(box);
    await user.type(box, '124');
    expect(within(sheet).getByLabelText('Change')).toHaveTextContent('₱0.00');
    expect(within(sheet).queryByLabelText('Short')).toBeNull();
  });

  test('₱123.75 is charged ₱124.00; change shows as you type; the slip shows the rounding', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    expect(within(sheet).getByLabelText('Total to pay ₱124.00')).toBeInTheDocument();
    expect(within(sheet).getByText('Rounded from ₱123.75')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: '₱500' }));
    expect(within(sheet).getByLabelText('Change')).toHaveTextContent('₱376.00');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));

    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        receipt_no: expect.stringMatching(/^TT-\d{8}-A1B2-1$/),
        offline: false,
        round_cash: true,
        vat_rate: null,
        total: 124,
        lines: [{ product_id: 'p2', qty: 1.25, unit_price: 99 }],
        payments: [{ method: 'cash', amount: 500 }],
      }),
      'u1',
    );
    const slip = await openSlip(user);
    // Round 3: the change to give is the big number, first.
    expect(screen.getByText('Give change')).toBeInTheDocument();
    expect(screen.getByTestId('change')).toHaveTextContent('₱376.00');
    // The receipt number has a line of its own and never wraps (reviewer, Nov 8).
    expect(within(slip).getByText(/^Receipt TT-\d{8}-A1B2-1$/)).toHaveClass('whitespace-nowrap');
    for (const text of [
      'Eragon Store',
      '12 Rizal St.',
      '1.25 kg × ₱99.00',
      'Rounding',
      '+₱0.25',
      'Salesperson: Test Two',
      'Salamat po!',
      'This is not an official receipt',
    ]) {
      expect(within(slip).getByText(text)).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: /Share|Print/ })).toBeNull();
    expect(useCart.getState().lines).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'New sale' }));
    expect(screen.getByLabelText('Search name or SKU')).toBeInTheDocument();
  });

  test('not enough cash is refused before anything is sent', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.type(within(sheet).getByLabelText('Cash received'), '100');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(
      within(sheet).getByText('Enter the cash received: at least ₱124.00.'),
    ).toBeInTheDocument();
    expect(completeSale).not.toHaveBeenCalled();
  });

  test('with rounding off, cash is exact; with VAT on, the slip shows the VAT part (POS-07)', async () => {
    const user = renderSell({ ...BRANCH, roundCash: false, vatRegistered: true, vatRate: 12 });
    const sheet = await cartWithRice(user);
    expect(within(sheet).getByLabelText('Total to pay ₱123.75')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({ round_cash: false, vat_rate: 12, total: 123.75 }),
      'u1',
    );
    const slip = await openSlip(user);
    expect(within(slip).getByText('VAT 12% included')).toBeInTheDocument();
    expect(within(slip).getByText('₱13.26')).toBeInTheDocument();
    expect(within(slip).queryByText('Rounding')).toBeNull();
  });
});

describe('GCash and Maya (POS-04, POS-13)', () => {
  test('exact amount, reference required, one account picked automatically', async () => {
    state.accounts = [GCASH];
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'GCash' }));
    expect(within(sheet).getByLabelText('Total to pay ₱123.75')).toBeInTheDocument();
    expect(within(sheet).getByText('To Main GCash · 0917 123 4567')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(within(sheet).getByText('Enter the GCash reference number.')).toBeInTheDocument();
    await user.type(within(sheet).getByLabelText(/GCash reference no/), '1012 345 678');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 123.75,
        payments: [{ method: 'gcash', amount: 123.75, reference: '1012345678', account_id: 'a1' }],
      }),
      'u1',
    );
    const slip = await openSlip(user);
    expect(within(slip).getByText('GCash · Main GCash · Ref 1012345678')).toBeInTheDocument();
    expect(referenceUsedOnDevice('gcash', '1012345678')).toMatch(/^TT-/);
  });

  test('with several accounts, staff pick one', async () => {
    state.accounts = [
      GCASH,
      { ...GCASH, id: 'a2', label: 'Second GCash', number: '0918 222 3333' },
    ];
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'GCash' }));
    await user.type(within(sheet).getByLabelText(/GCash reference no/), 'AB1234');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(within(sheet).getByText('Choose the GCash account paid.')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('radio', { name: /Second GCash/ }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        payments: [expect.objectContaining({ account_id: 'a2', reference: 'AB1234' })],
      }),
      'u1',
    );
  });

  test('a reference used before on this phone is caught at once, even offline', async () => {
    localStorage.setItem(
      'pos.usedReferences',
      JSON.stringify([{ method: 'maya', reference: 'MY7788', receiptNo: 'TT-20261107-A1B2-3' }]),
    );
    setOnline(false);
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'Maya' }));
    await user.type(within(sheet).getByLabelText(/Maya reference no/), 'my 7788');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(within(sheet).getByText('Used on receipt TT-20261107-A1B2-3.')).toBeInTheDocument();
    expect(addToOutbox).not.toHaveBeenCalled();
  });

  test('online, the server finds it on another sale: shown at the field, the cart is kept', async () => {
    vi.mocked(completeSale).mockRejectedValue({
      code: 'P0001',
      message: 'duplicate_reference',
      details: '1012345678',
    });
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'GCash' }));
    await user.type(within(sheet).getByLabelText(/GCash reference no/), '1012345678');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(
      await within(sheet).findByText('Reference 1012345678 is already used.'),
    ).toBeInTheDocument();
    expect(useCart.getState().lines).toHaveLength(1);
    expect(addToOutbox).not.toHaveBeenCalled();
  });
});

describe('a price the store changed (POS-14)', () => {
  test.each([
    ['price_changed', 'Price changed. Check the new total.'],
    ['discount_changed', 'Discount changed. Check the new total.'],
    ['deal_changed', 'Deal changed. Check the new total.'],
  ])('online, %s: said so, prices load again, nothing is sold or kept', async (message, words) => {
    vi.mocked(completeSale).mockRejectedValue({ code: 'P0001', message, status: 400 });
    vi.mocked(reloadTable).mockClear();
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'GCash' }));
    await user.type(within(sheet).getByLabelText(/GCash reference no/), '1012345678');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await within(sheet).findByText(words)).toBeInTheDocument();
    expect(vi.mocked(reloadTable).mock.calls.map(([table]) => table)).toEqual([
      'products',
      'discounts',
      'deals',
    ]);
    expect(useCart.getState().lines).toHaveLength(1);
    expect(await onPhone()).toEqual([]);
  });
});

describe('split (POS-04)', () => {
  test('Maya ₱50 and the rest in cash, rounded; covered, then completed', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'Split' }));
    await user.selectOptions(within(sheet).getByLabelText('Method, line 2'), 'maya');
    await user.type(within(sheet).getByLabelText('Amount, line 2'), '50');
    await user.type(within(sheet).getByLabelText(/Maya reference no/), 'MY-7788');
    expect(within(sheet).getByRole('status')).toHaveTextContent('Left to pay ₱74.00');
    // Some of the cash typed: the error asks for what is still missing, as the line below says.
    await user.type(within(sheet).getByLabelText('Amount, line 1'), '30');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(within(sheet).getByRole('status')).toHaveTextContent('Left to pay ₱44.00');
    expect(within(sheet).getByRole('alert')).toHaveTextContent('₱44.00 is still to be paid.');
    // More than the total, by Maya alone.
    await user.clear(within(sheet).getByLabelText('Amount, line 2'));
    await user.type(within(sheet).getByLabelText('Amount, line 2'), '150');
    expect(within(sheet).getByRole('status')).toHaveTextContent('Over by ₱56.25');
    await user.clear(within(sheet).getByLabelText('Amount, line 2'));
    await user.type(within(sheet).getByLabelText('Amount, line 2'), '50');
    await user.clear(within(sheet).getByLabelText('Amount, line 1'));
    await user.type(within(sheet).getByLabelText('Amount, line 1'), '100');
    expect(within(sheet).getByRole('status')).toHaveTextContent('Fully covered');
    expect(within(sheet).getByRole('status')).toHaveTextContent('Change ₱26.00');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 124,
        payments: [
          { method: 'cash', amount: 100 },
          { method: 'maya', amount: 50, reference: 'MY-7788', account_id: null },
        ],
      }),
      'u1',
    );
  });
});

const THREE_FOR_100: DealRule = {
  id: 'q1',
  name: 'Chips 3 for ₱100',
  kind: 'quantity',
  price: 100,
  setSize: 3,
  productIds: ['p1'],
  qtys: [],
  active: true,
};

describe('preset discounts (POS-03)', () => {
  const SUKI: DiscountRule = {
    id: 'd1',
    name: 'Suki 10%',
    kind: 'percent',
    value: 10,
    appliesTo: 'all',
    categoryIds: [],
    productIds: [],
    active: true,
  };
  const GRAINS: DiscountRule = {
    ...SUKI,
    id: 'd2',
    name: 'Grains ₱10/kg',
    kind: 'fixed',
    value: 10,
    appliesTo: 'products',
    productIds: ['p2'],
  };

  async function chipsInCart() {
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 3));
    return within(await screen.findByRole('complementary', { name: 'Cart' }));
  }

  test('no presets for a product: no Discount button', async () => {
    state.discounts = [GRAINS];
    renderSell();
    const cart = await chipsInCart();
    expect(cart.queryByRole('button', { name: /Discount for/ })).toBeNull();
  });

  test('staff pick a preset; the cart shows subtotal, discount and total', async () => {
    state.discounts = [SUKI, GRAINS];
    const user = renderSell();
    const cart = await chipsInCart();
    await user.click(cart.getByRole('button', { name: 'Discount for Chips Classic' }));
    const picker = within(screen.getByRole('dialog'));
    expect(picker.getByText('Chips Classic · 3 packs · ₱135.00')).toBeInTheDocument();
    // Only the presets that fit chips: not the rice one.
    expect(picker.getAllByRole('radio').map((radio) => radio.textContent)).toEqual([
      'No discount',
      'Suki 10%−₱13.50',
    ]);
    await user.click(picker.getByRole('radio', { name: /Suki 10%/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(cart.getByText('Suki 10% · −₱13.50')).toBeInTheDocument();
    expect(cart.getByText('Subtotal').nextSibling).toHaveTextContent('₱135.00');
    expect(cart.getByText('Discount', { selector: 'span' }).nextSibling).toHaveTextContent(
      '−₱13.50',
    );
    expect(cart.getByRole('button', { name: 'Pay ₱121.50' })).toBeInTheDocument();

    // "No discount" takes it off again.
    await user.click(cart.getByRole('button', { name: 'Discount for Chips Classic' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('radio', { name: /No discount/ }),
    );
    expect(cart.getByRole('button', { name: 'Pay ₱135.00' })).toBeInTheDocument();
  });

  test('the sale carries the preset; cash rounds after the discount; the slip shows it', async () => {
    state.discounts = [SUKI];
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 3));
    act(() => useCart.getState().setDiscount('p1', 'd1'));
    const user = renderSell();
    await user.click(payButton('Pay ₱121.50'));
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByLabelText('Total to pay ₱122.00')).toBeInTheDocument();
    // The line under it rounds the total after the discount, not the subtotal (the Tester,
    // Nov 29, 2026: it said ₱142.00 for a ₱128.80 total).
    expect(sheet.getByText('Rounded from ₱121.50')).toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Exact' }));
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));

    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 122,
        lines: [{ product_id: 'p1', qty: 3, unit_price: 45, discount_id: 'd1', discount: 13.5 }],
        payments: [{ method: 'cash', amount: 122 }],
      }),
      'u1',
    );
    const slip = within(await openSlip(user));
    expect(slip.getByText(/3 × ₱45.00 · Suki 10% −₱13.50/)).toBeInTheDocument();
    expect(slip.getByText('Subtotal').nextSibling).toHaveTextContent('₱135.00');
    expect(slip.getByText('Discount').nextSibling).toHaveTextContent('−₱13.50');
    expect(slip.getByText('Rounding').nextSibling).toHaveTextContent('+₱0.50');
    expect(slip.getByText('Total').nextSibling).toHaveTextContent('₱122.00');
    // Exact cash: the big text says "No change", where staff look for the change (Nov 29).
    expect(screen.getByText('No change')).toBeInTheDocument();
  });

  // The review of Dec 19, 2026 (A1): GCash and Maya asked for the price before the discount.
  test.each([
    ['GCash', 'gcash', 'online', 'discount', 121.5, 13.5],
    ['GCash', 'gcash', 'offline', 'discount', 121.5, 13.5],
    ['Maya', 'maya', 'online', 'discount', 121.5, 13.5],
    ['Maya', 'maya', 'offline', 'discount', 121.5, 13.5],
    ['GCash', 'gcash', 'online', 'deal', 100, 35],
    ['GCash', 'gcash', 'offline', 'deal', 100, 35],
    ['Maya', 'maya', 'online', 'deal', 100, 35],
    ['Maya', 'maya', 'offline', 'deal', 100, 35],
  ] as const)('%s (%s) %s with a %s asks for what is due after it', async (...row) => {
    const [label, method, connection, kind, due, off] = row;
    setOnline(connection === 'online');
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 3));
    if (kind === 'discount') {
      state.discounts = [SUKI];
      act(() => useCart.getState().setDiscount('p1', 'd1'));
    } else {
      state.deals = [THREE_FOR_100];
      act(() => useCart.getState().applyDeal('q1', ['p1']));
    }
    const user = renderSell();
    await user.click(payButton(`Pay ₱${due.toFixed(2)}`));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('radio', { name: label }));
    expect(sheet.getByLabelText(`Total to pay ₱${due.toFixed(2)}`)).toBeInTheDocument();
    await user.type(sheet.getByLabelText(/reference no/), '1012345678');
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));
    await openSlip(user);
    const sent =
      connection === 'online'
        ? vi.mocked(completeSale).mock.calls[0]![0]
        : vi.mocked(addToOutbox).mock.calls[0]![0].payload;
    expect(sent).toMatchObject({
      total: due,
      lines: [{ product_id: 'p1', qty: 3, unit_price: 45, discount: off }],
      payments: [{ method, amount: due, reference: '1012345678' }],
    });
  });

  test('VAT is of what the customer pays for the goods, after the discount', async () => {
    state.discounts = [SUKI];
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 2));
    act(() => useCart.getState().setDiscount('p1', 'd1'));
    const user = renderSell({ ...BRANCH, vatRegistered: true, roundCash: false });
    await user.click(payButton('Pay ₱81.00'));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'Exact' }));
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));
    const slip = within(await openSlip(user));
    // ₱81.00 × 12 ÷ 112 = ₱8.68
    expect(slip.getByText('VAT 12% included').nextSibling).toHaveTextContent('₱8.68');
  });

  test('a preset switched off meanwhile drops off the line', async () => {
    state.discounts = [{ ...SUKI, active: false }];
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setDiscount('p1', 'd1'));
    renderSell();
    expect(payButton('Pay ₱45.00')).toBeInTheDocument();
  });

  test('the presets are remembered for offline sales', () => {
    state.discounts = [SUKI, { ...GRAINS, active: false }];
    renderSell();
    expect(rememberedSettings().discounts.map((rule) => rule.name)).toEqual(['Suki 10%']);
  });
});

describe('package deals (POS-03)', () => {
  const DEAL: DealRule = {
    id: 'q1',
    name: 'Chips 3 for ₱100',
    kind: 'quantity',
    price: 100,
    setSize: 3,
    productIds: ['p1'],
    qtys: [],
    active: true,
  };

  // The owner, Dec 26, 2026: a deal is not offered right away; it waits in the cart.
  test('a deal that fits never takes the place of Pay in the bar', () => {
    state.deals = [DEAL];
    act(() => useCart.getState().add('u1', CHIPS, 3));
    renderSell();
    expect(payButton('Pay ₱135.00')).toBeInTheDocument();
    expect(screen.queryByText('See deal')).toBeNull();
  });

  test('the cart offers a deal at a full set; staff apply it; it goes to the server and slip', async () => {
    state.deals = [DEAL];
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 4));
    const user = renderSell();
    const cart = within(await screen.findByRole('complementary', { name: 'Cart' }));
    const deals = within(cart.getByRole('region', { name: 'Deals' }));
    expect(deals.getByText('Chips 3 for ₱100')).toBeInTheDocument();
    expect(deals.getByText('3 for ₱100.00 · save ₱35.00')).toBeInTheDocument();
    // Never applied by itself.
    expect(cart.getByRole('button', { name: 'Pay ₱180.00' })).toBeInTheDocument();

    await user.click(deals.getByRole('button', { name: 'Apply Chips 3 for ₱100' }));
    expect(deals.getByText('1 set')).toBeInTheDocument();
    expect(deals.getByText('−₱35.00')).toBeInTheDocument();
    // Round 3: the saving shows once, as "Deals", and the line says it is in the deal.
    expect(cart.getByText('Deals', { selector: 'span' }).nextSibling).toHaveTextContent('−₱35.00');
    expect(cart.getByText('In deal')).toBeInTheDocument();
    // 4 packs: one set of 3 for ₱100 and one at ₱45.
    await user.click(cart.getByRole('button', { name: 'Pay ₱145.00' }));
    const sheet = within(screen.getByRole('dialog'));
    await user.click(sheet.getByRole('button', { name: 'Exact' }));
    await user.click(sheet.getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).toHaveBeenCalledWith(
      expect.objectContaining({
        total: 145,
        lines: [{ product_id: 'p1', qty: 4, unit_price: 45, deal_id: 'q1', discount: 35 }],
      }),
      'u1',
    );
    // Exact cash: straight back to Sell, the slip one tap away.
    const slip = within(await openSlip(user));
    expect(slip.getByText(/4 × ₱45.00 · Chips 3 for ₱100 −₱35.00/)).toBeInTheDocument();
    // The slip shows the deal as "Deals", apart from preset discounts (the owner, Nov 27).
    expect(slip.getByText('Deals').nextSibling).toHaveTextContent('−₱35.00');
    expect(slip.queryByText('Discount')).toBeNull();
  });

  test('Remove takes the deal off; a line in a deal offers no discount until then', async () => {
    state.deals = [DEAL];
    state.discounts = [
      {
        id: 'd1',
        name: 'Suki 10%',
        kind: 'percent',
        value: 10,
        appliesTo: 'all',
        categoryIds: [],
        productIds: [],
        active: true,
      },
    ];
    act(() => useCart.getState().add('u1', CHIPS, 1));
    act(() => useCart.getState().setQty('p1', 3));
    act(() => useCart.getState().applyDeal('q1', ['p1']));
    const user = renderSell();
    const cart = within(await screen.findByRole('complementary', { name: 'Cart' }));
    expect(cart.getByRole('button', { name: 'Pay ₱100.00' })).toBeInTheDocument();
    await user.click(cart.getByRole('button', { name: 'Remove Chips 3 for ₱100' }));
    expect(cart.getByRole('button', { name: 'Pay ₱135.00' })).toBeInTheDocument();

    act(() => useCart.getState().applyDeal('q1', ['p1']));
    // No double discount (the owner, Nov 27): a line in a deal has no Discount button.
    expect(cart.queryByRole('button', { name: 'Discount for Chips Classic' })).toBeNull();
    expect(cart.getByText('In deal')).toBeInTheDocument();
    await user.click(cart.getByRole('button', { name: 'Remove Chips 3 for ₱100' }));
    await user.click(cart.getByRole('button', { name: 'Discount for Chips Classic' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: /Suki 10%/ }));
    expect(useCart.getState().lines[0]).toEqual({ productId: 'p1', qty: 3, discountId: 'd1' });
    expect(cart.getByRole('button', { name: 'Pay ₱121.50' })).toBeInTheDocument();
  });

  test('a deal is remembered for offline sales', () => {
    state.deals = [DEAL, { ...DEAL, id: 'q2', name: 'Old', active: false }];
    renderSell();
    expect(rememberedSettings().deals.map((rule) => rule.name)).toEqual(['Chips 3 for ₱100']);
  });
});

describe('offline and lost connections (NFR-02, POS-06)', () => {
  test('offline, the sale waits on the phone and the slip says so', async () => {
    setOnline(false);
    const user = renderSell();
    const sheet = await cartWithRice(user);
    expect(within(sheet).getByText(/Offline: kept here/)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(completeSale).not.toHaveBeenCalled();
    expect(addToOutbox).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'sale',
        uid: 'u1',
        payload: expect.objectContaining({ offline: true, total: 124 }),
      }),
    );
    expect(await screen.findByText(/Saved on this phone/)).toBeInTheDocument();
  });

  test('once the outbox sends it, the slip says it was sent; a refusal says so too', async () => {
    setOnline(false);
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Saved on this phone/)).toBeInTheDocument();

    const saleId = vi.mocked(addToOutbox).mock.calls[0]![0].id;
    const [watchedId, report] = vi.mocked(watchOutboxItem).mock.calls.at(-1)!;
    expect(watchedId).toBe(saleId);

    act(() => report({ status: 'needsAttention', error: 'Reference already used.' }));
    expect(screen.getByText('The store refused this sale')).toBeInTheDocument();
    expect(screen.getByText(/Reference already used\./)).toBeInTheDocument();

    act(() => report(null));
    expect(screen.getByText('Sent to the store.')).toBeInTheDocument();
    expect(screen.queryByText(/Saved on this phone/)).toBeNull();
    expect(screen.queryByText(/don.t sign out/)).toBeNull();
  });

  test('a sale sent at once has no note and does not watch the outbox', async () => {
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    await openSlip(user);
    expect(screen.queryByText(/Saved on this phone|Sent to the store/)).toBeNull();
    expect(watchOutboxItem).not.toHaveBeenCalled();
  });

  test('the connection drops while sending: kept in the outbox with the same id', async () => {
    vi.mocked(completeSale).mockRejectedValue(new TypeError('Failed to fetch'));
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Saved on this phone/)).toBeInTheDocument();
    const sent = vi.mocked(completeSale).mock.calls[0]![0];
    expect(await onPhone()).toMatchObject([
      { id: sent.id, status: 'waiting', payload: { offline: true, total: 124 } },
    ]);
  });

  // The review of Dec 19, 2026 (A2): staff saw "try again", and a second sale could be recorded.
  test('a short server problem: the slip shows, and the sale waits on the phone once', async () => {
    vi.mocked(completeSale).mockRejectedValue({ status: 503, message: 'Service Unavailable' });
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await screen.findByText(/Saved on this phone/)).toBeInTheDocument();
    expect(await onPhone()).toHaveLength(1);
  });
});

describe('while a sale is being saved (the review of Dec 19, 2026, A5)', () => {
  test('it is on the phone first; Back and close do nothing; then it leaves the phone', async () => {
    let answer!: () => void;
    vi.mocked(completeSale).mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({} as never);
      }),
    );
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await within(sheet).findByRole('button', { name: 'Saving…' })).toBeDisabled();
    await waitFor(() => expect(completeSale).toHaveBeenCalled());
    const sent = vi.mocked(completeSale).mock.calls[0]![0];
    expect(await onPhone()).toMatchObject([{ id: sent.id, status: 'waiting' }]);

    expect(within(sheet).getByRole('button', { name: 'Back to the cart' })).toBeDisabled();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeInTheDocument();

    act(() => answer());
    await openSlip(user);
    expect(await onPhone()).toEqual([]);
    expect(completeSale).toHaveBeenCalledTimes(1);
  });

  test('a refused reference is corrected with the customer there; nothing stays behind', async () => {
    vi.mocked(completeSale).mockRejectedValueOnce({
      status: 400,
      code: 'P0001',
      message: 'duplicate_reference',
      details: '1012345678',
    });
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('radio', { name: 'GCash' }));
    const field = within(sheet).getByLabelText(/GCash reference no/);
    await user.type(field, '1012345678');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await within(sheet).findByText(/is already used/)).toBeInTheDocument();
    expect(await onPhone()).toEqual([]);

    await user.clear(field);
    await user.type(field, '1012345679');
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    await openSlip(user);
    expect(await onPhone()).toEqual([]);
  });

  test('no answer, and the phone cannot keep it: trying again sends the very same sale', async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('full');
    });
    vi.mocked(completeSale).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = renderSell();
    const sheet = await cartWithRice(user);
    await user.click(within(sheet).getByRole('button', { name: 'Exact' }));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    expect(await within(sheet).findByText(/Not saved\. Connect/)).toBeInTheDocument();
    // It did arrive: the stock on the screen went down meanwhile. It is still the same sale.
    state.products = [{ ...RICE, stockQty: RICE.stockQty - 1 }, CHIPS];
    act(() => useCart.setState((cart) => ({ lines: [...cart.lines] })));
    await user.click(within(sheet).getByRole('button', { name: 'Complete sale' }));
    await openSlip(user);
    put.mockRestore();
    const [first, second] = vi.mocked(completeSale).mock.calls;
    expect(second![0]).toEqual(first![0]);
  });

  test('the app closed while saving: the cart is emptied and staff are told', async () => {
    const { addToOutbox: keep } =
      await vi.importActual<typeof import('@/lib/outbox')>('@/lib/outbox');
    setOnline(false);
    await keep({ id: 's9', kind: 'sale', uid: 'u1', branchId: 'main', payload: { total: 45 } });
    const { default: Dexie } = await import('dexie');
    const db = await new Dexie('pos-outbox').open();
    await db.table('items').update('s9', { busyUntil: Date.now() + 30_000 });
    db.close();
    act(() => useCart.getState().add('u1', CHIPS, 1));
    renderSell();
    expect(await screen.findByText(/Last sale is saved/)).toBeInTheDocument();
    expect(useCart.getState().lines).toEqual([]);
    expect(await onPhone()).toMatchObject([{ id: 's9', status: 'waiting' }]);
  });
});

describe('checkout settings and refusals', () => {
  test('the store settings are remembered for offline sales; defaults: round cash, no VAT', () => {
    expect(rememberedSettings()).toEqual(DEFAULT_SETTINGS);
    const settings = settingsFrom({ ...BRANCH, vatRegistered: true }, [
      GCASH,
      { ...GCASH, id: 'x', active: false },
    ]);
    expect(settings).toMatchObject({ vatRate: 12, roundCash: true, accounts: [{ id: 'a1' }] });
    rememberSettings(settings);
    expect(rememberedSettings()).toEqual(settings);
  });

  test('without a user code the device cannot number receipts yet', async () => {
    const settings: CheckoutSettings = DEFAULT_SETTINGS;
    await expect(
      checkout({
        uid: 'u1',
        branchId: 'main',
        userCode: undefined,
        salesperson: 'X',
        settings,
        lines: [{ product: CHIPS, qty: 1 }],
        payments: [{ method: 'cash', amount: 45 }],
        online: true,
      }),
    ).rejects.toEqual(new CheckoutError('no_user_code'));
  });
});
