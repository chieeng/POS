import { ChevronDown, CircleAlert, Download, TriangleAlert } from 'lucide-react';
import { minutesText } from '@/lib/duration';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FilterChip, FilterChips } from '@/components/ui/filter-chips';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadMore } from '@/components/ui/load-more';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { download } from '@/features/catalog/export';
import { netText, usePayRates } from '@/features/payroll/data';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { flagText, manilaDay, timeText } from './clock';
import { DayMore, DayTags } from './DayBadges';
import { DayLine } from './DayLine';
import { dayParts, dayText, useMore } from './dayRow';
import { OwnerFixPanel } from './FixForms';
import { useStaff } from './fixes';
import {
  addDays,
  computedPay,
  dayName,
  daysCsv,
  outText,
  peopleIn,
  personDays,
  summaryCsv,
  toReview,
  totalsFor,
  useDays,
  useFirstClockIns,
  type DayRow,
  type Person,
  type PersonDay,
  type Totals,
} from './report';
import { DoneNotice, ReloadNotice } from '@/components/page-chrome';
import { usePickedPlace } from '@/features/store/places';
import { StoreBox } from '@/features/store/StoreBox';

/** Two views (Round 3): Today and Days. Fixing a day opens from a row's "Fix ›" or "Fix a day". */
const TABS = [
  { key: 'today', label: 'Today' },
  { key: 'days', label: 'Days' },
] as const;

/** The old tabs' links still work: History and Summary are Days now. */
function tabOf(value: string | null): 'today' | 'days' | 'fix' {
  if (value === 'fix') return 'fix';
  if (value === 'days' || value === 'history' || value === 'summary') return 'days';
  return 'today';
}

const DAYS_SHOWN = 31;
const MOST_DAYS = 366;
/** How far back the board looks for days with no time out. */
const LOOK_BACK = 30;

/**
 * The Owner's attendance (SRS ATT-11, ATT-14): today's board, each person's history, a summary
 * for any dates with CSV, and fixing a day. The tab, person and dates live in the address, so
 * a board row opens that person's history and Back returns to the board. With a second store
 * (ATT-17), the box at the top picks whose people, days and CSVs are shown; the two never mix.
 */
export function OwnerAttendance() {
  const [params, setParams] = useSearchParams();
  const tab = tabOf(params.get('tab'));
  const staff = useStaff();
  const { places, place, choose } = usePickedPlace();
  const navigate = useNavigate();
  const location = useLocation();
  // "Fix" or "Mark" on a row: once saved, back to that row with the result at the top.
  const fromRow = (location.state as { fromRow?: boolean } | null)?.fromRow === true;
  const [done, setDone] = useState<string | null>(null);
  // Only while the Fix page is still open: the Owner may tap Back before the save is done.
  const openTab = useRef<string | null>(null);
  useEffect(() => {
    openTab.current = tab;
    return () => {
      openTab.current = null;
    };
  }, [tab]);
  const go = (key: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', key);
    setParams(next);
  };
  const ready = !staff.loading && !places.loading;
  const failed = staff.error || places.error;
  // Someone opened by a link or a row is shown in their own store, whatever the box said before.
  const asked = params.get('person');
  const shownId =
    asked && asked !== EVERYONE
      ? (staff.data.find((each) => each.id === asked)?.placeId ?? null)
      : (place?.id ?? null);
  const pick = (placeId: string | null) => {
    choose(placeId);
    const next = new URLSearchParams(params);
    for (const key of ['person', 'day', 'mark']) next.delete(key);
    setParams(next, { replace: true });
  };
  return (
    <div className="flex min-w-0 flex-col gap-[16px]">
      {ready && !failed && <StoreBox places={places.data} value={shownId} onChange={pick} />}
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      <div className="flex flex-wrap items-center gap-[10px]">
        <FilterChips label="Attendance views" className="mx-0 px-0">
          {TABS.map((each) => (
            <FilterChip
              key={each.key}
              selected={tab === each.key || (tab === 'fix' && each.key === 'days')}
              className="px-[12px]"
              onClick={() => go(each.key)}
            >
              {each.label}
            </FilterChip>
          ))}
        </FilterChips>
        {tab !== 'fix' && (
          <Button variant="secondary" size="md" className="ml-auto" onClick={() => go('fix')}>
            Fix a day
          </Button>
        )}
      </div>
      {failed ? (
        <NeedsInternet />
      ) : !ready ? (
        <Loading />
      ) : tab === 'fix' ? (
        <div className="w-full max-w-[560px]">
          <OwnerFixPanel
            key={`${shownId}|${params.get('person')}|${params.get('day')}`}
            placeId={shownId}
            initialPerson={params.get('person') ?? ''}
            initialDay={params.get('day') ?? ''}
            initialAction={params.get('mark') === '1' ? 'absent' : 'times'}
            onSaved={
              fromRow
                ? (message) => {
                    setDone(message);
                    if (openTab.current === 'fix') void navigate(-1);
                  }
                : undefined
            }
          />
        </div>
      ) : (
        <Loaded
          tab={tab}
          everyone={staff.data}
          placeId={shownId}
          store={places.data.find((each) => each.id === shownId)?.name ?? ''}
        />
      )}
    </div>
  );
}

function Loading() {
  return (
    <p role="status" className="text-neutral-700">
      Loading…
    </p>
  );
}

function NeedsInternet() {
  return <ReloadNotice>Attendance needs internet</ReloadNotice>;
}

/** What every view needs before it can tell "absent" from "no record". */
function Loaded({
  tab,
  everyone,
  placeId,
  store,
}: {
  tab: 'today' | 'days';
  everyone: Person[];
  placeId: string | null;
  store: string;
}) {
  const first = useFirstClockIns();
  const staff = useMemo(
    () => everyone.filter((each) => (each.placeId ?? null) === placeId),
    [everyone, placeId],
  );
  const ours = useMemo(() => {
    const here = new Set(staff.map((each) => each.id));
    const all = new Set(everyone.map((each) => each.id));
    // An Admin who clocks in is not on the staff list: they belong to the main store.
    return (row: DayRow) => here.has(row.userId) || (placeId === null && !all.has(row.userId));
  }, [everyone, staff, placeId]);
  if (first.error) return <NeedsInternet />;
  if (first.loading) return <Loading />;
  const props = {
    staff,
    ours,
    store: store && `${slug(store)}-`,
    firstIns: new Map(first.data.map((each) => [each.userId, each.day])),
  };
  return tab === 'today' ? <Board {...props} /> : <Days {...props} />;
}

interface ViewProps {
  /** The people of the picked store. */
  staff: Person[];
  /** Whether a day belongs to the picked store. */
  ours: (row: DayRow) => boolean;
  /** The second store's name as the CSV names say it; empty for the main store. */
  store: string;
  firstIns: ReadonlyMap<string, string>;
}

// ---- Today ----------------------------------------------------------------------------------------

function Board(props: ViewProps) {
  const today = manilaDay(new Date());
  // A new day starts a new board.
  return <BoardOf key={today} today={today} {...props} />;
}

// What needs a look comes first.
function order({ state, row }: PersonDay): number {
  if (row && (row.lateMinutes > 0 || row.earlyMinutes > 0 || toReview(row).length > 0)) return 0;
  return { in: 1, done: 2, no_out: 2, not_in: 3, absent: 4, rest: 5, none: 6 }[state];
}

function BoardOf({ today, staff, ours, firstIns }: ViewProps & { today: string }) {
  const todays = useDays(today, today, { live: true });
  const before = useDays(addDays(today, -LOOK_BACK), addDays(today, -1), { openOnly: true });
  if (todays.error || before.error) return <NeedsInternet />;
  if (todays.loading || before.loading) return <Loading />;

  const rows = todays.data.filter(ours);
  const days = personDays(
    peopleIn(staff, rows),
    rows,
    { from: today, to: today },
    today,
    firstIns,
  ).sort((a, b) => order(a) - order(b));
  const noOut = before.data.filter(ours).reverse();
  const flagged = days.filter(({ row }) => toReview(row).length > 0);
  const count = (test: (day: PersonDay) => boolean) => days.filter(test).length;
  const late = count(({ row }) => !!row && row.lateMinutes > 0);

  return (
    <>
      {/* One summary line (cleanup round 1): how many are in, then only what needs a look. */}
      <section
        aria-label="Today’s counts"
        className="flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[6px]"
      >
        <p className="m-0 flex items-baseline gap-[8px]">
          <span className="font-heading text-[40px] leading-none tabular-nums md:text-[44px]">
            {count(({ row }) => row?.kind === 'worked')}
          </span>
          <span className="text-[16px] font-bold">of {days.length} in</span>
        </p>
        {/* A zero says nothing (QA row 35). Flagged and no time out are counted by "Needs you",
            and who is not in yet is in the list below. */}
        {(() => {
          const counts = (
            [
              ['late', late],
              ['left early', count(({ row }) => !!row && row.earlyMinutes > 0)],
              ['absent', count(({ state }) => state === 'absent')],
              ['rest day', count(({ state }) => state === 'rest')],
            ] as const
          ).filter(([, n]) => n > 0);
          return (
            counts.length > 0 && (
              <p className="m-0 text-[14px] text-neutral-700">
                {counts.map(([label, n]) => `${n} ${label}`).join(' · ')}
              </p>
            )
          );
        })()}
      </section>

      {noOut.length + flagged.length > 0 && <NeedsYou noOut={noOut} flagged={flagged} />}

      <section
        aria-label="Today’s board"
        className="flex flex-col rounded-[12px] bg-surface px-[16px] pt-[10px] pb-[4px] md:px-[18px]"
      >
        <h2 className="m-0 pb-[4px] font-body text-[15px] font-extrabold">
          Everyone · {dayName(today)}
        </h2>
        {days.length === 0 ? (
          <p className="pb-[8px] text-neutral-700">
            No staff yet. Add them in Settings &gt; Users.
          </p>
        ) : (
          <>
            <ul className="m-0 flex list-none flex-col p-0 md:hidden">
              {days.map((day) => (
                <PersonLine key={day.person.id} day={day} today={today} />
              ))}
            </ul>
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>In</TableHead>
                    <TableHead>Out</TableHead>
                    <TableHead>Day</TableHead>
                    <TableHead>Note</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {days.map((day) => (
                    <PersonRow key={day.person.id} day={day} today={today} />
                  ))}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </section>
    </>
  );
}

const daysOf = (id: string) => `/attendance?tab=days&person=${id}`;
const fixOf = (id: string, day: string) => `/attendance?tab=fix&person=${id}&day=${day}`;

/** The day's kind in words, for the Day column and the phone line. */
function dayWord({ state, row }: Pick<PersonDay, 'state' | 'row'>): string {
  const text = dayText({ state, row });
  if (state === 'in') return 'Working';
  if (state === 'done' || state === 'absent') return text.sub ?? text.title;
  return text.title;
}

/** A person not in yet is marked from here: absent or rest day, on the Fix tab. */
function MarkLink({
  day,
  today,
  short = false,
}: {
  day: PersonDay;
  today: string;
  short?: boolean;
}) {
  return (
    <Button asChild variant="secondary" size="md" className="relative">
      <Link
        to={`${fixOf(day.person.id, today)}&mark=1`}
        state={{ fromRow: true }}
        aria-label={`Mark ${day.person.name} absent or rest day`}
      >
        {short ? 'Mark' : 'Mark absent or rest day'}
      </Link>
    </Button>
  );
}

/** Laptop: one table row, and the details of "+N" in a row under it. */
function PersonRow({ day, today }: { day: PersonDay; today: string }) {
  const more = useMore();
  const parts = dayParts(day);
  const { person, row, state } = day;
  const worked = row?.kind === 'worked' ? row : null;
  const quiet = !worked;
  return (
    <>
      <TableRow {...more.rowProps}>
        <TableCell>
          <Link to={daysOf(person.id)} className="font-bold text-text hover:underline">
            {person.name}
          </Link>
        </TableCell>
        <TableCell
          className={cn('whitespace-nowrap tabular-nums', !worked?.inAt && 'text-neutral-700')}
        >
          {worked?.inAt ? timeText(worked.inAt) : '–'}
        </TableCell>
        <TableCell
          className={cn('whitespace-nowrap tabular-nums', !worked?.outAt && 'text-neutral-700')}
        >
          {worked?.outAt ? outText(worked) : '–'}
        </TableCell>
        <TableCell className={cn(quiet && 'text-neutral-700')}>{dayWord(day)}</TableCell>
        <TableCell>
          {state === 'not_in' ? (
            <MarkLink day={day} today={today} />
          ) : (
            <DayTags parts={parts} open={more.open} onToggle={more.toggle} label={person.name} />
          )}
        </TableCell>
      </TableRow>
      {more.open && parts.more.length > 0 && (
        <TableRow {...more.rowProps}>
          <TableCell colSpan={5} className="pt-0">
            <DayMore parts={parts} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** Phone: name, time and one tag; the whole row opens the person's days, with the details. */
function PersonLine({ day, today }: { day: PersonDay; today: string }) {
  const { person, row, state } = day;
  const worked = row?.kind === 'worked' && row.inAt ? row : null;
  return (
    <li className="relative flex min-h-[60px] items-center gap-[10px] border-b border-divider py-[7px] last:border-b-0">
      <span className="flex min-w-0 flex-1 flex-col gap-[1px] leading-[1.3]">
        <Link to={daysOf(person.id)} className={ROW_LINK}>
          {person.name}
        </Link>
        <span className="text-[13.5px] text-neutral-700 tabular-nums">
          {worked ? dayText(day).title : dayWord(day)}
        </span>
      </span>
      <span className="flex flex-col items-end gap-[4px]">
        {state === 'not_in' ? (
          <MarkLink day={day} today={today} short />
        ) : (
          dayParts(day).tags.map((tag) => (
            <StatusBadge key={tag.text} tone={tag.tone}>
              {tag.text}
            </StatusBadge>
          ))
        )}
      </span>
      <RowArrow className="text-neutral-700" />
    </li>
  );
}

/** The name's link covers its whole row (the row is `relative`). */
const ROW_LINK =
  'min-w-0 text-[15px] font-bold text-text no-underline [overflow-wrap:anywhere] before:absolute before:inset-0 before:content-[""]';

const NEEDS_SHOWN = 5;
const NEEDS_ROW =
  'relative flex min-h-[60px] items-center gap-[10px] border-t border-divider py-[7px]';

/**
 * What the Owner must act on, in one list (cleanup round 1): days with no time out in the
 * last 30 days (Fix), then today's flagged days (View).
 */
function NeedsYou({ noOut, flagged }: { noOut: DayRow[]; flagged: PersonDay[] }) {
  const [shown, setShown] = useState(NEEDS_SHOWN);
  const items = [
    ...noOut.map((row) => (
      <li key={row.id} className={NEEDS_ROW}>
        <span className="flex min-w-0 flex-1 flex-col gap-[1px] leading-[1.3]">
          <b className="text-[15px] [overflow-wrap:anywhere]">{row.userName}</b>
          <span className="flex flex-wrap items-center gap-x-[5px] text-[13.5px] text-neutral-700">
            <CircleAlert
              size={13}
              strokeWidth={ICON_STROKE}
              className="text-danger-fg"
              aria-hidden
            />
            <span className="font-semibold text-danger-fg">No time out</span>
            <span>· {dayName(row.workDate)}</span>
          </span>
        </span>
        <Button asChild variant="secondary" size="md" className="flex-none">
          <Link
            to={fixOf(row.userId, row.workDate)}
            state={{ fromRow: true }}
            aria-label={`Fix ${row.userName}, ${dayName(row.workDate)}`}
          >
            Fix
          </Link>
        </Button>
      </li>
    )),
    ...flagged.map(({ person, row }) => {
      const worked = row?.kind === 'worked' ? row : null;
      const why = worked ? toReview(row).map((flag) => flagText(flag, worked)) : [];
      return (
        <li key={`flag-${person.id}`} className={NEEDS_ROW}>
          <span className="flex min-w-0 flex-1 flex-col gap-[1px] leading-[1.3]">
            <Link
              to={daysOf(person.id)}
              aria-label={`View ${person.name}, today`}
              className={ROW_LINK}
            >
              {person.name}
            </Link>
            <span className="flex items-start gap-[5px] text-[13.5px] font-semibold text-warn-fg">
              <TriangleAlert
                size={13}
                strokeWidth={ICON_STROKE}
                className="mt-[2.5px] flex-none"
                aria-hidden
              />
              {why.join(' · ')}
            </span>
          </span>
          <RowArrow className="text-neutral-700" />
        </li>
      );
    }),
  ];
  return (
    <section
      aria-label="Needs you"
      className="flex flex-col rounded-[12px] bg-surface px-[16px] pt-[10px] md:px-[18px]"
    >
      <h2 className="m-0 font-body text-[15px] font-extrabold">Needs you · {items.length}</h2>
      {/* Money: a day with no time out isn't paid until it's fixed (ATT-11). */}
      {noOut.length > 0 && (
        <p className="m-0 pb-[6px] text-[13px] text-neutral-700">
          {flagged.length > 0
            ? 'No time out: not counted until fixed.'
            : 'Not counted until fixed.'}
        </p>
      )}
      <ul className="m-0 flex list-none flex-col p-0">{items.slice(0, shown)}</ul>
      <LoadMore
        shown={Math.min(shown, items.length)}
        total={items.length}
        onLoadMore={() => setShown((n) => n + 20)}
      />
    </section>
  );
}

// ---- Days: the Summary for everyone, or one person's days -----------------------------------------

const EVERYONE = 'all';

/**
 * Days (Round 3, the owner's notes of Nov 27 and 29, 2026): History and Summary in one view.
 * "Everyone" is the Summary, one row per person with both CSVs; a person shows their totals
 * and then their days in the same row as the staff page, with "Fix ›" where a day needs it.
 */
function Days({ staff, ours, store, firstIns }: ViewProps) {
  const payroll = useFeature('payroll');
  const [params, setParams] = useSearchParams();
  const me = useSession((s) => s.user);
  const today = manilaDay(new Date());
  const from = params.get('from') ?? addDays(today, -14);
  const to = params.get('to') ?? today;
  // The old Summary tab's links open Everyone; the old History tab's open the person.
  const person = params.get('person') ?? EVERYONE;
  const [datesOpen, setDatesOpen] = useState(false);
  const set = (name: string, value: string) => {
    if (!value) return;
    const next = new URLSearchParams(params);
    next.set(name, value);
    setParams(next, { replace: true });
  };
  const valid = (day: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T12:00:00Z`));
  let problem: string | null = null;
  if (!valid(from) || !valid(to)) {
    problem = 'Pick both days.';
  } else if (from > to) {
    problem = 'The first day is after the last day.';
  } else if (to > today) {
    problem = 'Pick no day after today.';
  } else if (from < addDays(to, 1 - MOST_DAYS)) {
    problem = 'Pick a year or less.';
  }

  return (
    <>
      {/* Phone: one line, the person and the dates; the dates open on a tap (the #145 test,
          Nov 29, 2026). Laptop: the three fields. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-[10px] md:grid-cols-[minmax(0,240px)_170px_170px]">
        <Field id="att-person" label="Person" labelClassName="max-md:sr-only">
          <select
            id="att-person"
            value={person}
            onChange={(event) => set('person', event.target.value)}
            className="min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-surface pr-[12px] pl-[15px] text-[15px]"
          >
            <option value={EVERYONE}>Everyone</option>
            {/* The Owner is on the board only with "Owner clocks in too". */}
            {me && person === me.uid && <option value={me.uid}>{me.displayName}</option>}
            {staff.map((each) => (
              <option key={each.id} value={each.id}>
                {each.name}
                {each.active ? '' : ' (deactivated)'}
              </option>
            ))}
          </select>
        </Field>
        <button
          type="button"
          aria-expanded={datesOpen}
          aria-label={`Dates: ${shortName(from)} to ${shortName(to)}`}
          onClick={() => setDatesOpen((was) => !was)}
          className="flex min-h-[48px] cursor-pointer items-center gap-[6px] rounded-[12px] border border-neutral-600 bg-surface pr-[12px] pl-[15px] text-[14px] font-bold whitespace-nowrap md:hidden"
        >
          {shortName(from)} – {shortName(to)}
          <ChevronDown
            size={16}
            strokeWidth={ICON_STROKE}
            aria-hidden
            className={cn('transition-transform', datesOpen && 'rotate-180')}
          />
        </button>
        <div
          className={cn(
            'col-span-2 grid grid-cols-2 gap-[10px] md:contents',
            !datesOpen && 'max-md:hidden',
          )}
        >
          <Field id="att-from" label="From">
            <Input
              id="att-from"
              type="date"
              size="touch"
              className="min-w-0 px-[10px]"
              value={from}
              max={to}
              onChange={(event) => set('from', event.target.value)}
            />
          </Field>
          <Field id="att-to" label="To">
            <Input
              id="att-to"
              type="date"
              size="touch"
              className="min-w-0 px-[10px]"
              value={to}
              max={today}
              onChange={(event) => set('to', event.target.value)}
            />
          </Field>
        </div>
      </div>
      {problem ? (
        <Alert variant="danger">{problem}</Alert>
      ) : person === EVERYONE ? (
        payroll ? (
          <SummaryWithPay
            key={`${from}|${to}`}
            {...{ staff, ours, store, firstIns, today, from, to }}
          />
        ) : (
          <Summary key={`${from}|${to}`} {...{ staff, ours, store, firstIns, today, from, to }} />
        )
      ) : (
        <PersonDays
          key={`${person}|${from}|${to}`}
          {...{ staff, ours, store, firstIns, today, from, to, person }}
        />
      )}
    </>
  );
}

/** "Nov 20", for the phone's dates button. */
const shortName = (day: string) => dayName(day).replace(/^\w+, /, '');

function Field({
  id,
  label,
  className,
  labelClassName,
  children,
}: {
  id: string;
  label: string;
  className?: string;
  labelClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-[6px]', className)}>
      <Label htmlFor={id} className={cn('text-[13px]', labelClassName)}>
        {label}
      </Label>
      {children}
    </div>
  );
}

interface RangeProps extends ViewProps {
  today: string;
  from: string;
  to: string;
}

/** Both CSVs, at the top of Days (the owner, Nov 29: they stay with the Summary). */
function CsvButtons({
  className,
  totals,
  days,
  name,
  from,
  to,
  pay,
}: {
  className?: string;
  totals: Totals[];
  pay?: ReadonlyMap<string, number | null>;
  days: PersonDay[];
  name: string;
  from: string;
  to: string;
}) {
  return (
    <div className={cn('grid grid-cols-2 gap-[10px]', className)}>
      <Csv
        label="Summary CSV"
        onClick={() =>
          download(
            `attendance-summary-${name}${from}-to-${to}.csv`,
            summaryCsv(totals, { from, to }, pay),
          )
        }
      />
      <Csv
        label="Every day CSV"
        onClick={() => download(`attendance-days-${name}${from}-to-${to}.csv`, daysCsv(days))}
      />
    </div>
  );
}

/** The title of the days counted; what they mean is behind (i). */
function DaysCounted() {
  return (
    <h2 className="m-0 flex items-center gap-[8px] font-body text-[15px] font-bold">
      Days counted
      <InfoTip label="How days are counted">
        1 for a whole day, ½ for a half day. A day with no time out counts once it is fixed.
      </InfoTip>
    </h2>
  );
}

const countMinutes = (count: number, minutes: number) =>
  count > 0 ? `${count}× · ${minutesText(minutes)}` : '0';

/** P6 (SRS PAY-02): late minutes of days not closed yet, shown apart and never priced. */
const openLateText = (t: Totals) => `+${minutesText(t.openLateMinutes)}, no time out yet`;

/** ATT-14: with Payroll on, each person's computed pay for the range. */
function SummaryWithPay(props: RangeProps) {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const rates = usePayRates(branchId, 0);
  if (rates.error) return <NeedsInternet />;
  if (rates.loading) return <Loading />;
  return (
    <Summary {...props} rates={new Map(rates.data.map((rate) => [rate.userId, rate.dailyRate]))} />
  );
}

function Summary({
  staff,
  ours,
  store,
  firstIns,
  today,
  from,
  to,
  rates,
}: RangeProps & { rates?: ReadonlyMap<string, number> }) {
  const [, setParams] = useSearchParams();
  const rows = useDays(from, to);
  if (rows.error) return <NeedsInternet />;
  if (rows.loading) return <Loading />;
  const mine = rows.data.filter(ours);
  const people = peopleIn(staff, mine);
  const days = personDays(people, mine, { from, to }, today, firstIns);
  const totals = people.map((person) => totalsFor(person, days));
  const pay =
    rates &&
    new Map(
      people.map((person) => [
        person.id,
        computedPay(person.id, days, rates.get(person.id) ?? null),
      ]),
    );
  const unfixed = totals.reduce((sum, t) => sum + t.noOut, 0);
  const stillOpen = to === today && days.some((d) => d.state === 'in');
  const open = (id: string) =>
    setParams((before) => {
      const next = new URLSearchParams(before);
      next.set('person', id);
      return next;
    });
  return (
    <>
      <CsvButtons
        className="max-md:hidden"
        pay={pay}
        totals={totals}
        days={days}
        name={store}
        from={from}
        to={to}
      />
      {/* One line for both (the #145 test, Nov 29): red when a day has no time out. */}
      {(unfixed > 0 || stillOpen) && (
        <Alert variant={unfixed > 0 ? 'danger' : 'info'}>
          {unfixed > 0
            ? `${unfixed} ${unfixed === 1 ? 'day' : 'days'} not counted: no time out`
            : 'Today counts once everyone clocks out'}
        </Alert>
      )}
      <section
        aria-label="Summary"
        className="rounded-[16px] bg-surface px-[16px] py-[6px] shadow-[var(--shadow-md)] md:px-[16px]"
      >
        <div className="flex min-h-[40px] items-center">
          <DaysCounted />
        </div>
        {/* Phone: one line per person, the numbers that need a look under the name. */}
        <ul className="m-0 flex list-none flex-col border-t border-divider p-0 md:hidden">
          {totals.map((t) => (
            <li key={t.person.id} className="border-b border-divider last:border-b-0">
              <button
                type="button"
                onClick={() => open(t.person.id)}
                aria-label={`${t.person.name}: ${t.credit} ${t.credit === 1 ? 'day' : 'days'} counted`}
                className="flex min-h-[60px] w-full cursor-pointer items-center gap-[12px] bg-transparent py-[8px] text-left"
              >
                <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
                  <span className="text-[15px] font-bold [overflow-wrap:anywhere]">
                    {t.person.name}
                  </span>
                  <span className="text-[13px] text-neutral-700">
                    {phoneLine(t)}
                    {pay?.get(t.person.id) === null && ' · no daily rate'}
                  </span>
                  {pay && pay.get(t.person.id) !== null && (
                    <span className="text-[13px] font-semibold">
                      {payText(pay.get(t.person.id) ?? null)}
                    </span>
                  )}
                </span>
                <span className="font-heading text-[22px] leading-none tabular-nums">
                  {t.credit}
                </span>
                <RowArrow className="text-neutral-700" />
              </button>
            </li>
          ))}
        </ul>
        <div className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                {SUMMARY_COLUMNS.map((column) => (
                  <TableHead key={column} numeric className="align-bottom whitespace-normal">
                    {column}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {totals.map((t) => (
                <TableRow key={t.person.id}>
                  <TableCell>
                    <Link
                      to={`${daysOf(t.person.id)}&from=${from}&to=${to}`}
                      className="font-bold text-text hover:underline"
                    >
                      {t.person.name}
                    </Link>
                  </TableCell>
                  <Num big>{t.credit}</Num>
                  <Num>
                    {t.whole} · {t.morningHalf + t.afternoonHalf}
                  </Num>
                  <Num tone={t.lateCount > 0 ? 'warn' : undefined}>
                    {countMinutes(t.lateCount, t.lateMinutes)}
                    {t.openLateMinutes > 0 && (
                      <span className="block text-[12px] font-normal text-neutral-700">
                        {openLateText(t)}
                      </span>
                    )}
                  </Num>
                  <Num tone={t.earlyCount > 0 ? 'warn' : undefined}>
                    {countMinutes(t.earlyCount, t.earlyMinutes)}
                  </Num>
                  <Num>{minutesText(t.overtimeMinutes)}</Num>
                  <Num tone={t.absent > 0 ? 'danger' : undefined}>{t.absent}</Num>
                  <Num tone={t.noOut > 0 ? 'danger' : undefined}>{t.noOut}</Num>
                  <Num tone={t.toReview > 0 ? 'warn' : undefined}>{t.toReview}</Num>
                  <Num strong>{formatPeso(t.flatDeductions)}</Num>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
      <CsvButtons
        className="md:hidden"
        pay={pay}
        totals={totals}
        days={days}
        name={store}
        from={from}
        to={to}
      />
      {!pay && totals.some((t) => t.minutesToPrice > 0) && (
        <p className="m-0 text-[13px] text-neutral-700">
          Late minutes priced in payroll:{' '}
          {totals
            .filter((t) => t.minutesToPrice > 0)
            .map((t) => `${t.person.name} ${minutesText(t.minutesToPrice)}`)
            .join(' · ')}
          .
        </p>
      )}
    </>
  );
}

const SUMMARY_COLUMNS = [
  'Days counted',
  'Whole · half',
  'Late',
  'Early out',
  'Overtime',
  'Absent',
  'No time out',
  'To review',
  'Late deductions',
];

/** Before vale and the Owner's additions and deductions: the payslip has those. */
const payText = (pay: number | null) =>
  pay === null ? 'No daily rate' : `${netText(pay)} before vale`;

/**
 * The phone's line under a name: only what isn't zero, the number first, money last. Late
 * minutes of days not closed yet stay apart (P6).
 */
function phoneLine(t: Totals): string {
  const parts = [
    t.absent > 0 ? `${t.absent} absent` : null,
    t.noOut > 0 ? `${t.noOut} no time out` : null,
    t.toReview > 0 ? `${t.toReview} to review` : null,
    t.lateCount > 0 ? `late ${t.lateCount}×` : null,
  ];
  return parts.filter(Boolean).join(' · ') || (t.credit > 0 ? 'All good' : 'No days yet');
}

function Num({
  children,
  tone,
  big = false,
  strong = false,
}: {
  children: ReactNode;
  tone?: 'warn' | 'danger';
  big?: boolean;
  strong?: boolean;
}) {
  return (
    <TableCell
      className={cn(
        'text-right whitespace-nowrap tabular-nums',
        big && 'font-heading text-[18px]',
        strong && 'font-bold',
        tone === 'warn' && 'font-bold text-warn-fg',
        tone === 'danger' && 'font-bold text-danger-fg',
      )}
    >
      {children}
    </TableCell>
  );
}

function PersonDays({
  staff,
  store,
  firstIns,
  today,
  from,
  to,
  person,
}: RangeProps & { person: string }) {
  const rows = useDays(from, to, { userId: person });
  const [shown, setShown] = useState(DAYS_SHOWN);
  if (rows.error) return <NeedsInternet />;
  if (rows.loading) return <Loading />;
  const who =
    staff.find((each) => each.id === person) ??
    peopleIn([], rows.data).find((each) => each.id === person);
  if (!who) return <p className="text-neutral-700">No one to show.</p>;

  const days = personDays([who], rows.data, { from, to }, today, firstIns);
  const totals = totalsFor(who, days);
  const newest = [...days].reverse();
  return (
    <>
      <CsvButtons
        className="max-md:hidden"
        totals={[totals]}
        days={days}
        name={`${store}${slug(who.name)}-`}
        from={from}
        to={to}
      />
      <TotalsCard totals={totals} />
      <section className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[4px]">
        <ul aria-label="Days" className="m-0 flex list-none flex-col p-0">
          {folded(newest)
            .slice(0, shown)
            .map((item) => {
              if ('from' in item) {
                return (
                  <li key={item.from} className="border-b border-divider last:border-b-0">
                    <details className="group">
                      <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-[10px] text-[14px] text-neutral-700 [&::-webkit-details-marker]:hidden">
                        <span className="flex-1">
                          {shortName(item.from)} – {shortName(item.to)} · no record
                        </span>
                        <ChevronDown
                          size={18}
                          strokeWidth={ICON_STROKE}
                          aria-hidden
                          className="-mr-[3.5px] group-open:rotate-180"
                        />
                      </summary>
                      <ul className="m-0 list-none p-0">
                        {item.days.map(({ day, row, state }) => (
                          <DayLine key={day} day={day} state={state} row={row} />
                        ))}
                      </ul>
                    </details>
                  </li>
                );
              }
              const { day, row, state } = item;
              return (
                <DayLine
                  key={day}
                  day={day}
                  state={state}
                  row={row}
                  fix={
                    state === 'no_out' || (state === 'absent' && !row) ? (
                      <Button asChild variant="secondary" size="md">
                        <Link
                          to={fixOf(who.id, day)}
                          state={{ fromRow: true }}
                          aria-label={`Fix ${who.name}, ${dayName(day)}`}
                        >
                          Fix
                        </Link>
                      </Button>
                    ) : undefined
                  }
                />
              );
            })}
        </ul>
        <LoadMore
          shown={Math.min(shown, newest.length)}
          total={newest.length}
          onLoadMore={() => setShown((n) => n + DAYS_SHOWN)}
        />
      </section>
      <CsvButtons
        className="md:hidden"
        totals={[totals]}
        days={days}
        name={`${store}${slug(who.name)}-`}
        from={from}
        to={to}
      />
    </>
  );
}

/** Two or more days in a row with nothing recorded are one line. */
function folded(
  days: PersonDay[],
): (PersonDay | { from: string; to: string; days: PersonDay[] })[] {
  const out: (PersonDay | { from: string; to: string; days: PersonDay[] })[] = [];
  let run: PersonDay[] = [];
  const close = () => {
    if (run.length > 1) out.push({ from: run.at(-1)!.day, to: run[0]!.day, days: run });
    else out.push(...run);
    run = [];
  };
  for (const day of days) {
    if (day.state === 'none') run.push(day);
    else {
      close();
      out.push(day);
    }
  }
  close();
  return out;
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

function Csv({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" size="md" onClick={onClick}>
      <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
      {label}
    </Button>
  );
}

/** One person's totals, one raised card: days counted big, then every number (ATT-14). */
function TotalsCard({ totals: t }: { totals: Totals }) {
  const halves = t.morningHalf + t.afternoonHalf;
  const lines: [label: string, value: string | number, tone?: 'warn' | 'danger'][] = [
    // Without a half day, the big number already says it.
    ...(halves > 0
      ? ([
          ['Whole days', t.whole],
          ['Half days', halves],
        ] as [string, number][])
      : []),
    ['Late', countMinutes(t.lateCount, t.lateMinutes), t.lateCount > 0 ? 'warn' : undefined],
    ...(t.openLateMinutes > 0
      ? [['Late, no time out yet', minutesText(t.openLateMinutes)] as [string, string]]
      : []),
    [
      'Early out',
      countMinutes(t.earlyCount, t.earlyMinutes),
      t.earlyCount > 0 ? 'warn' : undefined,
    ],
    ['Overtime', minutesText(t.overtimeMinutes)],
    ['Absent', t.absent, t.absent > 0 ? 'danger' : undefined],
    ['Rest days', t.rest],
    ['No time out', t.noOut, t.noOut > 0 ? 'danger' : undefined],
    ['To review', t.toReview, t.toReview > 0 ? 'warn' : undefined],
    ['Late deductions', formatPeso(t.flatDeductions)],
  ];
  if (t.minutesToPrice > 0) lines.push(['Late, priced in payroll', minutesText(t.minutesToPrice)]);
  // A zero says nothing: only the lines that have something.
  const shown = lines.filter(
    ([, value]) => ![0, '0', minutesText(0), formatPeso(0)].includes(value),
  );
  return (
    // Round 3: "Days counted" is the big figure at the right; every other total is a label at
    // the left and its value at the right, on one grid (the owner, Dec 6, 2026).
    <section
      aria-label={t.person.name}
      className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
    >
      <div className="flex items-center justify-between gap-[10px]">
        <DaysCounted />
        <span className="font-heading text-[32px] leading-none tabular-nums">{t.credit}</span>
      </div>
      <dl className="m-0 grid empty:hidden grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] gap-y-[5px] border-t border-divider pt-[10px] text-[14px]">
        {shown.map(([label, value, tone]) => (
          <Fragment key={label}>
            <dt className="text-neutral-700">{label}</dt>
            <dd
              className={cn(
                'm-0 text-right font-bold whitespace-nowrap tabular-nums',
                tone === 'warn' && 'text-warn-fg',
                tone === 'danger' && 'text-danger-fg',
              )}
            >
              {value}
            </dd>
          </Fragment>
        ))}
      </dl>
    </section>
  );
}
