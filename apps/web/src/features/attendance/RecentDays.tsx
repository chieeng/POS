import { useEffect, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { LoadMore } from '@/components/ui/load-more';
import { manilaDay, type ClockState } from './clock';
import { DayLine } from './DayLine';
import type { QueryState } from '@/hooks/useLiveRows';
import { addDays, dayName, daysBetween, lateCost, stateOf, useDays, type DayRow } from './report';

const WEEK = 7;
export const MONTH = 30;

/**
 * Whether today's line says something the card above it doesn't: a late deduction in pesos, or
 * the Owner's mark, change or reason. Otherwise today shows once, on the card (Dec 24, 2026),
 * unless a fix was asked for today: then its line says "Fix asked".
 */
function addsToCard(row: DayRow | null): boolean {
  if (!row) return false;
  const cost = lateCost(row, { open: true });
  return (
    row.kind !== 'worked' ||
    (cost.kind === 'flat' && cost.amount > 0) ||
    row.note !== null ||
    row.flags.includes('edited')
  );
}

/**
 * ATT-15: a staff member's own days, the last 7 first and up to 30, so they see a fix the
 * Owner approved and any day with no time out. Each day is worked out as on the Owner's board
 * (ATT-14; the Nov 24, 2026 step 11 test): a working day with no time in is "Absent", the
 * usual rest day is "Rest day", and days before their own first clock-in or before the account
 * was made are "No record" (Q-ATT-1, Nov 25, 2026). The list is live: a fix or a mark shows at once.
 */
export function RecentDays({
  version,
  ...list
}: { version: string } & Omit<DaysListProps, 'rows'>) {
  const today = manilaDay(new Date());
  const rows = useDays(addDays(today, 1 - MONTH), today, { userId: list.uid, version, live: true });
  return <DaysList rows={rows} {...list} />;
}

interface DaysListProps {
  rows: QueryState<DayRow>;
  uid: string;
  /** From the clock's answer; null until the server answered once (then no day is absent). */
  person: ClockState['person'];
  /** Opens the fix request for a day (a day with no time in or no time out, or any day). */
  onAskFix?: (day: string, anyDay?: boolean, missing?: 'in' | 'out') => void;
  /** Days ("YYYY-MM-DD") with a fix request still waiting for the Owner. */
  asked?: readonly string[];
  /** Given, the card above shows today's row whole, so a worked today isn't listed again. */
  onToday?: (row: DayRow | null) => void;
  /** What an asked day shows instead of "Fix asked" (Attendance withdraws it there). */
  askedMark?: (day: string) => ReactNode;
  /** The Admin's note of each day whose last fix request was rejected. */
  rejected?: ReadonlyMap<string, string>;
}

/** The list itself, for days read either way. */
export function DaysList({
  rows,
  uid,
  person,
  onAskFix,
  asked = [],
  onToday,
  askedMark,
  rejected,
}: DaysListProps) {
  const today = manilaDay(new Date());
  const from = addDays(today, 1 - MONTH);
  const [shown, setShown] = useState(WEEK);
  const todayRow = rows.data.find((row) => row.workDate === today) ?? null;
  useEffect(() => onToday?.(todayRow), [onToday, todayRow]);

  if (rows.error) {
    return <p className="m-0 text-[13px] text-neutral-700">Your past days need internet.</p>;
  }
  if (rows.loading) {
    return (
      <p role="status" className="m-0 text-[13px] text-neutral-700">
        Loading your days…
      </p>
    );
  }
  const byDay = new Map(rows.data.map((row) => [row.workDate, row]));
  const days = daysBetween(from, today).reverse();
  return (
    <section
      aria-label="My days"
      className="flex flex-col rounded-[16px] bg-surface px-[16px] pt-[10px] pb-[4px]"
    >
      <div className="flex min-h-[44px] items-center justify-between gap-[10px]">
        <h2 className="m-0 font-body text-[16px] font-bold">
          {shown === WEEK ? 'Last 7 days' : 'Last 30 days'}
        </h2>
        {/* "Fix" on a day that needs it, or any other day here. */}
        {onAskFix && (
          <Button variant="secondary" size="md" onClick={() => onAskFix(today, true)}>
            Fix another day
          </Button>
        )}
      </div>
      <ul className="m-0 flex list-none flex-col p-0">
        {days.slice(0, shown).map((day) => {
          const row = byDay.get(day) ?? null;
          // Unknown (never online yet): no day is called absent, as before.
          const state = stateOf(
            {
              id: uid,
              name: '',
              active: true,
              since: person?.since ?? today,
              restWeekday: person?.restWeekday ?? null,
            },
            day,
            row,
            today,
            person ? person.firstIn : today,
          );
          if (
            day === today &&
            state !== 'rest' &&
            !(onToday ? row && row.kind !== 'worked' : addsToCard(row)) &&
            !asked.includes(day) &&
            !rejected?.has(day)
          )
            return null;
          return (
            <DayLine
              key={day}
              day={day}
              state={state}
              row={row}
              rejected={rejected?.get(day)}
              fix={
                asked.includes(day) ? (
                  (askedMark?.(day) ?? (
                    <span className="text-[13px] whitespace-nowrap text-neutral-700">
                      Fix asked
                    </span>
                  ))
                ) : onAskFix && ((state === 'absent' && !row) || state === 'no_out') ? (
                  <Button
                    variant="secondary"
                    size="md"
                    onClick={() => onAskFix(day, false, state === 'no_out' ? 'out' : 'in')}
                    aria-label={`Ask to fix ${dayName(day)}`}
                  >
                    Fix
                  </Button>
                ) : undefined
              }
            />
          );
        })}
      </ul>
      <LoadMore shown={shown} total={days.length} onLoadMore={() => setShown(MONTH)} />
    </section>
  );
}
