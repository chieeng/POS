import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useSyncExternalStore } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { describeAudit } from '@/features/audit/describe';
import { api } from '@/lib/api';
import { useSession } from '@/stores/session';
import { AddUserPage } from './AddUserPage';
import {
  describeLastSeen,
  latestSeen,
  sortUsers,
  type AuditRecord,
  type DeviceRecord,
  type UserRecord,
} from './data';
import { UserDetailPage } from './UserDetailPage';
import { UsersPage } from './UsersPage';
import { BranchContext, type BranchSettings } from '@/features/store/data';

const USERS: UserRecord[] = [
  {
    uid: 'o1',
    displayName: 'Rosario Santos',
    email: 'r@x.co',
    role: 'owner',
    userCode: 'RS',
    active: true,
  },
  {
    uid: 's1',
    displayName: 'Jun Reyes',
    email: 'jun@x.co',
    role: 'sales',
    userCode: 'JR',
    active: true,
  },
  {
    uid: 's2',
    displayName: 'Ricky Flores',
    email: 'ricky@x.co',
    role: 'sales',
    userCode: 'RF',
    active: false,
  },
];
// Like the live list: a change to a user re-renders whoever shows the list.
const usersListeners = new Set<() => void>();
let usersSnapshot = { data: USERS, loading: false, error: false };
function setUser(index: number, change: Partial<UserRecord>) {
  USERS[index] = { ...USERS[index]!, ...change };
  usersSnapshot = { ...usersSnapshot, data: [...USERS] };
  usersListeners.forEach((listener) => listener());
}
function useUsersMock() {
  return useSyncExternalStore(
    (listener) => {
      usersListeners.add(listener);
      return () => usersListeners.delete(listener);
    },
    () => usersSnapshot,
  );
}

const DEVICES: DeviceRecord[] = [
  { uid: 's1', deviceTag: 'A1B2', label: 'Android phone · Chrome', lastSeenAt: new Date() },
];

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ env: {}, supabase: { rpc } }));
// One store only: the second one has its own tests (store/places.test.tsx).
vi.mock('@/features/store/places', async (importOriginal) => {
  const places = { data: [], loading: false, error: false };
  return {
    ...(await importOriginal<typeof import('@/features/store/places')>()),
    useWorkPlaces: () => places,
    usePickedPlace: () => ({ places, place: null, choose: () => undefined }),
  };
});
vi.mock('@/lib/api', () => ({
  api: {
    createUser: vi.fn(),
    updateUser: vi.fn(),
    setUserRole: vi.fn(),
    deactivateUser: vi.fn(),
    reactivateUser: vi.fn(),
    signOutEverywhere: vi.fn(),
    createPasswordResetLink: vi.fn(),
  },
  describeApiError: (error: unknown) => (error instanceof Error ? error.message : 'Failed'),
}));
vi.mock('./data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./data')>()),
  useUsers: () => useUsersMock(),
  useDevices: () => ({ data: DEVICES, loading: false, error: false }),
}));

const mocked = vi.mocked(api);

function renderAt(path: string, features: BranchSettings['features'] = {}) {
  const router = createMemoryRouter(
    [
      { path: '/settings/users', element: <UsersPage /> },
      { path: '/settings/users/new', element: <AddUserPage /> },
      { path: '/settings/users/:uid', element: <UserDetailPage /> },
    ],
    { initialEntries: [path] },
  );
  const branch = { id: 'main', morningClockIn: '08:00', afternoonLine: '12:00', features };
  render(
    <BranchContext.Provider
      value={{ data: [branch as BranchSettings], loading: false, error: false }}
    >
      <RouterProvider router={router} />
    </BranchContext.Provider>,
  );
  return userEvent.setup();
}

beforeEach(() => {
  vi.clearAllMocks();
  // Ricky is turned off at the start of every test; the reactivate test turns him on.
  setUser(2, { active: false });
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'o1',
      email: 'r@x.co',
      displayName: 'Rosario Santos',
      role: 'owner',
      branchId: 'main',
      secondFactor: true,
    },
  });
});

describe('AddUserPage (AUTH-02, SEC-01)', () => {
  test('validates, creates the user and shows the one-time link', async () => {
    mocked.createUser.mockResolvedValue({
      uid: 'n1',
      resetLink: 'https://example.test/reset?oobCode=abc',
    });
    const user = renderAt('/settings/users/new');

    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('Enter a name.')).toBeInTheDocument();
    expect(mocked.createUser).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Full name'), 'Maricel Dizon');
    await user.type(screen.getByLabelText('Email'), 'maricel@example.com');
    expect(screen.getByLabelText('User code')).toHaveValue('MD');
    await user.click(screen.getByRole('radio', { name: 'Special Sales' }));
    await user.click(screen.getByRole('button', { name: 'Add user' }));

    expect(mocked.createUser).toHaveBeenCalledWith({
      displayName: 'Maricel Dizon',
      email: 'maricel@example.com',
      role: 'special_sales',
      userCode: 'MD',
    });
    expect(await screen.findByText('https://example.test/reset?oobCode=abc')).toBeInTheDocument();
  });

  test('adds the view-only Owner, and says what the role may do (AUTH-06)', async () => {
    mocked.createUser.mockResolvedValue({ uid: 'v', resetLink: 'https://example.test/x' });
    const user = renderAt('/settings/users/new');
    await user.type(screen.getByLabelText('Full name'), 'Lola Ocampo');
    await user.type(screen.getByLabelText('Email'), 'lola@example.com');
    expect(screen.queryByText('Only looks')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Owner' }));
    expect(screen.getByText('Only looks')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(mocked.createUser).toHaveBeenCalledWith(expect.objectContaining({ role: 'viewer' }));
  });

  test('asks once more before adding an Admin (AUTH-06)', async () => {
    mocked.createUser.mockReset();
    mocked.createUser.mockResolvedValue({ uid: 'a', resetLink: 'https://example.test/x' });
    const user = renderAt('/settings/users/new');
    await user.type(screen.getByLabelText('Full name'), 'Lola Ocampo');
    await user.type(screen.getByLabelText('Email'), 'lola@example.com');
    await user.click(screen.getByRole('radio', { name: 'Admin' }));
    expect(screen.getByText('Can do everything')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('Make Lola Ocampo an Admin?')).toBeInTheDocument();
    expect(mocked.createUser).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Add Admin' }));
    expect(mocked.createUser).toHaveBeenCalledWith(expect.objectContaining({ role: 'owner' }));
  });

  test('has no password field and offers the five roles', () => {
    renderAt('/settings/users/new');
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.getAllByRole('radio').map((radio) => radio.parentElement?.textContent)).toEqual([
      'Sales',
      'Special Sales',
      'Owner',
      'Admin',
      'Attendance',
    ]);
  });

  test('shows the server error', async () => {
    mocked.createUser.mockRejectedValue(new Error('This user code is already taken.'));
    const user = renderAt('/settings/users/new');
    await user.type(screen.getByLabelText('Full name'), 'Jun Reyes');
    await user.type(screen.getByLabelText('Email'), 'jun2@example.com');
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already taken');
  });
});

describe('UserDetailPage', () => {
  test('shows the Owner tag and no role buttons for the view-only Owner (AUTH-06)', () => {
    setUser(0, { role: 'viewer' });
    renderAt('/settings/users/o1');
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    setUser(0, { role: 'owner' });
  });

  test('changes the role after confirmation (AUTH-03)', async () => {
    mocked.setUserRole.mockResolvedValue({ uid: 's1', role: 'special_sales' });
    const user = renderAt('/settings/users/s1');
    await user.click(screen.getByRole('radio', { name: 'Special Sales' }));
    expect(mocked.setUserRole).not.toHaveBeenCalled();
    // The full name, never the first name only (the Nov 29, 2026 test).
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText("Change Jun Reyes's role to Special Sales?")).toBeInTheDocument();
    expect(dialog.getByText('They must sign in again.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Change role' }));
    expect(mocked.setUserRole).toHaveBeenCalledWith({ uid: 's1', role: 'special_sales' });
  });

  test('deactivates with a reason after confirmation (SEC-04)', async () => {
    mocked.deactivateUser.mockResolvedValue({ uid: 's1' });
    const user = renderAt('/settings/users/s1');
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Deactivate Jun Reyes?')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Reason (optional)'), 'Left the store');
    await user.click(dialog.getByRole('button', { name: 'Deactivate' }));
    expect(mocked.deactivateUser).toHaveBeenCalledWith({ uid: 's1', reason: 'Left the store' });
  });

  test('the devices are one tap away, all of them', async () => {
    const extra: DeviceRecord[] = [1, 2, 3, 4].map((n) => ({
      uid: 's1',
      deviceTag: `OLD${n}`,
      label: 'Old phone',
      lastSeenAt: new Date(2026, 0, n),
    }));
    DEVICES.push(...extra);
    try {
      const user = renderAt('/settings/users/s1');
      const fold = screen.getByText('Devices').closest('details')!;
      expect(fold).not.toHaveAttribute('open');
      expect(within(fold).getByText('5')).toBeInTheDocument();
      await user.click(screen.getByText('Devices'));
      expect(fold).toHaveAttribute('open');
      expect(within(fold).getAllByRole('listitem')).toHaveLength(5);
      expect(screen.getByText(/OLD1/)).toBeInTheDocument();
    } finally {
      DEVICES.splice(-extra.length);
    }
  });

  test('says that an own time in was saved, also after the new time arrives', async () => {
    rpc.mockImplementation(async (_name: string, { p_time }: { p_time: string }) => {
      setUser(1, { ownClockIn: p_time });
      return { error: null };
    });
    const user = renderAt('/settings/users/s1', { ownClockIn: true });
    await user.type(screen.getByLabelText('Own latest time in'), '07:30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Latest time in is now 7:30 AM.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use store time' })).toBeInTheDocument();
    setUser(1, { ownClockIn: null });
  });

  test('signs out of all devices and shows the device list (AUTH-04, SYS-02)', async () => {
    mocked.signOutEverywhere.mockResolvedValue({ uid: 's1' });
    const user = renderAt('/settings/users/s1');
    expect(screen.getByText('Android phone · Chrome')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sign out devices' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Sign Jun Reyes out of all devices?')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Sign out' }));
    expect(mocked.signOutEverywhere).toHaveBeenCalledWith({ uid: 's1' });
  });

  test('saves an edited name and code (AUTH-02)', async () => {
    mocked.updateUser.mockResolvedValue({ uid: 's1' });
    const user = renderAt('/settings/users/s1');
    const name = screen.getByLabelText('Full name');
    await user.clear(name);
    await user.type(name, 'Jun R. Reyes');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(mocked.updateUser).toHaveBeenCalledWith({
      uid: 's1',
      displayName: 'Jun R. Reyes',
      userCode: 'JR',
    });
  });

  test('the Admin cannot change their own role or deactivate themselves', () => {
    renderAt('/settings/users/o1');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('button', { name: /Deactivate/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Sign out devices' })).toBeInTheDocument();
  });

  test('a deactivated user can only be reactivated', () => {
    renderAt('/settings/users/s2');
    expect(screen.getByText('Deactivated')).toBeInTheDocument();
    expect(screen.getByText('Their sales are kept.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Deactivate|Sign out|reset/i })).toBeNull();
  });

  test('an active user has no Reactivate button', () => {
    renderAt('/settings/users/s1');
    expect(screen.queryByRole('button', { name: /Reactivate/ })).toBeNull();
  });

  test('reactivates after confirmation; the reset link is then available (AUTH-02, SEC-04)', async () => {
    mocked.reactivateUser.mockImplementation(async ({ uid }) => {
      setUser(2, { active: true });
      return { uid };
    });
    const user = renderAt('/settings/users/s2');
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Reactivate Ricky Flores?')).toBeInTheDocument();
    expect(dialog.getByText(/sign in with the same password/)).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Reactivate' }));
    expect(mocked.reactivateUser).toHaveBeenCalledWith({ uid: 's2' });
    // Good news reads as a plain status line, not a warning.
    expect(await screen.findByRole('status')).toHaveTextContent('Ricky Flores can sign in again.');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Reset password' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reactivate/ })).toBeNull();
  });

  test('a failed reactivation shows the error and keeps the account off', async () => {
    mocked.reactivateUser.mockRejectedValue(new Error('Only the Admin can do this.'));
    const user = renderAt('/settings/users/s2');
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Reactivate' }),
    );
    expect(await screen.findByText('Only the Admin can do this.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
  });

  test('an unknown user id shows a message', () => {
    renderAt('/settings/users/nope');
    expect(screen.getByRole('alert')).toHaveTextContent('not found');
  });
});

describe('UsersPage', () => {
  test('one row per person: name and role; only a turned off one has a badge', () => {
    renderAt('/settings/users');
    expect(
      screen
        .getAllByRole('link')
        .slice(1)
        .map((row) => row.textContent),
    ).toEqual(['RSRosario SantosAdmin', 'JRJun ReyesSales', 'RFRicky FloresSalesDeactivated']);
  });

  test('two people with one name show their e-mail too', () => {
    setUser(2, { displayName: 'Jun Reyes' });
    renderAt('/settings/users');
    expect(screen.getByText('Sales · jun@x.co')).toBeInTheDocument();
    expect(screen.getByText('Sales · ricky@x.co')).toBeInTheDocument();
    setUser(2, { displayName: 'Ricky Flores' });
  });

  test('never says "0 users" when the list could not load', () => {
    const before = usersSnapshot;
    usersSnapshot = { data: [], loading: false, error: true };
    try {
      renderAt('/settings/users');
      expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load users");
      expect(screen.queryByText('0 users')).toBeNull();
    } finally {
      usersSnapshot = before;
    }
  });
});

describe('helpers', () => {
  const now = new Date('2026-10-09T12:00:00');
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);

  test('describeLastSeen', () => {
    expect(describeLastSeen(null, { now })).toBe('Never');
    expect(describeLastSeen(ago(2), { now })).toBe('Active now');
    expect(describeLastSeen(ago(12), { now })).toBe('12 min ago');
    expect(describeLastSeen(ago(130), { now })).toBe('2 hr ago');
    expect(describeLastSeen(ago(30 * 60), { now })).toBe('Yesterday');
    expect(describeLastSeen(new Date('2026-08-30T09:00:00'), { now })).toBe('Aug 30');
  });

  test('a deactivated user is never "Active now"', () => {
    expect(describeLastSeen(ago(2), { now, active: false })).toBe('2 min ago');
    expect(describeLastSeen(ago(0), { now, active: false })).toBe('1 min ago');
    expect(describeLastSeen(ago(12), { now, active: false })).toBe('12 min ago');
  });

  test('latestSeen picks the most recent device', () => {
    const device = (lastSeenAt: Date | null): DeviceRecord => ({
      uid: 'u',
      deviceTag: 'T',
      label: '',
      lastSeenAt,
    });
    expect(latestSeen([device(ago(50)), device(null), device(ago(5))])).toEqual(ago(5));
    expect(latestSeen([])).toBeNull();
  });

  test('sortUsers puts active users first, the Admin on top', () => {
    expect(sortUsers([USERS[2]!, USERS[1]!, USERS[0]!]).map((user) => user.uid)).toEqual([
      'o1',
      's1',
      's2',
    ]);
  });

  test('describeAudit reads as a sentence', () => {
    const entry = (overrides: Partial<AuditRecord>): AuditRecord => ({
      id: '1',
      action: '',
      actorId: 'o1',
      targetId: 's1',
      deviceTag: null,
      before: null,
      after: null,
      reason: null,
      createdAt: null,
      ...overrides,
    });
    expect(
      describeAudit(
        entry({
          action: 'user.setRole',
          before: { role: 'sales' },
          after: { role: 'special_sales' },
        }),
        'Jun Reyes',
      ),
    ).toMatchObject({ what: 'changed the role of Jun Reyes', change: 'Sales → Special Sales' });
    expect(
      describeAudit(
        entry({ action: 'user.update', before: { userCode: 'JR' }, after: { userCode: 'JRR' } }),
        'Jun Reyes',
      ).change,
    ).toBe('Code: JR → JRR');
    expect(
      describeAudit(entry({ action: 'user.deactivate', reason: 'Left' }), 'Jun Reyes').change,
    ).toBe('Left');
    expect(describeAudit(entry({ action: 'user.reactivate' }), 'Ricky Flores').what).toBe(
      'reactivated Ricky Flores',
    );
    expect(describeAudit(entry({ action: 'auth.passwordSet' }), 'x').what).toBe(
      'set their password',
    );
    expect(describeAudit(entry({ action: 'auth.twoStepOn' }), 'x').what).toBe(
      'turned on two-step sign-in',
    );
    expect(describeAudit(entry({ action: 'something.new' }), 'x').what).toBe('something.new');
  });
});
