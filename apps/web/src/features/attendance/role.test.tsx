import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { navItems, phoneNav } from '@/components/nav';
import { ROLE_HOME, ROLE_LABELS, parseProfileAccess } from '@/features/auth/roles';
import { MyValePage } from '@/features/payroll/MyValePage';
import { useSession } from '@/stores/session';
import { rpcAnswer, sessionOf } from '@/test/rpc';
import { AttendancePage } from './AttendancePage';
import { manilaDay, storeIdleMinutes } from './clock';
import { addDays, dayName } from './report';

/** The Attendance role (AUTH-07): its own days, its own requests and its own vale. */
type Json = Record<string, unknown>;
const server = vi.hoisted(() => ({
  calls: [] as { fn: string; args: Json }[],
  tables: [] as string[],
  own: { days: [] as Json[], requests: [] as Json[] },
  vale: null as Json | null,
  failVale: false,
}));
const today = manilaDay(new Date());
const yesterday = addDays(today, -1);

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) => {
      server.tables.push(table);
      throw new Error(`The server refuses ${table}`);
    },
    auth: { getSession: () => sessionOf(useSession.getState().user?.uid) },
    rpc: (fn: string, args: Json) => {
      server.calls.push({ fn, args });
      if (fn === 'attendance_today') {
        return Promise.resolve({
          data: {
            today,
            canClock: true,
            record: null,
            rules: null,
            storeLocationSet: true,
            idleLockMinutes: 5,
            store: 'Market branch',
            firstIn: addDays(today, -40),
            restWeekday: null,
            since: addDays(today, -60),
          },
          error: null,
        });
      }
      if (fn === 'my_attendance') return Promise.resolve({ data: server.own, error: null });
      if (fn === 'my_vale') {
        return Promise.resolve(
          server.failVale
            ? { data: null, error: { message: 'x' } }
            : { data: server.vale, error: null },
        );
      }
      return rpcAnswer({ data: null, error: null, status: 200 });
    },
  },
}));
vi.mock('@/lib/realtime', () => ({
  watchTable: ({ table }: { table: string }) => {
    server.tables.push(table);
    return () => undefined;
  },
}));
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  watchOutboxClock: (_uid: string, onChange: (items: unknown[]) => void) => {
    onChange([]);
    return () => undefined;
  },
}));

const workedDay = (day: string, extra: Json = {}): Json => ({
  id: `d-${day}`,
  user_id: 'u9',
  user_name: 'Ana Lim',
  work_date: day,
  kind: 'worked',
  in_at: `${day}T08:20:00+08:00`,
  out_at: `${day}T18:00:00+08:00`,
  start_type: 'morning',
  late_minutes: 20,
  day_type: 'whole',
  day_credit: 1,
  early_minutes: 0,
  overtime_minutes: 0,
  flags: [],
  rules: {},
  note: null,
  ...extra,
});
const calls = (fn: string) => server.calls.filter((call) => call.fn === fn);
const show = (page: React.ReactNode) => {
  render(<MemoryRouter>{page}</MemoryRouter>);
  return userEvent.setup();
};

beforeEach(() => {
  localStorage.clear();
  server.calls = [];
  server.tables = [];
  server.own = { days: [workedDay(yesterday)], requests: [] };
  server.vale = { left: 0, items: [] };
  server.failVale = false;
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u9',
      email: 'a@x.co',
      displayName: 'Ana Lim',
      role: 'attendance',
      branchId: 'main',
      secondFactor: false,
    },
  });
});

describe('the Attendance role in the app (AUTH-07)', () => {
  it('is known, starts on My attendance and has two places', () => {
    expect(parseProfileAccess({ role: 'attendance', branch_id: 'main', active: true })?.role).toBe(
      'attendance',
    );
    expect(ROLE_LABELS.attendance).toBe('Attendance');
    expect(ROLE_HOME.attendance).toBe('/attendance');
    const items = navItems('attendance', 0, { reports: true, credit: true, payroll: true });
    expect(items.map((item) => [item.short, item.label, item.to])).toEqual([
      ['Attendance', 'My attendance', '/attendance'],
      ['Vale', 'My vale', '/my-vale'],
    ]);
    expect(phoneNav('attendance', items).more).toEqual([]);
  });

  it('shows the clock and their own days, and never asks for a table', async () => {
    show(<AttendancePage />);
    expect(await screen.findByRole('button', { name: 'Clock in' })).toBeInTheDocument();
    const days = await screen.findByRole('region', { name: 'My days' });
    expect(within(days).getByText('8:20 AM – 6:00 PM')).toBeInTheDocument();
    expect(within(days).getByText(/Late 20 min/)).toBeInTheDocument();
    expect(days.textContent).not.toContain('₱');
    expect(calls('my_attendance')[0]?.args).toEqual({ p_from: addDays(today, -29), p_to: today });
    expect(server.tables).toEqual([]);
  });

  it('asks for a fix, and the day then says so', async () => {
    server.own.days = [];
    const user = show(<AttendancePage />);
    await user.click(
      await screen.findByRole('button', { name: `Ask to fix ${dayName(yesterday)}` }),
    );
    const sheet = await screen.findByRole('dialog');
    await user.type(within(sheet).getByLabelText('Time in'), '08:00');
    await user.type(within(sheet).getByLabelText('Reason'), 'Forgot');
    server.own.requests = [
      {
        id: 'r1',
        type: 'attendance_fix',
        status: 'pending',
        reason: 'Forgot',
        created_at: `${today}T01:00:00Z`,
        after: { workDate: yesterday, in: '08:00:00', out: null },
      },
    ];
    await user.click(within(sheet).getByRole('button', { name: 'Send to the Admin' }));
    expect(
      await screen.findByRole('button', { name: `Fix asked, ${dayName(yesterday)}` }),
    ).toBeInTheDocument();
    expect(calls('request_attendance_fix')).toHaveLength(1);
  });

  it('withdraws a request that still waits', async () => {
    server.own.requests = [
      {
        id: 'r1',
        type: 'attendance_fix',
        status: 'pending',
        reason: 'Forgot',
        created_at: `${today}T01:00:00Z`,
        after: { workDate: yesterday, in: '08:00:00', out: null },
      },
    ];
    const user = show(<AttendancePage />);
    await user.click(
      await screen.findByRole('button', { name: `Fix asked, ${dayName(yesterday)}` }),
    );
    const box = await screen.findByRole('dialog');
    server.own.requests = [];
    await user.click(within(box).getByRole('button', { name: 'Withdraw' }));
    await waitFor(() => expect(calls('withdraw_request')[0]?.args).toMatchObject({ p_id: 'r1' }));
    await waitFor(() => expect(screen.queryByText('Asked')).toBeNull());
  });

  it('a rejected fix shows on its day with the Admin’s note, until they ask again', async () => {
    const asked = (id: string, status: string, hour: string, note: string | null) => ({
      id,
      type: 'attendance_fix',
      status,
      owner_note: note,
      created_at: `${today}T0${hour}:00:00Z`,
      after: { workDate: yesterday, in: '08:00:00', out: null },
    });
    server.own.days = [workedDay(yesterday, { out_at: null, flags: ['no_out'] })];
    server.own.requests = [
      asked('r1', 'rejected', '1', 'Older answer'),
      asked('r2', 'rejected', '2', 'You were not here'),
    ];
    const { unmount } = render(
      <MemoryRouter>
        <AttendancePage />
      </MemoryRouter>,
    );
    expect(await screen.findByText('Rejected: You were not here')).toBeInTheDocument();
    expect(screen.queryByText(/Older answer/)).toBeNull();
    expect(
      screen.getByRole('button', { name: `Ask to fix ${dayName(yesterday)}` }),
    ).toBeInTheDocument();
    unmount();

    server.own.requests.push(asked('r3', 'pending', '3', null));
    show(<AttendancePage />);
    expect(await screen.findByText('Asked')).toBeInTheDocument();
    expect(screen.queryByText(/Rejected/)).toBeNull();
  });

  it('keeps the store’s lock time from the clock’s answer', async () => {
    expect(storeIdleMinutes('u9')).toBeNull();
    show(<AttendancePage />);
    await waitFor(() => expect(storeIdleMinutes('u9')).toBe(5));
  });
});

describe('My vale (PAY-10)', () => {
  it('shows what is owed, and how each one is taken', async () => {
    server.vale = {
      left: 1300,
      items: [
        { id: 'a', note: 'Medicine', givenOn: '2026-12-26', amount: 300, left: 300, perRun: null },
        { id: 'b', note: 'Rent', givenOn: '2026-12-03', amount: 1500, left: 1000, perRun: 500 },
      ],
    };
    show(<MyValePage />);
    expect(await screen.findByText('You owe the store')).toBeInTheDocument();
    expect(screen.getByText('₱1,300.00')).toBeInTheDocument();
    const [medicine, rent] = screen.getAllByRole('listitem');
    expect(medicine).toHaveTextContent(/Medicine₱300\.00Dec 26(, 2026)? · All next pay run/);
    expect(medicine).not.toHaveTextContent('left of');
    expect(rent).toHaveTextContent(
      /Rent₱1,000\.00Dec 3(, 2026)? · ₱500\.00 each pay runleft of ₱1,500\.00/,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(server.tables).toEqual([]);
  });

  it('nothing owed is one short card', async () => {
    show(<MyValePage />);
    expect(await screen.findByText('No vale')).toBeInTheDocument();
    expect(screen.queryByText(/₱/)).toBeNull();
  });

  it('a failed load never reads as no vale', async () => {
    server.failVale = true;
    show(<MyValePage />);
    expect(await screen.findByText('Couldn’t load your vale')).toBeInTheDocument();
    expect(screen.queryByText('No vale')).toBeNull();
  });
});
