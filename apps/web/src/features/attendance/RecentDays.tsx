import { useState } from 'react';
import { LoadMore } from '@/components/ui/load-more';
import { manilaDay, type ClockState } from './clock';
import { DayLine, FIX_LINK } from './DayLine';
import { addDays, dayName, daysBetween, stateOf, useDays } from './report';

const WEEK = 7;
const MONTH = 30;

/**
 * ATT-15: a staff member's own days, the last 7 first and up to 30, so they see a fix the
 * Owner approved and any day with no time out. Each day is worked out as on the Owner's board
 * (ATT-14; the Nov 24, 2026 step 11 test): a working day with no time in is "Absent", the
 * usual rest day is "Rest day", and days before their own first clock-in or before the account
 * was made are "No record" (Q-ATT-1, Nov 25, 2026). The list is live: a fix or a mark shows at once.
 */
export function RecentDays({
  uid,
  version,
  person,
  onAskFix,
}: {
  uid: string;
  version: string;
  /** From the clock's answer; null until the server answered once (then no day is absent). */
  person: ClockState['person'];
  /** Opens the fix request for a day (a day with no time in or no time out, or any day). */
  onAskFix?: (day: string) => void;
}) {
  const today = manilaDay(new Date());
  const from = addDays(today, 1 - MONTH);
  const rows = useDays(from, today, { userId: uid, version, live: true });
  const [shown, setShown] = useState(WEEK);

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
    <section aria-label="My days" className="flex flex-col">
      <h2 className="m-0 pb-[2px] font-body text-[13.5px] font-bold text-neutral-700">
        {shown === WEEK ? 'Last 7 days' : 'Last 30 days'}
      </h2>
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
          return (
            <DayLine
              key={day}
              day={day}
              state={state}
              row={row}
              fix={
                onAskFix && ((state === 'absent' && !row) || state === 'no_out') ? (
                  <button
                    type="button"
                    onClick={() => onAskFix(day)}
                    aria-label={`Ask to fix ${dayName(day)}`}
                    className={FIX_LINK}
                  >
                    Fix ›
                  </button>
                ) : undefined
              }
            />
          );
        })}
      </ul>
      <LoadMore shown={shown} total={days.length} onLoadMore={() => setShown(MONTH)} />
      {/* One way to fix (the owner, Nov 27, 2026): "Fix ›" on a day, or any other day here. */}
      {onAskFix && (
        <button type="button" onClick={() => onAskFix(today)} className={`${FIX_LINK} self-end`}>
          Fix another day ›
        </button>
      )}
    </section>
  );
}
