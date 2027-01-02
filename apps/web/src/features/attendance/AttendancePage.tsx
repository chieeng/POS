import { Clock, MapPin } from 'lucide-react';
import { minutesText } from '@/lib/duration';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { InfoTip } from '@/components/ui/info-tip';
import type { StatusTone } from '@/components/ui/status-badge';
import { useApprovalRequests } from '@/features/approvals/data';
import { useOnline } from '@/hooks/useOnline';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { DayMore, DayTags } from './DayBadges';
import { dayParts, lateWords, useMore, type DayParts } from './dayRow';
import { FixRequestForm } from './FixForms';
import { OwnerAttendance } from './OwnerAttendance';
import { OwnDays } from './OwnDays';
import { RecentDays } from './RecentDays';
import type { DayRow } from './report';
import {
  clock,
  ClockError,
  clockText,
  DAY_TYPE_LABELS,
  describeClockError,
  flagText,
  manilaDay,
  timeText,
  useClockState,
  type AttendanceRecord,
  type ClockKind,
  type ClockState,
} from './clock';
import { PageTitle, PageNotice, DoneNotice } from '@/components/page-chrome';

/** "Fri, Nov 27", store time. */
const shortDay = (at: Date) =>
  at.toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Manila',
  });

/** The time now, for the clock-in card; it moves on every 15 seconds. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/**
 * My attendance (SRS ATT-01..05, ATT-11, ATT-12, ATT-15): today's card (time in and time out,
 * one tap each, at the store), then the last days with "Fix" on a day that needs it and
 * "Fix another day" at the top of the list; both open a pop-up. For the Owner
 * it is the board, their days, the Summary, CSV and fixing a day (ATT-14).
 */
export function AttendancePage() {
  const user = useSession((s) => s.user);
  const isOwner = user?.role === 'owner';
  // AUTH-07: this role reads its days through one function; the tables refuse it.
  const clocksOnly = user?.role === 'attendance';
  const [fixesSent, setFixesSent] = useState(0);
  const state = useClockState(user?.uid, isOwner);
  // "Fix" on a day, or "Fix another day", opens the request form for that day.
  const [ask, setAsk] = useState<{
    day: string;
    n: number;
    anyDay: boolean;
    missing: 'in' | 'out';
  } | null>(null);
  const [todayRow, setTodayRow] = useState<DayRow | null>(null);
  // The list is live, the clock's answer is not: when the Admin changes today's times, ask the
  // clock again (once for each new pair of times), so the card never keeps the old ones.
  const askedAgain = useRef('');
  const { record, canClock, reload } = state;
  useEffect(() => {
    if (!canClock || todayRow?.kind !== 'worked') return;
    const times = (day: { inAt: Date | null; outAt: Date | null } | null) =>
      `${day?.inAt?.getTime() ?? ''}-${day?.outAt?.getTime() ?? ''}`;
    const now = times(todayRow);
    if (now === times(record) || now === askedAgain.current) return;
    askedAgain.current = now;
    reload();
  }, [todayRow, record, canClock, reload]);
  // The days they already asked to fix and the Owner hasn't answered (their own requests only:
  // Row Level Security). The menu keeps the same live feed open, so this adds no Realtime load.
  const requests = useApprovalRequests(1, clocksOnly);
  const asked = requests.data
    .filter((request) => request.type === 'attendance_fix' && request.status === 'pending')
    .map((request) => String(request.after.workDate ?? ''));
  // A tap that reached the server changes today's line.
  const version = `${state.record?.inAt?.getTime() ?? ''}-${state.record?.outAt?.getTime() ?? ''}`;
  const onAskFix = state.canClock
    ? (day: string, anyDay = false, missing: 'in' | 'out' = 'in') =>
        setAsk((before) => ({ day, anyDay, missing, n: (before?.n ?? 0) + 1 }))
    : undefined;
  return (
    <div
      className={cn(
        'flex w-full flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:pt-[22px]',
        isOwner ? 'max-w-[1180px]' : 'max-w-[560px]',
      )}
    >
      <PageTitle>{isOwner ? 'Attendance' : 'My attendance'}</PageTitle>
      {/* The Owner's board doesn't wait for their own clock. */}
      {state.loading && !isOwner ? (
        <p role="status" className="text-neutral-700">
          Loading…
        </p>
      ) : (
        <>
          {state.canClock && (
            <div className="w-full max-w-[560px]">
              <ClockPanel state={state} day={todayRow} />
            </div>
          )}
          {clocksOnly && user && (
            <OwnDays
              uid={user.uid}
              version={`${version}-${fixesSent}`}
              person={state.person}
              onAskFix={onAskFix}
              onToday={setTodayRow}
            />
          )}
          {!isOwner && !clocksOnly && user && (
            <RecentDays
              uid={user.uid}
              version={version}
              person={state.person}
              onAskFix={onAskFix}
              asked={asked}
              onToday={state.canClock ? setTodayRow : undefined}
            />
          )}
          {ask && (
            <FixRequestForm
              key={ask.n}
              initialDay={ask.day}
              anyDay={ask.anyDay}
              missing={ask.missing}
              onSent={() => setFixesSent((n) => n + 1)}
            />
          )}
          {isOwner && <OwnerAttendance />}
        </>
      )}
    </div>
  );
}

/** "Sat, Nov 21, 7:58 AM", store time. */
const refusedWhen = (at: Date) =>
  at.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  });

/** The day's rules in plain words, from the Owner's settings: behind the card's (i). */
function RulesText({ rules }: { rules: NonNullable<ClockState['rules']> }) {
  return (
    <span className="flex flex-col gap-[4px]">
      <span>
        <b>Morning:</b> in by {clockText(rules.latestIn)}
        {rules.ownTime ? ' (your own time)' : ''}, {rules.graceMinutes}-minute grace
      </span>
      <span>
        <b>Afternoon half day:</b> in from {clockText(rules.afternoonLine)}, by{' '}
        {clockText(rules.afternoonStart)}
      </span>
      <span>
        <b>Time out:</b> from {clockText(rules.earliestOut)} (before{' '}
        {clockText(rules.morningOutLine)} is a morning half day)
      </span>
    </span>
  );
}

/**
 * The clock, one raised card (Round 3, pop-up sets 4 and 5): before the time in, the time now
 * big and Clock in inside; then In and Out big, the day's tag and Clock out; then the day's
 * result, with "Done for today" behind (i). Also on Sell before the first sale of the day
 * (ATT-16, `compact`). Red warnings, the offline line and money never go behind (i).
 */
export function ClockPanel({
  state,
  compact = false,
  day = null,
}: {
  state: ClockState;
  compact?: boolean;
  /** Today's saved row: it adds a late deduction in pesos and the Admin's change to the card. */
  day?: DayRow | null;
}) {
  const user = useSession((s) => s.user);
  const online = useOnline();
  const now = useNow();
  const [busy, setBusy] = useState<ClockKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A tap saved offline remembers its kind, so the note follows it once it is sent (the Nov 27
  // step 11 test: "saved on this phone" stayed after the time out was sent).
  const [notice, setNotice] = useState<{ text: string; saved: ClockKind | null } | null>(null);
  const [confirmOut, setConfirmOut] = useState(false);
  const record = state.record;
  const more = useMore();

  // A second tap before the button shows it is busy does nothing (no double clock tap).
  const tapping = useRef(false);
  const tap = async (kind: ClockKind) => {
    if (!user || tapping.current) return;
    tapping.current = true;
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      // The screen was opened yesterday: no Clock out after midnight (decision H, ATT-01).
      if (kind === 'clock_out' && manilaDay(new Date()) !== state.day) {
        state.reload();
        throw new ClockError('past_midnight');
      }
      const { result, located } = await clock(kind, { uid: user.uid, branchId: user.branchId });
      const what = kind === 'clock_in' ? 'Time in' : 'Time out';
      setNotice({
        text:
          result === 'saved'
            ? `${what} saved. Sent when you’re online.`
            : located
              ? `${what} recorded.`
              : `${what} recorded. Location not checked.`,
        saved: result === 'saved' ? kind : null,
      });
      state.reload();
    } catch (caught) {
      setError(describeClockError(caught));
    } finally {
      tapping.current = false;
      setBusy(null);
      setConfirmOut(false);
    }
  };
  // Offline the location may take up to 30 s (the owner, Nov 29, 2026): say so while waiting.
  const finding = 'Finding your location… (up to 30 s)';

  const inAt = record?.inAt ?? state.waitingIn;
  const outAt = record?.outAt ?? state.waitingOut;
  // Only the row that says the same times as the clock.
  const saved =
    day?.kind === 'worked' &&
    day.workDate === record?.workDate &&
    day.inAt?.getTime() === record.inAt?.getTime() &&
    day.outAt?.getTime() === record.outAt?.getTime()
      ? day
      : null;
  const todayParts = todayTags(
    record,
    saved,
    !!(inAt && !record?.inAt) || !!(outAt && !record?.outAt),
  );
  // The saved tap reached the server: say so instead of "saved on this phone".
  const sentNow =
    notice?.saved === 'clock_in'
      ? !state.waitingIn && !!record?.inAt
      : notice?.saved === 'clock_out'
        ? !state.waitingOut && !!record?.outAt
        : false;
  const noticeText = sentNow
    ? `${notice?.saved === 'clock_in' ? 'Time in' : 'Time out'} sent.`
    : notice?.text;

  const clockIn = !state.clockedIn;
  const sellClockIn = compact && clockIn && !inAt;
  const heading = compact && clockIn ? 'Clock in to sell' : shortDay(now);
  const tip = compact ? (
    clockIn ? (
      'Clocking in checks you’re at the store. You can sell once you’re in.'
    ) : null
  ) : (
    <>
      {state.clockedOut && <span className="mb-[6px] block">Done for today.</span>}
      {state.rules && <RulesText rules={state.rules} />}
    </>
  );
  const showTip = compact ? !!tip : state.clockedOut || !!state.rules;

  // The day's words under the times: the kind of day, early out and overtime.
  const words = [
    record?.outAt && record.dayType ? DAY_TYPE_LABELS[record.dayType] : null,
    saved && lateWords({ state: saved.outAt ? 'done' : 'in', row: saved }),
    record?.outAt && record.overtimeMinutes > 0
      ? `overtime ${minutesText(record.overtimeMinutes)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex flex-col gap-[12px]">
      <section
        aria-label="Today"
        className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)] md:p-[20px]"
      >
        {!sellClockIn && (
          <div className="flex items-center gap-[6px]">
            <h2 className="m-0 font-body text-[16px] font-bold">{heading}</h2>
            {showTip && (
              <InfoTip
                label={compact ? 'About clocking in' : 'How days count'}
                // On Sell the bubble opens upward, so the time and Clock in stay seen (#145 test).
                side={compact ? 'top' : 'bottom'}
              >
                {tip}
              </InfoTip>
            )}
            {/* Before the time in: the time now, on the day's line. */}
            {!inAt && (
              <span className="ml-auto font-heading text-[34px] leading-none whitespace-nowrap tabular-nums">
                {timeText(now)}
              </span>
            )}
          </div>
        )}

        {sellClockIn ? (
          // Sell before clocking in (the owner, Dec 6, 2026): three short lines at the left, each
          // on one line from 360 px; the time at the right, fixed-width digits, never stretched.
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[10px]">
            <div className="flex min-w-0 flex-col gap-[3px] whitespace-nowrap">
              <div className="flex items-center gap-[6px]">
                <h2 className="m-0 min-w-0 whitespace-normal font-body text-[15px] leading-[1.25] font-bold">
                  {heading}
                </h2>
                {showTip && (
                  <InfoTip label="About clocking in" side="top">
                    {tip}
                  </InfoTip>
                )}
              </div>
              <span className="text-[14px] text-neutral-700">{shortDay(now)}</span>
              <span className="flex items-center gap-[4px] text-[13px] text-neutral-700">
                <MapPin size={14} strokeWidth={ICON_STROKE} className="flex-none" aria-hidden />
                <span className="min-w-0 whitespace-normal">
                  {!online
                    ? 'Offline · saved on this phone'
                    : state.storeLocationSet
                      ? 'At the store only'
                      : 'Location not checked'}
                </span>
              </span>
            </div>
            <span className="font-heading leading-none whitespace-nowrap tabular-nums">
              <span className="text-[30px]">{timeText(now).split(/\s/)[0]}</span>
              <span className="ml-[3px] text-[15px]">{timeText(now).split(/\s/)[1]}</span>
            </span>
          </div>
        ) : inAt ? (
          <div className="flex flex-col gap-[8px]">
            {/* In and Out as aligned rows, the times at the right (the owner, Dec 6, 2026). */}
            <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-[12px] gap-y-[2px]">
              <BigTime label="In" at={inAt} />
              {outAt && <BigTime label="Out" at={outAt} />}
            </dl>
            {/* The day's words, one tag and "Details", like the day rows below (QA row 31). */}
            <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[6px] empty:hidden">
              {words && <span className="text-[13.5px] text-neutral-700">{words}</span>}
              <DayTags parts={todayParts} open={more.open} onToggle={more.toggle} label="today" />
            </div>
            {more.open && todayParts.more.length > 0 && <DayMore parts={todayParts} />}
          </div>
        ) : null}

        {error && <Alert variant="danger">{error}</Alert>}

        {clockIn ? (
          <>
            <Button
              size="lg"
              disabled={busy !== null}
              onClick={() => void tap('clock_in')}
              className="gap-[10px]"
            >
              {busy !== 'clock_in' && <Clock size={22} strokeWidth={ICON_STROKE} aria-hidden />}
              {busy === 'clock_in'
                ? !online
                  ? finding
                  : state.storeLocationSet
                    ? 'Checking you’re at the store…'
                    : 'Clocking in…'
                : error
                  ? 'Try again'
                  : 'Clock in'}
            </Button>
            {/* On Sell the card's left column says it; nothing under the button (Dec 6). */}
            {!sellClockIn && (
              <p className="m-0 flex items-start gap-[6px] text-[13px] text-neutral-700">
                <MapPin
                  size={14}
                  strokeWidth={ICON_STROKE}
                  aria-hidden
                  className="mt-[2px] flex-none"
                />
                <span>
                  {state.storeLocationSet
                    ? 'At the store only'
                    : 'Location not checked: the store’s location isn’t set yet.'}
                  {!online && (
                    <b className="text-text"> You’re offline: the time is saved on this phone.</b>
                  )}
                </span>
              </p>
            )}
          </>
        ) : !state.clockedOut ? (
          <Button
            size="lg"
            disabled={busy !== null}
            onClick={() => setConfirmOut(true)}
            className="gap-[10px]"
          >
            Clock out
          </Button>
        ) : null}
      </section>

      {notice && <DoneNotice onGone={() => setNotice(null)}>{noticeText}</DoneNotice>}
      {state.refused && (
        <PageNotice variant="danger">
          {state.refused.kind === 'clock_in' ? 'Time in' : 'Time out'}{' '}
          {refusedWhen(state.refused.at)} wasn’t counted{' '}
          <InfoTip label="Why it wasn’t counted" align="end">
            {state.refused.reason} If that day’s times are wrong, tap Fix on that day
            {compact ? ' on the Attendance page.' : '.'}
          </InfoTip>
        </PageNotice>
      )}

      <Dialog open={confirmOut} onOpenChange={(next) => !busy && setConfirmOut(next)}>
        <DialogContent>
          <DialogTitle>Clock out now?</DialogTitle>
          <DialogDescription>You can’t clock in again today.</DialogDescription>
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary" size="md" disabled={busy !== null}>
                Cancel
              </Button>
            </DialogClose>
            <Button size="md" disabled={busy !== null} onClick={() => void tap('clock_out')}>
              {busy === 'clock_out' ? (online ? 'Clocking out…' : finding) : 'Clock out'}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** "In 8:21 AM": the label small, the time big. */
function BigTime({ label, at }: { label: string; at: Date }) {
  return (
    <>
      <dt className="text-[14px] text-neutral-700">{label}</dt>
      <dd className="m-0 text-right font-heading text-[26px] leading-tight whitespace-nowrap tabular-nums">
        {timeText(at)}
      </dd>
    </>
  );
}

/**
 * Today's tags as one tag and "+N" (QA row 31): "Waiting to send" always shows, as it says
 * the tap is not in yet; of the others, the first is the tag and the rest are behind "+N".
 */
function todayTags(
  record: AttendanceRecord | null,
  saved: DayRow | null,
  waiting: boolean,
): DayParts {
  const sending = waiting ? [{ text: 'Waiting to send', tone: 'pending' as StatusTone }] : [];
  if (saved) {
    // The same tags as in the lists: the late deduction in pesos is never hidden.
    const parts = dayParts({ state: saved.outAt ? 'done' : 'in', row: saved });
    const tags: DayParts['tags'] =
      parts.tags.length > 0 ? parts.tags : [{ text: 'On time', tone: 'ok' }];
    return {
      tags: [...tags, ...sending],
      // Overtime is in the card's words.
      more: parts.more.filter((line) => !line.startsWith('Overtime ')),
    };
  }
  const all: { text: string; tone: StatusTone }[] = [];
  if (record?.inAt) {
    all.push(
      record.lateMinutes > 0
        ? { text: `Late ${minutesText(record.lateMinutes)}`, tone: 'warn' }
        : { text: 'On time', tone: 'ok' },
    );
  }
  if (record && record.earlyMinutes > 0) {
    all.push({ text: `Early out ${minutesText(record.earlyMinutes)}`, tone: 'warn' });
  }
  if (record)
    for (const flag of record.flags) all.push({ text: flagText(flag, record), tone: 'warn' });
  const tags = [...all.slice(0, 1), ...sending];
  return { tags, more: all.slice(1).map((tag) => tag.text) };
}
