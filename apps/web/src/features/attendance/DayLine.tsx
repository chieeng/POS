import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DayMore, DayTags } from './DayBadges';
import { dayParts, dayText, useMore } from './dayRow';
import { dayName, weekdayOf, type DayRow, type DayState } from './report';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * One day as a row, the same on the staff page and the Admin's days: the date, the times, then
 * the kind of day, its ONE tag and "Details" on one line, and "Fix" only on a day that needs it.
 * An absent day is just its red tag. A money tag never splits across lines.
 */
export function DayLine({
  day,
  state,
  row,
  fix,
  rejected,
}: {
  day: string;
  state: DayState;
  row: DayRow | null;
  /** The row's "Fix" (a button or a link), only for a day that needs it. */
  fix?: ReactNode;
  /** What the Admin answered to a rejected fix; empty when no note was written. */
  rejected?: string;
}) {
  const parts = dayParts({ state, row });
  const text = dayText({ state, row });
  const more = useMore();
  const sub = state === 'absent' && !row ? null : text.sub;
  return (
    <li className="flex flex-col border-b border-divider last:border-b-0" {...more.rowProps}>
      <div className="flex min-h-[60px] items-center gap-[10px] py-[8px]">
        <span className="flex w-[34px] flex-none flex-col items-start leading-[1.1]" aria-hidden>
          <span className="text-[12px] font-semibold text-neutral-700">
            {WEEKDAY[weekdayOf(day)]}
          </span>
          <span className="text-[18px] font-bold tabular-nums">{Number(day.slice(8))}</span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
          <span className="sr-only">{dayName(day)}: </span>
          {/* An absent day says so once, in its red tag. */}
          {state !== 'absent' && (
            <span
              className={cn(
                'text-[15px] leading-[1.25] font-bold',
                state === 'rest' || state === 'none'
                  ? 'text-neutral-700'
                  : 'whitespace-nowrap tabular-nums',
              )}
            >
              {text.title}
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] empty:hidden">
            {sub && <span className="text-[13px] text-neutral-700">{sub}</span>}
            <DayTags parts={parts} open={more.open} onToggle={more.toggle} label={dayName(day)} />
          </span>
          {rejected !== undefined && (
            <span className="text-[13px] text-danger-fg [overflow-wrap:anywhere]">
              {rejected ? `Rejected: ${rejected}` : 'Rejected'}
            </span>
          )}
        </span>
        {fix && <span className="flex flex-none justify-end">{fix}</span>}
      </div>
      {more.open && parts.more.length > 0 && <DayMore parts={parts} className="mb-[10px]" />}
    </li>
  );
}
