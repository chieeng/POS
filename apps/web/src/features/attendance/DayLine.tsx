import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DayMore, DayTags } from './DayBadges';
import { dayParts, dayText, useMore } from './dayRow';
import { dayName, weekdayOf, type DayRow, type DayState } from './report';

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The small quiet "Fix ›" of a row (Round 3, the owner, Nov 27, 2026). */
export const FIX_LINK =
  'inline-flex min-h-[44px] cursor-pointer items-center justify-end bg-transparent p-0 text-[14px] font-bold text-text underline underline-offset-[3px] hover:text-neutral-800';

/**
 * One day as a row, the same on the staff page and the Owner's days (Round 3, the owner's notes
 * of Nov 27, 2026): the date, then the times and the kind of day, then ONE tag (and "+N"), then
 * "Fix ›" only on a day that needs it. Every row has the same height and grid. A money tag
 * never splits across lines (the tags don't wrap).
 */
export function DayLine({
  day,
  state,
  row,
  fix,
  wide = false,
}: {
  day: string;
  state: DayState;
  row: DayRow | null;
  /** The row's "Fix ›" (a button or a link), only for a day that needs it. */
  fix?: ReactNode;
  /** The Owner's laptop: the date in words and wider columns. */
  wide?: boolean;
}) {
  const parts = dayParts({ state, row });
  const text = dayText({ state, row });
  const more = useMore();
  const quiet = state === 'rest' || state === 'none' || state === 'absent';
  return (
    <li className="flex flex-col border-b border-divider" {...more.rowProps}>
      <div
        className={cn(
          'grid min-h-[60px] grid-cols-[40px_minmax(0,1fr)_auto_44px] items-center gap-x-[8px] py-[6px]',
          wide && 'md:grid-cols-[120px_minmax(0,1fr)_240px_70px] md:gap-x-[12px]',
        )}
      >
        <span className="flex flex-col items-center leading-[1.1]" aria-hidden>
          <span className={cn('text-[12px] font-semibold text-neutral-700', wide && 'md:hidden')}>
            {WEEKDAY[weekdayOf(day)]}
          </span>
          <span className={cn('text-[18px] font-bold tabular-nums', wide && 'md:hidden')}>
            {Number(day.slice(8))}
          </span>
          {wide && (
            <span className="hidden self-start text-[15px] font-semibold md:inline">
              {dayName(day)}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-col gap-[1px]">
          <span className="sr-only">{dayName(day)}: </span>
          <span
            className={cn(
              'text-[15px] font-bold',
              quiet ? 'text-neutral-700' : 'whitespace-nowrap tabular-nums',
            )}
          >
            {/* An absent day says so once, in its red tag; the row shows a dash. */}
            {state === 'absent' ? '—' : text.title}
          </span>
          {text.sub && (state !== 'absent' || row?.kind === 'absent') && (
            <span className="text-[13px] text-neutral-700">{text.sub}</span>
          )}
        </span>
        <DayTags
          parts={absentParts(parts, state, row)}
          open={more.open}
          onToggle={more.toggle}
          label={dayName(day)}
          className={cn('flex-nowrap justify-end', wide && 'md:justify-start')}
        />
        <span className="flex justify-end">{fix}</span>
      </div>
      {more.open && parts.more.length > 0 && (
        <DayMore parts={parts} className={cn('mb-[8px] ml-[48px]', wide && 'md:ml-[132px]')} />
      )}
    </li>
  );
}

/**
 * An absent day with no time in says so in its one red tag ("Absent · no time in"); a day the
 * Owner marked keeps "Absent" with "Marked by the Owner" in its words.
 */
function absentParts(
  parts: ReturnType<typeof dayParts>,
  state: DayState,
  row: DayRow | null,
): ReturnType<typeof dayParts> {
  if (state !== 'absent') return parts;
  if (row?.kind === 'absent') return parts;
  const kind = 'Absent · no time in';
  return {
    ...parts,
    tags: parts.tags.map((tag) => (tag.text === 'Absent' ? { ...tag, text: kind } : tag)),
  };
}
