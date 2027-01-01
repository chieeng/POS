import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { OpenMore } from '@/components/ui/open-more';
import { DoneNotice } from '@/components/page-chrome';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetActions, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Segmented } from '@/components/ui/segmented';
import { manilaDay, timeText } from './clock';
import { dayName, fetchDays, toDayRow } from './report';
import {
  describeFixError,
  fixDay,
  markDay,
  requestFix,
  setRestDay,
  useStaff,
  WEEKDAYS,
  type DayMark,
} from './fixes';

const daysAgo = (n: number) => {
  const date = new Date(`${manilaDay(new Date())}T12:00:00+08:00`);
  date.setDate(date.getDate() - n);
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
};

/** "01:43" for a time input, store time. */
const inputTime = (at: Date) =>
  at.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Manila',
  });

/** What a day holds now, for the Owner's fix form. */
interface Recorded {
  /** For the inputs ("HH:MM"); a time out after midnight can't be shown in one, so it's ''. */
  timeIn: string;
  timeOut: string;
  /** In words, under the inputs. */
  text: string;
  /** The boxes don't show it: a mark, or a time out after midnight. */
  hidden: boolean;
}

const fieldClass = 'flex min-w-0 flex-col gap-[6px]';
const panelClass = 'flex flex-col gap-[12px] rounded-[12px] bg-surface px-[16px] py-[14px]';

/**
 * ATT-11: staff ask the Owner to fix one of their days, with the real times and a reason: a
 * pop-up for the day tapped, or with a Day box for any other (a new `key` each time).
 */
export function FixRequestForm({
  initialDay,
  anyDay = false,
  missing = 'in',
  onSent,
}: {
  initialDay: string;
  onSent?: () => void;
  /** "Fix another day": the day is picked here. */
  anyDay?: boolean;
  /** The time that is missing on that day: its box is ready to type. */
  missing?: 'in' | 'out';
}) {
  const [open, setOpen] = useState(true);
  const [day, setDay] = useState(initialDay);
  const [timeIn, setTimeIn] = useState('');
  const [timeOut, setTimeOut] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (!timeIn && !timeOut) {
      setError('Give the time in, the time out, or both.');
      return;
    }
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    setBusy(true);
    try {
      await requestFix(day, timeIn, timeOut, reason);
      setNotice('Request sent. The Admin will decide.');
      setOpen(false);
      onSent?.();
    } catch (caught) {
      // The only invalid_input left after the checks above: no time in, recorded or given.
      // Say just that (the owner's note, Nov 24, 2026), not every rule at once.
      const message = (caught as { message?: unknown } | null)?.message;
      setError(
        message === 'invalid_input'
          ? 'This day has no time in. Add one.'
          : describeFixError(caught, false),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      <Sheet open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <SheetContent
          aria-describedby={undefined}
          onOpenAutoFocus={() =>
            document.getElementById(`fix-${missing}`)?.focus({ preventScroll: true })
          }
        >
          <div className="flex items-center gap-[8px]">
            <SheetTitle>{anyDay ? 'Ask to fix a day' : `Ask to fix ${dayName(day)}`}</SheetTitle>
            {/* Help behind (i) (the #145 test, Nov 29). */}
            <InfoTip label="About fixing a day">
              Leave a time empty to keep what is recorded.
            </InfoTip>
          </div>
          {anyDay && (
            <div className={fieldClass}>
              <Label htmlFor="fix-day" className="text-[13px]">
                Day
              </Label>
              <Input
                id="fix-day"
                type="date"
                value={day}
                min={daysAgo(30)}
                max={daysAgo(0)}
                onChange={(event) => setDay(event.target.value)}
              />
            </div>
          )}
          <div className="grid grid-cols-2 gap-[10px]">
            <div className={fieldClass}>
              <Label htmlFor="fix-in" className="text-[13px]">
                Time in
              </Label>
              <Input
                id="fix-in"
                type="time"
                value={timeIn}
                onChange={(event) => setTimeIn(event.target.value)}
              />
            </div>
            <div className={fieldClass}>
              <Label htmlFor="fix-out" className="text-[13px]">
                Time out
              </Label>
              <Input
                id="fix-out"
                type="time"
                value={timeOut}
                onChange={(event) => setTimeOut(event.target.value)}
              />
            </div>
          </div>
          <ReasonField
            id="fix-reason"
            options={USUAL.ownTimes}
            value={reason}
            onChange={setReason}
          />
          {error && <Alert variant="danger">{error}</Alert>}
          <SheetActions>
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button needsInternet disabled={busy} onClick={() => void submit()}>
              {busy ? 'Sending…' : 'Send to the Admin'}
            </Button>
          </SheetActions>
        </SheetContent>
      </Sheet>
    </>
  );
}

const ACTIONS = [
  { value: 'times', label: 'Times' },
  { value: 'absent', label: 'Absent' },
  { value: 'rest', label: 'Rest' },
  { value: 'clear', label: 'Clear' },
] as const;
type Action = (typeof ACTIONS)[number]['value'];

/**
 * ATT-11: the Owner fixes any person's day directly (times, Absent, Rest day), with a reason,
 * and sets each person's usual rest day.
 */
export function OwnerFixPanel({
  placeId = null,
  initialPerson = '',
  initialDay = '',
  initialAction = 'times',
  onSaved,
}: {
  /** The store picked in the box: only its people are listed. */
  placeId?: string | null;
  /** From the board's Fix button. */
  initialPerson?: string;
  initialDay?: string;
  /** "Mark" on someone who is not in opens on Absent. */
  initialAction?: Action;
  /** Opened from a row: the page goes back to it and shows the result. */
  onSaved?: (message: string) => void;
}) {
  const [reloads, setReloads] = useState(0);
  const staff = useStaff(reloads);
  const [person, setPerson] = useState(initialPerson);
  const [day, setDay] = useState(initialDay || daysAgo(0));
  // A deactivated person's last days may still need a fix: shown when the board points at one.
  const members = staff.data.filter(
    (member) =>
      (member.placeId ?? null) === placeId && (member.active || member.id === initialPerson),
  );
  const [action, setAction] = useState<Action>(initialAction);
  const [timeIn, setTimeIn] = useState('');
  const [timeOut, setTimeOut] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const chosen = person || members[0]?.id || '';
  const [recorded, setRecorded] = useState<Recorded | null>(null);
  const [saves, setSaves] = useState(0);

  // The day's recorded times fill the form (the Nov 24 step 11 test: from the board's Fix
  // button the time in was empty, inviting a retyped time and wrong late minutes).
  useEffect(() => {
    if (!chosen || !day) return undefined;
    let cancelled = false;
    void fetchDays(day, day, chosen).then(({ data }) => {
      if (cancelled) return;
      const row = data?.[0] ? toDayRow(data[0]) : null;
      const worked = row?.kind === 'worked' ? row : null;
      const outSameDay = worked?.outAt && manilaDay(worked.outAt) === day ? worked.outAt : null;
      const next: Recorded = {
        timeIn: worked?.inAt ? inputTime(worked.inAt) : '',
        timeOut: outSameDay ? inputTime(outSameDay) : '',
        text: !row
          ? 'Nothing recorded.'
          : row.kind === 'absent'
            ? 'Recorded: Absent.'
            : row.kind === 'rest'
              ? 'Recorded: Rest day.'
              : `Recorded: in ${worked?.inAt ? timeText(worked.inAt) : '—'}, ${
                  worked?.outAt
                    ? `out ${timeText(worked.outAt)}${outSameDay ? '' : ' (next day)'}`
                    : 'no time out'
                }.`,
        hidden: !!row && (!worked || (!!worked.outAt && !outSameDay)),
      };
      setRecorded(next);
      setTimeIn(next.timeIn);
      setTimeOut(next.timeOut);
    });
    return () => {
      cancelled = true;
    };
  }, [chosen, day, saves]);

  // Only what the Owner changed is sent: an untouched time stays exactly as recorded.
  const changedIn = timeIn === (recorded?.timeIn ?? '') ? '' : timeIn;
  const changedOut = timeOut === (recorded?.timeOut ?? '') ? '' : timeOut;

  const submit = async () => {
    setError(null);
    setNotice(null);
    if (!chosen) return;
    if (action === 'times' && !changedIn && !changedOut) {
      setError(
        recorded?.timeIn || recorded?.timeOut
          ? 'Change the time in or the time out.'
          : 'Give the time in, the time out, or both.',
      );
      return;
    }
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    setBusy(true);
    try {
      if (action === 'times') await fixDay(chosen, day, changedIn, changedOut, reason);
      else await markDay(chosen, day, action as DayMark, reason);
      setSaves((n) => n + 1);
      // Who and which day, so a fix saved to the wrong person is seen at once (the Nov 27 test).
      // One line at 375 px: "Test Staff, Dec 26: Absent."
      const whom = `${members.find((member) => member.id === chosen)?.name ?? 'This person'}, ${dayName(day).replace(/^\w+, /, '')}`;
      const message = `${whom}: ${
        { times: 'saved', absent: 'Absent', rest: 'Rest day', clear: 'mark cleared' }[action]
      }.`;
      setReason('');
      if (onSaved) onSaved(message);
      else setNotice(message);
    } catch (caught) {
      setError(describeFixError(caught));
    } finally {
      setBusy(false);
    }
  };

  const changeRestDay = async (id: string, value: string) => {
    setError(null);
    try {
      await setRestDay(id, value === '' ? null : Number(value));
      setReloads((n) => n + 1);
    } catch (caught) {
      setError(describeFixError(caught));
    }
  };

  return (
    <div className="flex flex-col gap-[16px]">
      <section aria-labelledby="owner-fix-heading" className={panelClass}>
        <h2 id="owner-fix-heading" className="font-body text-[16px] font-bold">
          Fix a day
        </h2>
        <div className="grid grid-cols-2 gap-[10px]">
          <div className={fieldClass}>
            <Label htmlFor="owner-fix-person" className="text-[13px]">
              Person
            </Label>
            <select
              id="owner-fix-person"
              value={chosen}
              onChange={(event) => setPerson(event.target.value)}
              // Its words start where the words of the boxes under it do.
              className="min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-surface pr-[12px] pl-4 text-[15px]"
            >
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.name}
                </option>
              ))}
            </select>
          </div>
          <div className={fieldClass}>
            <Label htmlFor="owner-fix-day" className="text-[13px]">
              Day
            </Label>
            <Input
              id="owner-fix-day"
              type="date"
              value={day}
              max={daysAgo(0)}
              onChange={(event) => setDay(event.target.value)}
            />
          </div>
        </div>
        <Segmented
          label="What to do"
          options={ACTIONS}
          value={action}
          onChange={(next) => {
            // The old error and reason were about the other choice.
            setAction(next);
            setError(null);
            setReason('');
          }}
        />
        {action === 'times' && (
          <div className="grid grid-cols-2 gap-[10px]">
            <div className={fieldClass}>
              <Label htmlFor="owner-fix-in" className="text-[13px]">
                Time in
              </Label>
              <Input
                id="owner-fix-in"
                type="time"
                value={timeIn}
                onChange={(event) => setTimeIn(event.target.value)}
              />
            </div>
            <div className={fieldClass}>
              <Label htmlFor="owner-fix-out" className="text-[13px]">
                Time out
              </Label>
              <Input
                id="owner-fix-out"
                type="time"
                value={timeOut}
                onChange={(event) => setTimeOut(event.target.value)}
              />
            </div>
          </div>
        )}
        {/* The boxes already show the times of the day. */}
        {recorded && (action !== 'times' || recorded.hidden) && (
          <p className="m-0 text-[13px] text-neutral-700" aria-live="polite">
            {recorded.text}
          </p>
        )}
        <ReasonField
          id="owner-fix-reason"
          options={USUAL[action]}
          value={reason}
          onChange={setReason}
        />
        {error && <Alert variant="danger">{error}</Alert>}
        {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
        <Button needsInternet size="lg" disabled={busy || !chosen} onClick={() => void submit()}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </section>

      <OpenMore title="Usual rest days" className="rounded-[12px] border-b-0 bg-surface px-[16px]">
        {members.map((member) => (
          <div key={member.id} className="flex items-center justify-between gap-[10px] text-[15px]">
            <label htmlFor={`rest-${member.id}`} className="min-w-0 [overflow-wrap:anywhere]">
              {member.name}
            </label>
            <select
              id={`rest-${member.id}`}
              value={member.restWeekday === null ? '' : String(member.restWeekday)}
              onChange={(event) => void changeRestDay(member.id, event.target.value)}
              className="min-h-[48px] flex-none rounded-[12px] border border-divider bg-surface px-[10px] text-[15px]"
            >
              <option value="">None</option>
              {WEEKDAYS.map((name, index) => (
                <option key={name} value={String(index)}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        ))}
      </OpenMore>
    </div>
  );
}
