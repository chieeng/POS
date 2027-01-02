import { configure, render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Role } from '@/features/auth/roles';
import { useSession, type SessionUser } from '@/stores/session';
import { routes } from './router';

// Every page is loaded on first use, which takes longer than 1 second on a busy computer.
configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 30_000 });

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
// This page's part of the app did not download.
vi.mock('./stockPages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./stockPages')>()),
  get StockReceiptPage(): never {
    throw new Error('Failed to fetch dynamically imported module');
  },
}));
vi.mock('@/lib/supabase', () => ({
  env: {},
  supabase: { rpc: () => new Promise(() => undefined) },
  passwordLinkFailed: false,
}));
vi.mock('@/lib/device', () => ({
  registerDevice: vi.fn(() => Promise.resolve()),
  getDeviceTag: () => 'A1B2',
}));
vi.mock('@/features/users/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/users/data')>()),
  useUsers: () => ({ data: [], loading: false, error: false }),
  useDevices: () => ({ data: [], loading: false, error: false }),
  useAuditLogs: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/needsLook/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/needsLook/data')>()),
  useNeedsALook: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/stock/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/stock/data')>()),
  useStockReceipts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/approvals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/approvals/data')>()),
  useApprovalRequests: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/catalog/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/data')>()),
  useCategories: () => ({ data: [], loading: false, error: false }),
  useSuppliers: () => ({ data: [], loading: false, error: false }),
  useProducts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/store/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/store/data')>()),
  useBranchQuery: () => ({ data: [], loading: false, error: false }),
  usePaymentAccounts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/store/places', async (importOriginal) => {
  const places = { data: [], loading: false, error: false };
  return {
    ...(await importOriginal<typeof import('@/features/store/places')>()),
    useWorkPlaces: () => places,
    usePickedPlace: () => ({ places, place: null, choose: () => undefined }),
  };
});
vi.mock('@/features/deals/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/deals/data')>()),
  useDeals: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/discounts/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/discounts/data')>()),
  useDiscounts: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/drawer/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/drawer/data')>()),
  useDrawerToday: () => ({ data: null, loading: false, error: false, reload: () => undefined }),
}));
vi.mock('@/features/drawer/DrawerPage', () => ({ DrawerPage: () => <h1>Cash drawer</h1> }));
vi.mock('@/features/backups/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/backups/data')>()),
  useBackups: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/auth/authService', () => ({
  signIn: vi.fn(),
  verifyTotp: vi.fn(),
  signOutUser: vi.fn(),
  confirmPassword: vi.fn(),
  startTotpEnrollment: vi.fn(() => new Promise(() => {})),
  finishTotpEnrollment: vi.fn(),
  cancelSecondStep: vi.fn(),
  pendingSecondStep: vi.fn(() => Promise.resolve(null)),
  setNewPassword: vi.fn(),
}));

function userWith(role: Role, secondFactor = role === 'owner'): SessionUser {
  return {
    uid: 'u',
    email: 'a@b.c',
    displayName: 'Test User',
    role,
    branchId: 'main',
    secondFactor,
  };
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(<RouterProvider router={router} />);
  return router;
}

beforeEach(() => {
  localStorage.clear();
  useSession.setState({
    status: 'signedOut',
    user: null,
    notice: null,
    locked: false,
    passwordSetup: false,
  });
});

test('a signed-out visitor is sent to sign-in', async () => {
  const router = renderAt('/owner');
  // The Owner's pages load first, on their own.
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'), 20_000);
});

test.each([
  ['owner', '/owner', 'Today'],
  ['special_sales', '/sell', 'Cart'],
  ['sales', '/sell', 'Cart'],
] as const)('%s lands on their own home', async (role, path, heading) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  const router = renderAt('/');
  expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe(path);
});

test('the old staff home /special-sales now opens Sell', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('sales') });
  const router = renderAt('/special-sales');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
});

test.each([
  ['sales', 'My sales'],
  ['owner', 'Sales history'],
] as const)('/sales opens sales history for %s', async (role, heading) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  renderAt('/sales');
  expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
});

test('the Admin can sell too', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/sell');
  expect(await screen.findByRole('heading', { name: 'Cart' })).toBeInTheDocument();
});

test('a Sales user cannot open the Admin home', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('sales') });
  const router = renderAt('/owner');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
});

test('an Admin without the authenticator step can only set it up (SEC-05)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner', false) });
  const router = renderAt('/owner');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/set-up-two-step'), 20_000);
  expect(
    await screen.findByRole('heading', { name: 'Turn on two-step sign-in' }),
  ).toBeInTheDocument();
});

test('there is no sign-up route (SEC-01)', async () => {
  const router = renderAt('/sign-up');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sign-in'), 20_000);
});

test.each(['sales', 'special_sales'] as const)('%s cannot open Settings', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  const router = renderAt('/settings/users');
  await vi.waitFor(() => expect(router.state.location.pathname).not.toContain('/settings'));
});

test('the view-only Owner lands on Store, with three places to go (AUTH-06)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('viewer') });
  const router = renderAt('/');
  expect(await screen.findByRole('heading', { name: 'Store' })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/store');
  const tabs = screen.getAllByRole('navigation', { name: 'Main' }).at(-1)!;
  expect(
    within(tabs)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(['Store', 'Sales', 'Staff']);
});

test.each([
  '/owner',
  '/approvals',
  '/reports',
  '/payroll',
  '/settings/users',
  '/stock-in',
  '/products',
  '/products/p1',
  '/drawer',
  '/drawer/count',
  '/sell',
  '/attendance',
  '/customers',
  '/customers/c1',
  '/sales',
  '/sales/s1',
  '/sales/s1/correct',
  '/requests',
  '/my-payslips',
  '/payslips/p1',
])('the view-only Owner is sent from %s to Store (AUTH-06)', async (path) => {
  useSession.setState({ status: 'signedIn', user: userWith('viewer') });
  const router = renderAt(path);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/store'), 20_000);
});

test('Attendance lands on My attendance, with two places to go (AUTH-07)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('attendance') });
  const router = renderAt('/');
  expect(await screen.findByRole('heading', { name: 'My attendance' })).toBeInTheDocument();
  expect(router.state.location.pathname).toBe('/attendance');
  const tabs = screen.getAllByRole('navigation', { name: 'Main' }).at(-1)!;
  expect(
    within(tabs)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(['Attendance', 'Vale']);
});

test.each([
  '/owner',
  '/approvals',
  '/reports',
  '/payroll',
  '/settings/users',
  '/stock-in',
  '/products',
  '/drawer',
  '/sell',
  '/customers',
  '/sales',
  '/sales/s1',
  '/requests',
  '/my-payslips',
  '/payslips/p1',
  '/store',
  '/staff',
])('Attendance is sent from %s to My attendance (AUTH-07)', async (path) => {
  useSession.setState({ status: 'signedIn', user: userWith('attendance') });
  const router = renderAt(path);
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/attendance'), 20_000);
});

test.each(['sales', 'special_sales', 'owner'] as const)('%s has no My vale page', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  const router = renderAt('/my-vale');
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe('/my-vale'));
});

test.each(['/store', '/store/stock', '/live-sales', '/staff', '/staff/u1'])(
  'staff cannot open %s',
  async (path) => {
    useSession.setState({ status: 'signedIn', user: userWith('sales') });
    const router = renderAt(path);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
  },
);

test('the view-only Owner has no idle lock (AUTH-06)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('viewer'), locked: true });
  renderAt('/store');
  expect(await screen.findByRole('heading', { name: 'Store' })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the Admin opens Settings > Users', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/settings/users');
  expect(await screen.findByRole('button', { name: 'Add user' })).toBeInTheDocument();
});

test('the Admin opens Settings > Backups (SYS-04)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/settings/backups');
  expect(await screen.findByRole('heading', { name: 'Backups' })).toBeInTheDocument();
});

test.each(['sales', 'special_sales'] as const)(
  '%s cannot open Settings > Backups',
  async (role) => {
    useSession.setState({ status: 'signedIn', user: userWith(role) });
    const router = renderAt('/settings/backups');
    await vi.waitFor(() => expect(router.state.location.pathname).not.toContain('/settings'));
  },
);

test('the Admin opens Settings > Store (SYS-01)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/settings/store');
  expect(await screen.findByRole('heading', { name: 'Store' })).toBeInTheDocument();
});

test.each(['sales', 'special_sales'] as const)('%s cannot open Settings > Store', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  const router = renderAt('/settings/store');
  await vi.waitFor(() => expect(router.state.location.pathname).not.toContain('/settings'));
});

test('the Admin opens Settings > Attendance (ATT-07)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/settings/attendance');
  expect(await screen.findByRole('heading', { name: 'Attendance' })).toBeInTheDocument();
});

test.each(['sales', 'special_sales'] as const)(
  '%s cannot open Settings > Attendance',
  async (role) => {
    useSession.setState({ status: 'signedIn', user: userWith(role) });
    const router = renderAt('/settings/attendance');
    await vi.waitFor(() => expect(router.state.location.pathname).not.toContain('/settings'));
  },
);

test.each(['owner', 'special_sales', 'sales'] as const)('%s opens Products', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  renderAt('/products');
  expect(await screen.findByLabelText('Search by name or SKU')).toBeInTheDocument();
});

test.each(['owner', 'special_sales'] as const)('%s opens Products > Categories', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  renderAt('/products/categories');
  expect(await screen.findByRole('button', { name: 'Add category' })).toBeInTheDocument();
});

test.each(['/products/new', '/products/categories', '/products/suppliers'])(
  'Sales cannot open %s',
  async (path) => {
    useSession.setState({ status: 'signedIn', user: userWith('sales') });
    const router = renderAt(path);
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
  },
);

test('the Admin opens Approvals; others cannot', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  renderAt('/approvals');
  expect(await screen.findByRole('heading', { name: 'Approvals' })).toBeInTheDocument();
});

test.each(['special_sales', 'sales'] as const)('%s cannot open Approvals', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  const router = renderAt('/approvals');
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe('/approvals'));
});

test('Special Sales opens My requests; Sales cannot', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('special_sales') });
  renderAt('/requests');
  expect(await screen.findByRole('heading', { name: 'My requests' })).toBeInTheDocument();
});

test('Sales opens My requests (their void requests, step 10)', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('sales') });
  renderAt('/requests');
  expect(await screen.findByRole('heading', { name: 'My requests' })).toBeInTheDocument();
});

test('the Admin cannot open My requests', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  const router = renderAt('/requests');
  await vi.waitFor(() => expect(router.state.location.pathname).not.toBe('/requests'));
});

test.each(['owner', 'special_sales'] as const)('%s opens Stock-in', async (role) => {
  useSession.setState({ status: 'signedIn', user: userWith(role) });
  renderAt('/stock-in');
  expect(await screen.findByRole('link', { name: 'New stock-in' })).toBeInTheDocument();
});

test('a page that can’t open keeps the menu', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  useSession.setState({ status: 'signedIn', user: userWith('special_sales') });
  renderAt('/stock-in/r1');
  expect(await screen.findByText('Couldn’t open this page')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: /Sell/ }).length).toBeGreaterThan(0);
});

test('Sales cannot open Stock-in', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('sales') });
  const router = renderAt('/stock-in/new');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
});

test('the old drawer report address opens the Cash drawer on the same day, for the Admin only', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('owner') });
  const router = renderAt('/drawer/report?date=2026-12-29');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/drawer'), 20_000);
  expect(router.state.location.search).toBe('?date=2026-12-29');
});

test('staff are sent to their own start from the old drawer report address', async () => {
  useSession.setState({ status: 'signedIn', user: userWith('special_sales') });
  const router = renderAt('/drawer/report?date=2026-12-29');
  await vi.waitFor(() => expect(router.state.location.pathname).toBe('/sell'), 20_000);
});
