import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signOutUser } from '@/features/auth/authService';
import { useSession, type SessionUser } from '@/stores/session';
import { useBlocked } from '@/features/outbox/signOut';
import { SignOutBlockedDialog } from '@/features/outbox/SignOutBlockedDialog';
import { AppShell } from './AppShell';
import { useState } from 'react';
import { DoneNotice, PageNotice, PageTitle } from './page-chrome';

vi.mock('@/lib/supabase', () => ({ env: { storeName: 'Test store' }, supabase: {} }));
vi.mock('@/features/auth/authService', () => ({ signOutUser: vi.fn() }));
vi.mock('@/features/approvals/data', () => ({
  useApprovalRequests: () => ({ data: [], loading: false, error: false }),
}));
vi.mock('@/features/store/data', () => ({
  useBranch: () => ({ branch: null, loading: false, error: false }),
}));
vi.mock('@/features/sales/KeepSellReady', () => ({ KeepSellReady: () => null }));
const outbox = vi.hoisted(() => ({ waiting: 0, needsAttention: 0 }));
vi.mock('@/lib/outbox', () => ({
  countWaiting: () => Promise.resolve(outbox.waiting),
  watchOutbox: (_uid: string, onChange: (counts: typeof outbox) => void) => {
    onChange({ ...outbox });
    return () => undefined;
  },
}));

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u1',
      email: 'u@x.co',
      displayName: 'Maria Santos',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

function renderAt(path: string) {
  const router = createMemoryRouter(
    [
      {
        element: (
          <>
            <AppShell />
            <SignOutBlockedDialog />
          </>
        ),
        children: [{ path: '*', element: <p>Page</p> }],
      },
    ],
    { initialEntries: [path] },
  );
  render(<RouterProvider router={router} />);
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  outbox.waiting = 0;
  outbox.needsAttention = 0;
  useBlocked.setState({ count: 0 });
  // A phone: the bottom sheet, not the centered dialog.
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

describe('phone account menu', () => {
  it.each(['owner', 'special_sales', 'sales'] as const)(
    '%s can sign out from any page through the avatar',
    async (role) => {
      signInAs(role);
      const user = renderAt('/products/p1');
      await user.click(screen.getByRole('button', { name: 'Account' }));
      const sheet = within(screen.getByRole('dialog', { name: 'Account' }));
      expect(sheet.getByText('Maria Santos')).toBeInTheDocument();
      await user.click(sheet.getByRole('button', { name: 'Sign out' }));
      expect(signOutUser).toHaveBeenCalledTimes(1);
    },
  );

  it('holds every page in one main landmark', () => {
    signInAs('sales');
    renderAt('/sell');
    expect(screen.getByRole('main')).toContainElement(screen.getByText('Page'));
  });

  it('shows the role under the name', async () => {
    signInAs('special_sales');
    const user = renderAt('/stock-in');
    await user.click(screen.getByRole('button', { name: 'Account' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Account' })).getByText('Special Sales'),
    ).toBeInTheDocument();
  });
});

describe('the outbox on every screen (NFR-02)', () => {
  it('blocks Sign out while sales have not been sent', async () => {
    outbox.waiting = 2;
    signInAs('sales');
    const user = renderAt('/products');
    expect(screen.getByText('2 to sync')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Account' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Account' })).getByRole('button', {
        name: 'Sign out',
      }),
    );
    expect(
      await screen.findByText("2 sales haven't been sent yet. Connect to the internet first."),
    ).toBeInTheDocument();
    expect(signOutUser).not.toHaveBeenCalled();
  });

  it('says when something made on this device could not be saved', () => {
    outbox.needsAttention = 1;
    signInAs('sales');
    renderAt('/products');
    expect(screen.getByRole('alert')).toHaveTextContent("1 sale couldn't be saved");
  });
});

describe('round 3 menu (SRS 7.2)', () => {
  it('keeps Products & stock-in open on the Stock-in pages', () => {
    signInAs('special_sales');
    renderAt('/stock-in/new');
    const [sidebar, bar] = screen.getAllByRole('navigation', { name: 'Main' });
    expect(within(sidebar!).getByRole('link', { name: 'Products & stock-in' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Phone: it lives in More, so More is the open tab.
    expect(within(bar!).getByRole('button', { name: 'More' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('puts Products & stock-in and My requests in the staff More sheet', async () => {
    signInAs('sales');
    const user = renderAt('/sell');
    await user.click(screen.getByRole('button', { name: 'More' }));
    const sheet = within(screen.getByRole('dialog', { name: 'More' }));
    expect(sheet.getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Products',
      'My requests',
    ]);
    expect(sheet.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });
});

describe('page name and notices (the owner, Dec 6, 2026)', () => {
  it('puts the page name in the top bar and its notice in the one area under it', () => {
    signInAs('sales');
    const router = createMemoryRouter(
      [
        {
          element: <AppShell />,
          children: [
            {
              path: '*',
              element: (
                <>
                  <PageTitle backTo="/products" backLabel="Back to products">
                    Chips Classic
                  </PageTitle>
                  <PageNotice variant="warn">2 low or out of stock</PageNotice>
                </>
              ),
            },
          ],
        },
      ],
      { initialEntries: ['/products/p1'] },
    );
    render(<RouterProvider router={router} />);
    const bar = screen.getByRole('banner');
    expect(within(bar).getByRole('heading', { level: 1, name: 'Chips Classic' })).toBeVisible();
    expect(within(bar).getByRole('link', { name: 'Back to products' })).toHaveAttribute(
      'href',
      '/products',
    );
    const notices = screen.getByRole('region', { name: 'Notices' });
    expect(within(notices).getByRole('alert')).toHaveTextContent('2 low or out of stock');
  });
});

describe('the green "done" line (the owner, Dec 20, 2026)', () => {
  function Saving() {
    const [notice, setNotice] = useState<string | null>(null);
    return (
      <>
        <button type="button" onClick={() => setNotice('Stock adjusted: +20 pack.')}>
          Save
        </button>
        {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      </>
    );
  }
  const renderShell = () => {
    signInAs('owner');
    const router = createMemoryRouter(
      [{ element: <AppShell />, children: [{ path: '*', element: <Saving /> }] }],
      { initialEntries: ['/products/p1'] },
    );
    render(<RouterProvider router={router} />);
  };

  it('shows the result in green at the top, not in the page, and Close takes it away', async () => {
    const user = userEvent.setup();
    renderShell();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const done = screen.getByRole('region', { name: 'Done' });
    const line = within(done).getByRole('status');
    expect(line).toHaveTextContent('Stock adjusted: +20 pack.');
    expect(line).toHaveClass('bg-accent-2-100');
    expect(done.parentElement).toHaveClass('sticky', 'top-0');
    await user.click(within(done).getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Stock adjusted: +20 pack.')).toBeNull();
  });

  it('goes away by itself after a few seconds', () => {
    vi.useFakeTimers();
    try {
      renderShell();
      act(() => screen.getByRole('button', { name: 'Save' }).click());
      expect(screen.getByText('Stock adjusted: +20 pack.')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(5900));
      expect(screen.getByText('Stock adjusted: +20 pack.')).toBeInTheDocument();
      act(() => vi.advanceTimersByTime(200));
      expect(screen.queryByText('Stock adjusted: +20 pack.')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
