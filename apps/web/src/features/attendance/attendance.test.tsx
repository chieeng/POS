import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession, type SessionUser } from '@/stores/session';
import { rpcAnswer, sessionOf } from '@/test/rpc';
import { AttendancePage, ClockPanel } from './AttendancePage';
import { clockText, manilaDay, refusalText, toRecord, toToday, type ClockState } from './clock';
import { describeFixError } from './fixes';
import { dayName } from './report';

type Json = Record<string, unknown>;

const server = vi.hoisted(() => ({
  today: null as Json | null,
  calls: [] as { fn: string; args: Json }[],
  error: null as { message: string; details?: string; code?: string } | null,
  status: 400,
  queued: [] as Json[],
  outbox: [] as Json[],
  /** Attendance days the tables return (any filters). */
  days: [] as Json[],
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    // The Owner's staff list (profiles), and no attendance days: one chain, any filters.
    from: (table: string) => {
      const chain = {
        select: () => chain,
        in: () => chain,
        eq: () => chain,
        is: () => chain,
        gte: () => chain,
        lte: () => chain,
        limit: () => chain,
        range: () => chain,
        order: () => chain,
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data:
              table === 'attendance'
                ? server.days
                : table !== 'profiles'
                  ? []
                  : [
                      {
                        id: 'u2',
                        display_name: 'Test Two',
                        role: 'sales',
                        active: true,
                        rest_weekday: null,
                      },
                      {
                        id: 'u5',
                        display_name: 'Test Special 5',
                        role: 'special_sales',
                        active: true,
                        rest_weekday: 0,
                      },
                    ],
            error: null,
          }).then(resolve),
      };
      return chain;
    },
    auth: { getSession: () => sessionOf(useSession.getState().user?.uid) },
    rpc: (fn: string, args: Json) => {
      server.calls.push({ fn, args });
      if (fn === 'attendance_today') return Promise.resolve({ data: server.today, error: null });
      // Each person's first clock-in: a list, as the real function returns.
      if (fn === 'attendance_first_days') return Promise.resolve({ data: [], error: null });
      if (server.error) {
        return rpcAnswer({ data: null, error: server.error, status: server.status });
      }
      return rpcAnswer({ data: {}, error: null, status: 200 });
    },
  },
}));
vi.mock('@/lib/realtime', () => ({ watchTable: () => () => undefined }));
vi.mock('@/lib/outbox', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/outbox')>()),
  watchOutboxClock: (_uid: string, onChange: (items: unknown[]) => void) => {
    onChange(server.outbox);
    return () => undefined;
  },
  addToOutbox: (item: Json) => {
    server.queued.push(item);
    return Promise.resolve();
  },
}));

const day = manilaDay(new Date());
const RULES = {
  latestIn: 480,
  ownTime: false,
  afternoonStart: 780,
  graceMinutes: 15,
  afternoonLine: 720,
  morningOutLine: 900,
  earliestOut: 1080,
};
const todayWith = (record: Json | null, extra: Json = {}): Json => ({
  today: day,
  canClock: true,
  record,
  rules: RULES,
  storeLocationSet: true,
  ...extra,
});
const RECORD = {
  work_date: day,
  in_at: `${day}T07:54:00+08:00`,
  out_at: null,
  start_type: 'morning',
  late_minutes: 0,
  day_type: null,
  early_minutes: 0,
  overtime_minutes: 0,
  flags: [],
  in_distance_m: 18,
};

function signInAs(role: SessionUser['role']) {
  useSession.setState({
    status: 'signedIn',
    user: {
      uid: 'u2',
      email: 'u@x.co',
      displayName: 'Test Two',
      role,
      branchId: 'main',
      secondFactor: role === 'owner',
    },
  });
}

function renderPage() {
  render(
    <MemoryRouter>
      <AttendancePage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const calls = (fn: string) => server.calls.filter((call) => call.fn === fn);

let geo: 'ok' | 'denied' = 'ok';
beforeEach(() => {
  server.today = todayWith(null);
  server.calls = [];
  server.error = null;
  server.queued = [];
  server.outbox = [];
  server.days = [];
  geo = 'ok';
  localStorage.clear();
  signInAs('sales');
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (
        ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
        fail: (e: { code: number; PERMISSION_DENIED: number; TIMEOUT: number }) => void,
      ) =>
        geo === 'ok'
          ? ok({ coords: { latitude: 14.5862, longitude: 121.176, accuracy: 12 } })
          : fail({ code: 1, PERMISSION_DENIED: 1, TIMEOUT: 3 }),
    },
  });
});
afterEach(() => {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
});

describe('the day’s rules', () => {
  it('reads minutes after midnight as clock times', () => {
    expect(clockText(480)).toBe('8:00 AM');
    expect(clockText(720)).toBe('12:00 PM');
    expect(clockText(1080)).toBe('6:00 PM');
  });

  it('reads the server’s answer', () => {
    expect(toToday(todayWith(RECORD)).record).toMatchObject({
      lateMinutes: 0,
      startType: 'morning',
      inDistanceM: 18,
    });
  });
});

describe('My attendance (ATT-01)', () => {
  it('asks the clock again when the Admin changed today’s times', async () => {
    server.today = todayWith(RECORD);
    server.days = [
      {
        id: 'a1',
        user_id: 'u2',
        user_name: 'Test Two',
        kind: 'worked',
        work_date: day,
        in_at: `${day}T07:30:00+08:00`,
        out_at: null,
        start_type: 'morning',
        late_minutes: 0,
        day_type: null,
        early_minutes: 0,
        overtime_minutes: 0,
        flags: ['edited'],
        note: null,
      },
    ];
    renderPage();
    await waitFor(() => expect(calls('attendance_today')).toHaveLength(2), {
      timeout: 10_000, // the first page of this file is slow on a busy computer
    });
    // Once for each new pair of times, never in a circle.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(calls('attendance_today')).toHaveLength(2);
  }, 15_000);

  it('shows today’s times and clocks in with the location', async () => {
    const user = renderPage();
    // The day's rules are behind the today card's (i) (Round 3).
    expect(screen.queryByRole('note')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'How days count' }));
    const rules = within(await screen.findByRole('note'));
    expect(rules.getByText(/in by 8:00 AM, 15-minute grace/)).toBeInTheDocument();
    expect(rules.getByText(/in from 12:00 PM, by 1:00 PM/)).toBeInTheDocument();
    expect(
      rules.getByText(/from 6:00 PM \(before 3:00 PM is a morning half day\)/),
    ).toBeInTheDocument();
    server.today = todayWith(RECORD);
    await user.click(screen.getByRole('button', { name: 'Clock in' }));
    expect(calls('clock_in')[0]?.args).toMatchObject({
      p: { deviceAt: null, lat: 14.5862, lng: 121.176, accuracy: 12 },
    });
    expect(await screen.findByText('Time in recorded.')).toBeInTheDocument();
    expect(await screen.findByText('On time')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clock out' })).toBeInTheDocument();
  });

  it('away from the store: says how far', async () => {
    server.error = { message: 'outside_radius', details: '340' };
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Clock in' }));
    expect(
      await screen.findByText('You’re 340 m from the store. Move closer.'),
    ).toBeInTheDocument();
    // The red line stays, and the button says what to do next (Round 3, set 4).
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('no location: still clocks in, and says the Admin will check', async () => {
    geo = 'denied';
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Clock in' }));
    expect(calls('clock_in')[0]?.args).toMatchObject({ p: { lat: null, lng: null } });
    expect(await screen.findByText('Time in recorded. Location not checked.')).toBeInTheDocument();
  });

  it('offline: the time in waits on this phone', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Clock in' }));
    expect(calls('clock_in')).toEqual([]);
    expect(server.queued[0]).toMatchObject({ kind: 'clock_in', uid: 'u2' });
    expect((server.queued[0]?.payload as Json).deviceAt).toEqual(expect.any(String));
    expect(await screen.findByText('Time in saved. Sent when you’re online.')).toBeInTheDocument();
  });

  it('offline: waits up to 30 s for the location, one tap only (the owner, Nov 29)', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const asked: { options: PositionOptions | undefined; ok: () => void }[] = [];
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
          _fail: unknown,
          options?: PositionOptions,
        ) =>
          asked.push({
            options,
            ok: () => ok({ coords: { latitude: 14.5862, longitude: 121.176, accuracy: 20 } }),
          }),
      },
    });
    const user = renderPage();
    const button = await screen.findByRole('button', { name: 'Clock in' });
    await user.click(button);
    const waiting = await screen.findByRole('button', {
      name: 'Finding your location… (up to 30 s)',
    });
    expect(waiting).toBeDisabled();
    await user.click(waiting);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.options).toMatchObject({ timeout: 30_000, maximumAge: 60_000 });
    asked[0]?.ok();
    expect(await screen.findByText('Time in saved. Sent when you’re online.')).toBeInTheDocument();
    expect(server.queued).toHaveLength(1);
    expect(server.queued[0]?.payload).toMatchObject({ lat: 14.5862, accuracy: 20 });
  });

  it('online: 10 s and a new reading only', async () => {
    let options: PositionOptions | undefined;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (
          ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void,
          _fail: unknown,
          given?: PositionOptions,
        ) => {
          options = given;
          ok({ coords: { latitude: 14.5862, longitude: 121.176, accuracy: 12 } });
        },
      },
    });
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Clock in' }));
    await screen.findByText('Time in recorded.');
    expect(options).toMatchObject({ timeout: 10_000, maximumAge: 0 });
  });

  it('clocks out after a confirmation, then shows the day', async () => {
    server.today = todayWith({ ...RECORD, late_minutes: 16 });
    const user = renderPage();
    expect(await screen.findByText('Late 16 min')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clock out' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('You can’t clock in again today.')).toBeInTheDocument();
    server.today = todayWith({
      ...RECORD,
      late_minutes: 16,
      out_at: `${day}T17:30:00+08:00`,
      day_type: 'whole',
      early_minutes: 30,
    });
    await user.click(dialog.getByRole('button', { name: 'Clock out' }));
    expect(calls('clock_out')).toHaveLength(1);
    expect(await screen.findByText('Whole day')).toBeInTheDocument();
    // One tag, then "Details" with the rest behind it (QA row 31).
    expect(screen.getByText('Late 16 min')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1 more for today' }));
    expect(screen.getByText('Early out 30 min')).toBeInTheDocument();
    // "Done for today" is behind the card's (i) (Round 3, set 5).
    expect(screen.queryByRole('button', { name: 'Clock out' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'How days count' }));
    expect(within(screen.getByRole('note')).getByText('Done for today.')).toBeInTheDocument();
  });

  it('the Admin doesn’t clock in unless turned on, and fixes days instead', async () => {
    signInAs('owner');
    server.today = todayWith(null, { canClock: false });
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Fix a day' }));
    expect(await screen.findByRole('heading', { name: 'Fix a day' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clock in' })).toBeNull();
  });

  it('says when the store’s location isn’t set', async () => {
    server.today = todayWith(null, { storeLocationSet: false });
    renderPage();
    expect(
      await screen.findByText('Location not checked: the store’s location isn’t set yet.'),
    ).toBeInTheDocument();
  });
});

describe('the owner’s decisions of Nov 23 (D, E, H)', () => {
  const yesterday = manilaDay(new Date(Date.now() - 24 * 60 * 60 * 1000));

  it('after midnight the clock offers Clock in, not yesterday’s Clock out (H)', async () => {
    // The server's answer is still yesterday's, with the day open.
    server.today = todayWith(
      { ...RECORD, work_date: yesterday, in_at: `${yesterday}T07:54:00+08:00` },
      { today: yesterday },
    );
    localStorage.setItem('pos.clock.u2', JSON.stringify(server.today));
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    renderPage();
    expect(await screen.findByRole('button', { name: 'Clock in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Clock out' })).toBeNull();
  });

  it('a tap refused as more than 24 hours old stays on the phone, in words (D)', async () => {
    server.outbox = [
      {
        id: 't1',
        kind: 'clock_out',
        uid: 'u2',
        branchId: 'main',
        payload: { deviceAt: `${yesterday}T18:04:00+08:00` },
        madeAt: Date.now() - 26 * 60 * 60 * 1000,
        status: 'needsAttention',
        attempts: 1,
        error: refusalText('tap_too_old'),
      },
    ];
    renderPage();
    expect(await screen.findByText(/Time out .*6:04.* wasn’t counted/)).toBeInTheDocument();
    // Why sits behind the notice's (i).
    fireEvent.click(screen.getByRole('button', { name: 'Why it wasn’t counted' }));
    expect(screen.getByText(/more than 24 hours after the tap/)).toBeInTheDocument();
  });

  it('says a fix time hasn’t happened yet (E)', () => {
    expect(describeFixError({ message: 'future_time' })).toBe('That time hasn’t happened yet.');
    // Staff can't reopen a pay run.
    expect(describeFixError({ message: 'payroll_locked' })).toMatch(/Reopen it/);
    expect(describeFixError({ message: 'payroll_locked' }, false)).toBe(
      'That day’s pay is final. Ask the Admin.',
    );
    expect(refusalText('something new')).toBe('something new');
  });
});

describe('a time out saved offline, then sent (the Nov 27 test)', () => {
  it('the note says "sent" once it reaches the server, without reopening the screen', async () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    const base: ClockState = {
      day,
      loading: false,
      canClock: true,
      record: toRecord(RECORD),
      rules: null,
      storeLocationSet: true,
      person: null,
      waitingIn: null,
      waitingOut: null,
      refused: null,
      clockedIn: true,
      clockedOut: false,
      reload: () => undefined,
    };
    const user = userEvent.setup();
    const view = render(<ClockPanel state={base} compact />);
    await user.click(screen.getByRole('button', { name: 'Clock out' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clock out' }));
    expect(await screen.findByText('Time out saved. Sent when you’re online.')).toBeInTheDocument();
    // Waiting on the phone: still "saved".
    view.rerender(
      <ClockPanel state={{ ...base, waitingOut: new Date(), clockedOut: true }} compact />,
    );
    expect(screen.getByText(/Time out saved/)).toBeInTheDocument();
    // Sent: the server's record has the time out, nothing waits.
    view.rerender(
      <ClockPanel
        state={{
          ...base,
          record: toRecord({ ...RECORD, out_at: `${day}T18:00:00+08:00`, day_type: 'whole' }),
          clockedOut: true,
        }}
        compact
      />,
    );
    expect(screen.getByText('Time out sent.')).toBeInTheDocument();
    expect(screen.queryByText(/saved on this phone/)).toBeNull();
  });
});

describe('a day with no time in, on the staff list (the Nov 24 test)', () => {
  it('“Ask to fix” opens the request for that day', async () => {
    const yesterday = manilaDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
    server.today = todayWith(null, {
      firstIn: '2026-01-01',
      restWeekday: null,
      since: '2026-01-01',
    });
    const user = renderPage();
    const asks = await screen.findAllByRole('button', { name: /^Ask to fix / });
    // One red tag says it once (Round 3, set 5); "Fix" is the button at the right.
    expect(screen.getAllByText('Absent').length).toBeGreaterThan(0);
    expect(asks[0]).toHaveTextContent('Fix');
    // The first is the newest day before today: yesterday. Its pop-up is for that day only.
    await user.click(asks[0]!);
    const name = `Ask to fix ${dayName(yesterday)}`;
    const form = within(await screen.findByRole('dialog', { name }));
    expect(form.queryByLabelText('Day')).toBeNull();
    // Its help line is behind (i).
    expect(form.queryByText(/Leave a time empty/)).toBeNull();
    await user.click(form.getByRole('button', { name: 'About fixing a day' }));
    expect(form.getByText(/Leave a time empty to keep what is recorded/)).toBeInTheDocument();
    await user.type(form.getByLabelText('Time in'), '08:00');
    await user.click(form.getByRole('button', { name: 'Forgot time in' }));
    await user.click(form.getByRole('button', { name: 'Send to the Admin' }));
    expect(calls('request_attendance_fix')[0]?.args).toMatchObject({ p_day: yesterday });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel closes the pop-up and sends nothing', async () => {
    server.today = todayWith(null, {
      firstIn: '2026-01-01',
      restWeekday: null,
      since: '2026-01-01',
    });
    const user = renderPage();
    await user.click((await screen.findAllByRole('button', { name: /^Ask to fix / }))[0]!);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls('request_attendance_fix')).toEqual([]);
  });

  it('“Fix another day” sits above the list and lets them pick the day', async () => {
    server.today = todayWith(null, {
      firstIn: '2026-01-01',
      restWeekday: null,
      since: '2026-01-01',
    });
    const user = renderPage();
    const button = await screen.findByRole('button', { name: 'Fix another day' });
    const list = within(screen.getByRole('region', { name: 'My days' })).getByRole('list');
    expect(button.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(button);
    const form = within(screen.getByRole('dialog', { name: 'Ask to fix a day' }));
    expect(form.getByLabelText('Day')).toHaveValue(day);
  });

  it('today shows once: its late deduction and the Admin’s change are on the card', async () => {
    server.today = todayWith(
      { ...RECORD, late_minutes: 16 },
      { firstIn: '2026-01-01', restWeekday: null, since: '2026-01-01' },
    );
    server.days = [
      {
        ...RECORD,
        id: 'd1',
        user_id: 'u2',
        user_name: 'Test Two',
        kind: 'worked',
        late_minutes: 16,
        flags: ['edited'],
        note: 'Forgot',
        rules: { lateRule: 'flat', lateFlat: 50 },
      },
    ];
    const user = renderPage();
    const card = within(await screen.findByRole('region', { name: 'Today' }));
    expect(await card.findByText('Late −₱50.00 expected')).toBeInTheDocument();
    expect(card.getByText('late 16 min')).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: '1 more for today' }));
    expect(card.getByText('Changed by the Admin: “Forgot”')).toBeInTheDocument();
    expect(screen.getAllByText('Late −₱50.00 expected')).toHaveLength(1);
  });
});

describe('clock in before selling (ATT-16)', () => {
  it('Sell shows the clock until the day’s time in', async () => {
    const { SellPage } = await import('@/features/sales/SellPage');
    render(
      <MemoryRouter>
        <SellPage />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Sell' })).toBeInTheDocument();
    // Round 3, set 4: one card, the time now big, Clock in inside.
    expect(screen.getByRole('heading', { name: 'Clock in to sell' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clock in' })).toBeInTheDocument();
  });
});

describe('fixing a day (ATT-11)', () => {
  it('staff ask the Admin with the real time and a reason', async () => {
    server.today = todayWith(RECORD);
    const user = renderPage();
    // One way to fix (Round 3): "Fix another day" above the list.
    await user.click(await screen.findByRole('button', { name: 'Fix another day' }));
    await user.click(screen.getByRole('button', { name: 'Send to the Admin' }));
    expect(screen.getByText('Give the time in, the time out, or both.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Time out'), '18:05');
    await user.type(screen.getByLabelText('Reason'), 'Forgot to clock out');
    await user.click(screen.getByRole('button', { name: 'Send to the Admin' }));
    expect(calls('request_attendance_fix')[0]?.args).toMatchObject({
      p_day: day,
      p_in: null,
      p_out: '18:05',
      p_reason: 'Forgot to clock out',
    });
    expect(await screen.findByText(/Request sent. The Admin will decide/)).toBeInTheDocument();
  });

  it('a day with no time in says only that (the owner’s note, Nov 24)', async () => {
    server.today = todayWith(RECORD);
    const user = renderPage();
    // One way to fix (Round 3): "Fix another day" above the list.
    await user.click(await screen.findByRole('button', { name: 'Fix another day' }));
    server.error = { message: 'invalid_input' };
    await user.type(screen.getByLabelText('Time out'), '18:05');
    await user.type(screen.getByLabelText('Reason'), 'Forgot to clock in');
    await user.click(screen.getByRole('button', { name: 'Send to the Admin' }));
    expect(await screen.findByText('This day has no time in. Add one.')).toBeInTheDocument();
    expect(screen.queryByText(/the times in order/)).toBeNull();
  });

  it('the Admin marks a day absent, and sets a usual rest day', async () => {
    signInAs('owner');
    server.today = todayWith(null, { canClock: false });
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Fix a day' }));
    await user.click(await screen.findByRole('radio', { name: 'Absent' }));
    await user.type(screen.getByLabelText('Reason'), 'Sick');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls('mark_attendance_day')[0]?.args).toMatchObject({
      p_user: 'u2',
      p_day: day,
      p_kind: 'absent',
      p_reason: 'Sick',
    });
    expect(await screen.findByLabelText('Test Special 5')).toHaveValue('0');
    await user.selectOptions(screen.getByLabelText('Test Two'), 'Saturday');
    expect(calls('set_rest_weekday')[0]?.args).toMatchObject({ p_user: 'u2', p_weekday: 6 });
  });

  it('the Admin’s fix shows the recorded time in, and sends only the time out added', async () => {
    // The Nov 24 step 11 test: from "No time out", the time in was empty.
    signInAs('owner');
    server.today = todayWith(null, { canClock: false });
    server.days = [
      {
        ...RECORD,
        id: 'd1',
        user_id: 'u2',
        user_name: 'Test Two',
        kind: 'worked',
        in_at: `${day}T01:43:20+08:00`,
      },
    ];
    const user = renderPage();
    await user.click(await screen.findByRole('button', { name: 'Fix a day' }));
    expect(await screen.findByLabelText('Time in')).toHaveValue('01:43');
    expect(screen.getByLabelText('Time out')).toHaveValue('');
    // The boxes say it already; without them the words do.
    expect(screen.queryByText(/Recorded:/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Change the time in or the time out.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reason'), 'Other day');
    await user.click(screen.getByRole('radio', { name: 'Absent' }));
    expect(screen.getByText(/Recorded: in 1:43.*AM, no time out\./)).toBeInTheDocument();
    // The error and the reason were about the times.
    expect(screen.queryByText('Change the time in or the time out.')).toBeNull();
    expect(screen.getByLabelText('Reason')).toHaveValue('');
    await user.click(screen.getByRole('radio', { name: 'Times' }));
    await user.type(screen.getByLabelText('Reason'), 'Forgot');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Change the time in or the time out.')).toBeInTheDocument();
    expect(calls('fix_attendance')).toEqual([]);
    await user.type(screen.getByLabelText('Time out'), '18:00');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(calls('fix_attendance')[0]?.args).toMatchObject({ p_in: null, p_out: '18:00' });
    // Says who and which day (the Nov 27 test: a fix was once saved to the wrong person).
    expect(await screen.findByText(/^Test Two, \w+ \d+: saved\.$/)).toBeInTheDocument();
  });

  it('a poor location reading says how far and how precise', async () => {
    server.today = todayWith({
      ...RECORD,
      flags: ['location_not_verified'],
      in_distance_m: 230,
      in_accuracy_m: 41.6,
    });
    renderPage();
    // The reason is behind "Details" on today's card (QA row 31).
    await userEvent.setup().click(await screen.findByRole('button', { name: '1 more for today' }));
    expect(
      screen.getByText('Location not verified: 230 m away, accuracy 42 m'),
    ).toBeInTheDocument();
  });
});
