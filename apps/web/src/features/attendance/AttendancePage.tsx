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
import { useMore, type DayParts } from './dayRow';
import { FixRequestForm } from './FixForms';
import { OwnerAttendance } from './OwnerAttendance';
import { RecentDays } from './RecentDays';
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
 * one tap each, at the store), then the last days with "Fix ›" on a day that needs it and
 * "Fix another day ›" under the list (Round 3, the owner's notes of Nov 27, 2026). For the Owner
 * it is the board, their days, the Summary, CSV and fixing a day (ATT-14).
 */
export function AttendancePage() {
  const user = useSession((s) => s.user);
  const isOwner = user?.role === 'owner';
  const state = useClockState(user?.uid, isOwner);
  // "Fix ›" on a day, or "Fix another day ›", opens the request form for that day.
  const [ask, setAsk] = useState<{ day: string; n: number; anyDay: boolean } | null>(null);
  // The days they already asked to fix and the Owner hasn't answered (their own requests only:
  // Row Level Security). The menu keeps the same live feed open, so this adds no Realtime load.
  const requests = useApprovalRequests(1);
  const asked = requests.data
    .filter((request) => request.type === 'attendance_fix' && request.status === 'pending')
    .map((request) => String(request.after.workDate ?? ''));
  return (
    <div
      className={cn(
        'flex w-full flex-col gap-[14px] px-[16px] pt-[14px] pb-[24px] md:px-[26px] md:pt-[22px]',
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
              <ClockPanel state={state} />
            </div>
          )}
          {!isOwner && user && (
            <RecentDays
              uid={user.uid}
              // A tap that reached the server changes today's line.
              version={`${state.record?.inAt?.getTime() ?? ''}-${state.record?.outAt?.getTime() ?? ''}`}
              person={state.person}
              onAskFix={
                state.canClock
                  ? (day, anyDay = false) =>
                      setAsk((before) => ({ day, anyDay, n: (before?.n ?? 0) + 1 }))
                  : undefined
              }
              asking={ask}
              asked={asked}
              // The form opens where it was asked for: under the row, or under the list.
              fixForm={
                ask && (
                  <FixRequestForm
                    key={ask.n}
                    initialDay={ask.day}
                    initiallyOpen
                    trigger={false}
                    onCancel={() => setAsk(null)}
                  />
                )
              }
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
    weekday: 'short',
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
export function ClockPanel({ state, compact = false }: { state: ClockState; compact?: boolean }) {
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
            ? `${what} saved on this phone. It’s sent when you’re back online.`
            : located
              ? `${what} recorded.`
              : `${what} recorded. Your location couldn’t be read, so the Owner will check it.`,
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
  const todayParts = todayTags(record, !!(inAt && !record?.inAt) || !!(outAt && !record?.outAt));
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
  const heading = compact && clockIn ? 'Clock in to sell' : `Today · ${shortDay(now)}`;
  const tip = compact ? (
    clockIn ? (
      'Clocking in checks you’re at the store. You can sell once you’re in.'
    ) : null
  ) : (
    <>
      {state.clockedOut && (
        <span className="mb-[6px] block">
          Done for today. If a time is wrong, tap Fix on that day to ask the Owner.
        </span>
      )}
      {state.rules && <RulesText rules={state.rules} />}
    </>
  );
  const showTip = compact ? !!tip : state.clockedOut || !!state.rules;

  // The day's words under the times: the kind of day, early out and overtime.
  const words = record?.outAt
    ? [
        record.dayType ? DAY_TYPE_LABELS[record.dayType] : null,
        record.overtimeMinutes > 0 ? `overtime ${minutesText(record.overtimeMinutes)}` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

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
              <BigTime label="Out" at={outAt} />
            </dl>
            {words && <span className="text-[13.5px] text-neutral-700">{words}</span>}
            {/* One tag, then "+N" for the rest, like the day rows below (QA row 31). */}
            <DayTags parts={todayParts} open={more.open} onToggle={more.toggle} label="today" />
            {more.open && todayParts.more.length > 0 && <DayMore parts={todayParts} />}
          </div>
        ) : (
          <div className="flex items-baseline justify-between gap-[12px]">
            {/* The page's heading already says the day. */}
            <span className="text-[15px] whitespace-nowrap text-neutral-700">
              {compact ? shortDay(now) : 'Now'}
            </span>
            {/* One line at 360 px, also from 10:00 to 12:59 (the polish pass, Nov 29). */}
            <span className="font-heading text-[34px] leading-none whitespace-nowrap tabular-nums">
              {timeText(now)}
            </span>
          </div>
        )}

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
                    ? 'Checks you’re at the store.'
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
          Your {state.refused.kind === 'clock_in' ? 'time in' : 'time out'} of{' '}
          {refusedWhen(state.refused.at)}, saved on this phone, wasn’t counted.{' '}
          {state.refused.reason} If that day’s times are wrong, tap Fix on that day
          {compact ? ' on the Attendance page.' : ' below.'}
        </PageNotice>
      )}

      <Dialog open={confirmOut} onOpenChange={(next) => !busy && setConfirmOut(next)}>
        <DialogContent>
          <DialogTitle>Clock out now?</DialogTitle>
          <DialogDescription>This ends your day. You can’t clock in again today.</DialogDescription>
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

/** "In 8:21 AM": the label small, the time big; "—" while there is none. */
function BigTime({ label, at }: { label: string; at: Date | null }) {
  return (
    <>
      <dt className="text-[14px] text-neutral-700">{label}</dt>
      <dd
        className={cn(
          'm-0 font-heading text-[26px] leading-tight whitespace-nowrap tabular-nums',
          !at && 'text-neutral-700',
        )}
      >
        {at ? timeText(at) : '—'}
      </dd>
    </>
  );
}

/**
 * Today's tags as one tag and "+N" (QA row 31): "Waiting to send" always shows, as it says
 * the tap is not in yet; of the others, the first is the tag and the rest are behind "+N".
 */
function todayTags(record: AttendanceRecord | null, waiting: boolean): DayParts {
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
  const tags = [
    ...all.slice(0, 1),
    ...(waiting ? [{ text: 'Waiting to send', tone: 'pending' as StatusTone }] : []),
  ];
  return { tags, more: all.slice(1).map((tag) => tag.text) };
}
