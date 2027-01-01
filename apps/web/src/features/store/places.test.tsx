import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WaitingCard } from '@/features/approvals/RequestCard';
import type { RequestContext } from '@/features/approvals/context';
import { toRequest } from '@/features/approvals/data';
import { manilaDay } from '@/features/attendance/clock';
import { OwnerAttendance } from '@/features/attendance/OwnerAttendance';
import { PayHistoryPage } from '@/features/payroll/PayHistoryPage';
import { PayrollPage } from '@/features/payroll/PayrollPage';
import { PayRunPage } from '@/features/payroll/PayRuns';
import { AddUserPage } from '@/features/users/AddUserPage';
import { UserDetailPage } from '@/features/users/UserDetailPage';
import { UsersPage } from '@/features/users/UsersPage';
import { api } from '@/lib/api';
import { useSession } from '@/stores/session';
import { AttendanceSettingsPage } from './AttendanceSettingsPage';
import { BranchContext, toBranch } from './data';
import { usePlaceChoice } from './places';
import { StoreSettingsPage } from './StoreSettingsPage';

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Record<string, unknown>[]>,
  failing: [] as string[],
  rpc: vi.fn(),
  saved: [] as { name: string; text: string }[],
}));

vi.mock('@/lib/supabase', () => {
  const from = (table: string) => {
    let rows = [...(db.rows[table] ?? [])];
    const chain = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      range: () => chain,
      eq: (key: string, value: unknown) => ((rows = rows.filter((r) => r[key] === value)), chain),
      is: (key: string, value: unknown) => (
        (rows = rows.filter((r) => (r[key] ?? null) === value)),
        chain
      ),
      in: (key: string, values: unknown[]) => (
        (rows = rows.filter((r) => values.includes(r[key]))),
        chain
      ),
      gte: (key: string, value: string) => (
        (rows = rows.filter((r) => String(r[key]) >= value)),
        chain
      ),
      lte: (key: string, value: string) => (
        (rows = rows.filter((r) => String(r[key]) <= value)),
        chain
      ),
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve(
          db.failing.includes(table)
            ? { data: null, error: { message: 'Failed to fetch' } }
            : { data: rows, error: null },
        ).then(resolve),
    };
    return chain;
  };
  return { env: {}, supabase: { from, rpc: db.rpc } };
});
vi.mock('@/lib/realtime', () => ({ watchTable: () => () => undefined, reloadTable: vi.fn() }));
vi.mock('@/features/catalog/export', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/catalog/export')>()),
  download: (name: string, text: string) => db.saved.push({ name, text }),
}));
vi.mock('@/lib/api', () => ({
  api: { createUser: vi.fn(), updateUser: vi.fn() },
  describeApiError: () => 'Failed',
}));

const MARKET = 'b2000000-0000-4000-8000-000000000002';
const today = manilaDay(new Date());
const person = (id: string, name: string, role: string, place: string | null = null): Row => ({
  id,
  display_name: name,
  email: `${id}@x.co`,
  role,
  user_code: role === 'attendance' ? null : 'JR',
  branch_id: 'main',
  active: true,
  place_id: place,
  rest_weekday: null,
  created_at: `${today}T00:00:00Z`,
});
const day = (id: string, name: string): Row => ({
  id: `day-${id}`,
  user_id: id,
  user_name: name,
  work_date: today,
  kind: 'worked',
  in_at: `${today}T00:00:00Z`,
  out_at: null,
  late_minutes: 0,
  rules: {},
  flags: [],
});
const run = (
  id: string,
  place: string | null,
  start: string,
  end: string,
  status: string,
): Row => ({
  id,
  branch_id: 'main',
  place_id: place,
  period_start: start,
  period_end: end,
  status,
});

beforeEach(() => {
  vi.clearAllMocks();
  usePlaceChoice.setState({ placeId: null });
  db.failing = [];
  db.saved = [];
  db.rpc.mockImplementation((fn: string) =>
    Promise.resolve({ data: fn === 'attendance_first_days' ? [] : null, error: null }),
  );
  db.rows = {
    work_places: [
      {
        id: MARKET,
        name: 'Market branch',
        store_lat: 14.6,
        store_lng: 121,
        radius_m: 80,
        morning_clock_in: '09:00:00',
        earliest_out: '17:00:00',
        late_deduction: 'flat',
        late_penalty: 50,
      },
    ],
    profiles: [
      person('o1', 'Rosario Santos', 'owner'),
      person('s1', 'Jun Reyes', 'sales'),
      person('a1', 'Ana Lim', 'attendance', MARKET),
      person('a2', 'Ben Torres', 'attendance', MARKET),
    ],
    attendance: [day('s1', 'Jun Reyes'), day('a1', 'Ana Lim')],
    pay_rates: [
      { user_id: 's1', branch_id: 'main', daily_rate: 500 },
      { user_id: 'a1', branch_id: 'main', daily_rate: 450 },
    ],
    cash_advances: [
      { id: 'v1', user_id: 's1', branch_id: 'main', amount: 200, given_on: today, note: 'Load' },
      { id: 'v2', user_id: 'a1', branch_id: 'main', amount: 300, given_on: today, note: 'Rent' },
    ],
    payroll_runs: [
      run('r1', null, '2026-12-16', '2026-12-31', 'draft'),
      run('r2', MARKET, '2026-12-01', '2026-12-10', 'finalized'),
    ],
  };
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'o1',
      email: 'o@x.co',
      displayName: 'Rosario Santos',
      role: 'owner',
      branchId: 'main',
      secondFactor: true,
    },
  });
});

function show(element: ReactNode, at = '/', path = '*') {
  const router = createMemoryRouter(
    [
      { path, element },
      { path: '/elsewhere', element: null },
    ],
    { initialEntries: [at] },
  );
  const branch = { ...toBranch({ id: 'main', name: 'Eragon Store' }), features: { payroll: true } };
  render(
    <BranchContext.Provider value={{ data: [branch], loading: false, error: false }}>
      <RouterProvider router={router} />
    </BranchContext.Provider>,
  );
  return { user: userEvent.setup(), router };
}
const box = () => screen.findByRole('combobox', { name: 'Store' });

describe('Attendance, one store at a time (ATT-17)', () => {
  it('opens on the main store, and the box changes everything to the second one', async () => {
    const { user } = show(<OwnerAttendance />, '/attendance');
    const board = await screen.findByRole('region', { name: 'Today’s board' });
    expect(within(board).getAllByText('Jun Reyes').length).toBeGreaterThan(0);
    expect(within(board).queryByText('Ana Lim')).toBeNull();
    expect(screen.getByText('of 1 in')).toBeInTheDocument();

    const store = await box();
    expect(
      within(store)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Main store', 'Market branch']);
    await user.selectOptions(store, 'Market branch');
    await waitFor(() => expect(screen.getAllByText('Ana Lim').length).toBeGreaterThan(0));
    expect(screen.queryByText('Jun Reyes')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Fix a day' }));
    const who = await screen.findByLabelText('Person');
    expect(
      within(who)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Ana Lim', 'Ben Torres']);
  });

  it('a link to someone opens in their own store', async () => {
    show(<OwnerAttendance />, '/attendance?tab=days&person=a1');
    await waitFor(async () => expect(await box()).toHaveDisplayValue('Market branch'));
    expect(screen.getByLabelText('Person')).toHaveDisplayValue('Ana Lim');
  });

  it('both CSVs hold only the chosen store, and carry its name', async () => {
    usePlaceChoice.setState({ placeId: MARKET });
    const { user } = show(<OwnerAttendance />, '/attendance?tab=days');
    await user.click((await screen.findAllByRole('button', { name: /Summary CSV/ }))[0]!);
    await user.click(screen.getAllByRole('button', { name: /Every day CSV/ })[0]!);
    expect(
      db.saved.map((file) => file.name.startsWith('attendance-summary-market-branch-')),
    ).toEqual([true, false]);
    for (const file of db.saved) {
      expect(file.text).toContain('Ana Lim');
      expect(file.text).not.toContain('Jun Reyes');
    }
  });

  it('no second store: no box', async () => {
    db.rows.work_places = [];
    show(<OwnerAttendance />, '/attendance');
    await screen.findByRole('region', { name: 'Today’s board' });
    expect(screen.queryByRole('combobox', { name: 'Store' })).toBeNull();
  });

  it('stores that do not load are said, never mixed', async () => {
    db.failing = ['work_places'];
    show(<OwnerAttendance />, '/attendance');
    expect(await screen.findByText('Attendance needs internet')).toBeInTheDocument();
    expect(screen.queryByText('Jun Reyes')).toBeNull();
  });
});

describe('Payroll, one store at a time (PAY-10)', () => {
  it('rates, vale and the pay run follow the box, and a new run is for that store', async () => {
    const { user } = show(<PayrollPage />);
    expect(await screen.findByRole('link', { name: 'Open draft' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Jun Reyes's daily rate/ })).toBeVisible();
    expect(screen.queryByText('Ana Lim')).toBeNull();

    await user.selectOptions(await box(), 'Market branch');
    expect(screen.getByRole('button', { name: /Ana Lim's daily rate: ₱450.00/ })).toBeVisible();
    expect(screen.getByText(/Rent/)).toBeInTheDocument();
    expect(screen.queryByText('Jun Reyes')).toBeNull();
    expect(screen.queryByText(/Load/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open draft' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'New pay run' }));
    // The day after the last run of this store, not of the main one.
    expect(screen.getByLabelText('First day')).toHaveValue('2026-12-11');
    db.rpc.mockResolvedValue({ data: 'r3', error: null });
    await user.click(screen.getByRole('button', { name: 'Create draft' }));
    expect(db.rpc).toHaveBeenCalledWith(
      'create_payroll_run',
      expect.objectContaining({ p_start: '2026-12-11', p_place: MARKET }),
    );
  });

  it('pay history follows the box; one person opened by a link shows whatever it says', async () => {
    const slip = (id: string, uid: string, name: string) => ({
      id,
      user_id: uid,
      user_name: name,
      net: '900.00',
      lines: [],
    });
    db.rows.payroll_runs = [
      {
        ...run('r1', null, '2027-01-01', '2027-01-02', 'finalized'),
        payslips: [slip('p1', 's1', 'Jun Reyes')],
      },
      {
        ...run('r2', MARKET, '2027-01-01', '2027-01-02', 'finalized'),
        payslips: [slip('p2', 'a1', 'Ana Lim')],
      },
    ];
    const { user } = show(<PayHistoryPage />, '/payroll/history?year=2027&by=person');
    expect(await screen.findByText('Jun Reyes')).toBeInTheDocument();
    expect(screen.queryByText('Ana Lim')).toBeNull();
    await user.selectOptions(await box(), 'Market branch');
    expect(screen.getByText('Ana Lim')).toBeInTheDocument();
    expect(screen.queryByText('Jun Reyes')).toBeNull();

    usePlaceChoice.setState({ placeId: null });
    show(<PayHistoryPage />, '/payroll/history?year=2027&by=person&person=a1');
    expect(await screen.findByRole('list', { name: 'Payslips of Ana Lim' })).toBeInTheDocument();
  });

  it('a pay run of the second store says so', async () => {
    db.rows.payslips = [];
    show(<PayRunPage />, '/payroll/runs/r2', '/payroll/runs/:runId');
    expect(
      await screen.findByRole('heading', { name: 'Market branch · Dec 1 – 10, 2026' }),
    ).toBeInTheDocument();
  });

  it('with two stores, nothing shows until the stores are known', async () => {
    db.failing = ['work_places'];
    show(<PayrollPage />);
    expect(await screen.findByText(/Couldn.t load payroll/)).toBeInTheDocument();
    expect(screen.queryByText('Jun Reyes')).toBeNull();
    expect(screen.queryByText('Ana Lim')).toBeNull();
  });
});

describe('Settings of the second store (ATT-17)', () => {
  const fold = async () =>
    (await screen.findByRole('heading', { name: 'Second store' })).closest('details')!;

  it('adds it: name, location and distance', async () => {
    db.rows.work_places = [];
    const { user } = show(<StoreSettingsPage />);
    const part = within(await fold());
    expect(await part.findByText('Not added')).toBeInTheDocument();
    await user.type(part.getByLabelText('Store name'), 'Market branch');
    await user.type(part.getByLabelText('Coordinates'), '14.6, 121');
    await user.click(part.getByRole('button', { name: 'Add store' }));
    expect(db.rpc).toHaveBeenCalledWith('save_work_place', {
      p_id: null,
      p_changes: { name: 'Market branch', store_lat: 14.6, store_lng: 121, radius_m: 100 },
      p_device_tag: expect.anything() as string,
    });
  });

  it('stores that do not load are said at the top, not in the card', async () => {
    db.failing = ['work_places'];
    show(<StoreSettingsPage />);
    const notice = await screen.findByText('Couldn’t load the second store');
    expect((await fold()).contains(notice)).toBe(false);
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('a name already used is said', async () => {
    db.rows.work_places = [];
    db.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'name_taken' } });
    const { user } = show(<StoreSettingsPage />);
    const part = within(await fold());
    await user.type(await part.findByLabelText('Store name'), 'Market branch');
    await user.click(part.getByRole('button', { name: 'Add store' }));
    expect(await part.findByText('This name is already used.')).toBeInTheDocument();
  });

  it('once added it says so, and Work hours opens its rules', async () => {
    const { user, router } = show(<StoreSettingsPage />);
    const part = within(await fold());
    expect(await part.findByText('Market branch · within 80 m')).toBeInTheDocument();
    const hours = part.getByRole('link', { name: /Work hours.*9:00 AM – 5:00 PM/ });
    await user.click(hours);
    expect(router.state.location.pathname).toBe('/settings/attendance');
    expect(usePlaceChoice.getState().placeId).toBe(MARKET);
  });

  it('Settings > Attendance saves to the chosen store, without "Admin clocks in too"', async () => {
    const { user } = show(<AttendanceSettingsPage />);
    expect(screen.getByText('Admin clocks in too')).toBeInTheDocument();
    await user.selectOptions(await box(), 'Market branch');
    expect(screen.queryByText('Admin clocks in too')).toBeNull();
    const start = screen.getByLabelText('Morning start');
    expect(start).toHaveValue('09:00');
    await user.clear(screen.getByLabelText('Grace (minutes)'));
    await user.type(screen.getByLabelText('Grace (minutes)'), '5');
    await user.click(screen.getByRole('button', { name: 'Save attendance rules' }));
    const call = db.rpc.mock.calls.find(([fn]) => fn === 'save_work_place')!;
    const sent = call[1] as { p_id: string; p_changes: Row };
    expect(sent.p_id).toBe(MARKET);
    expect(sent.p_changes).toMatchObject({ grace_minutes: 5, morning_clock_in: '09:00' });
    expect(sent.p_changes).not.toHaveProperty('owner_clocks_in');
    expect(db.rpc.mock.calls.some(([fn]) => fn === 'update_branch_settings')).toBe(false);
  });
});

describe('People of the second store (AUTH-07)', () => {
  it('Add user: Attendance asks for the store and not for a code', async () => {
    vi.mocked(api.createUser).mockResolvedValue({ uid: 'x', resetLink: 'https://x/y' });
    const { user } = show(<AddUserPage />);
    await user.type(screen.getByLabelText('Full name'), 'Ben Torres');
    await user.type(screen.getByLabelText('Email'), 'ben@x.co');
    expect(screen.queryByRole('radiogroup', { name: 'Store' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Attendance' }));
    expect(screen.getByText('Clock in and vale only')).toBeInTheDocument();
    expect(screen.queryByLabelText('User code')).toBeNull();

    // Pay follows the store, so it is never guessed.
    await screen.findByRole('radiogroup', { name: 'Store' });
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('Pick the store.')).toBeInTheDocument();
    expect(api.createUser).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: 'Market branch' }));
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    await waitFor(() =>
      expect(api.createUser).toHaveBeenCalledWith({
        displayName: 'Ben Torres',
        email: 'ben@x.co',
        role: 'attendance',
        placeId: MARKET,
      }),
    );
  });

  it('Add user: every other role still needs a code', async () => {
    const { user } = show(<AddUserPage />);
    await user.click(screen.getByRole('button', { name: 'Add user' }));
    expect(await screen.findByText('Use 2 to 6 letters or digits.')).toBeInTheDocument();
    expect(screen.getByText('Enter a name.')).toBeInTheDocument();
  });

  it('the Users list says the store', async () => {
    show(<UsersPage />);
    expect(await screen.findAllByText('Attendance · Market branch')).toHaveLength(2);
  });

  it('a wrong store is corrected after one more question', async () => {
    const { user } = show(<UserDetailPage />, '/settings/users/a2', '/settings/users/:uid');
    const main = await screen.findByRole('radio', { name: 'Main store' });
    expect(screen.queryByLabelText('User code')).toBeNull();
    await user.click(main);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Move Ben Torres to Main store?');
    expect(db.rpc).not.toHaveBeenCalledWith('set_person_place', expect.anything());
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(db.rpc).toHaveBeenCalledWith(
      'set_person_place',
      expect.objectContaining({ p_user: 'a2', p_place: null }),
    );
  });

  it.each(['attendance', 'approval_requests', 'cash_advances', 'payslips'])(
    'someone with a record in %s shows their store as plain text',
    async (table) => {
      for (const each of ['attendance', 'approval_requests', 'cash_advances', 'payslips']) {
        db.rows[each] = [];
      }
      const column = table === 'approval_requests' ? 'requested_by' : 'user_id';
      db.rows[table] = [{ id: 'x', [column]: 'a2' }];
      show(<UserDetailPage />, '/settings/users/a2', '/settings/users/:uid');
      expect(await screen.findByText('Market branch')).toBeInTheDocument();
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
      expect(screen.queryByRole('radio', { name: 'Main store' })).toBeNull();
    },
  );

  it('a record made meanwhile: the server refuses, and the page says why', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'has_records' } });
    const { user } = show(<UserDetailPage />, '/settings/users/a2', '/settings/users/:uid');
    await user.click(await screen.findByRole('radio', { name: 'Main store' }));
    await user.click(await screen.findByRole('button', { name: 'Move' }));
    expect(await screen.findByText('Has days or vale here. Can’t move.')).toBeInTheDocument();
  });

  it('Sales has no store choice', async () => {
    show(<UserDetailPage />, '/settings/users/s1', '/settings/users/:uid');
    expect(await screen.findByLabelText('User code')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Store' })).toBeNull();
  });
});

it('a fix request says the store of the one who asked', () => {
  const request = toRequest({
    id: 'q1',
    type: 'attendance_fix',
    after: {
      workDate: '2026-12-27',
      in: '08:00',
      label: 'Ana Lim, Dec 27',
      store: 'Market branch',
    },
    before: { day: {} },
    reason: 'Forgot',
    status: 'pending',
    created_at: '2026-12-28T02:00:00Z',
  });
  const context = {
    title: () => ({ label: 'Attendance fix · Ana Lim, Dec 27', to: '/attendance' }),
  } as unknown as RequestContext;
  show(
    <ul>
      <WaitingCard
        request={request}
        context={context}
        asker="Ana Lim"
        outdated={false}
        footer={null}
      />
    </ul>,
  );
  expect(screen.getByText(/^Ana Lim · Market branch · /)).toBeInTheDocument();
});
