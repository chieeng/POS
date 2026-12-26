import { useState } from 'react';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { addDays, useReport } from './data';

const at = (day: string) => new Date(`${day}T12:00:00+08:00`);
const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  at(day).toLocaleDateString('en-PH', { ...options, timeZone: 'Asia/Manila' });

/** Bars are as tall as their share of the best day; a day with no sales keeps a thin foot. */
const PLOT = 96;

/**
 * Sales of the seven days that end on the last day shown. One bar per day, the first and the last
 * on the page's edges; the chosen day
 * (the last one at first) is dark, and a tapped day's exact amount is written above the bars.
 */
export function WeekChart({ to }: { to: string }) {
  const from = addDays(to, -6);
  const report = useReport(from, to);
  const [picked, setPicked] = useState<string | null>(null);
  if (report.loading || report.error || !report.data) return null;
  const byDay = new Map(report.data.byDay.map((d) => [d.day, d]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(from, i);
    return byDay.get(day) ?? { day, count: 0, sales: 0 };
  });
  const best = Math.max(...days.map((d) => d.sales));
  if (best <= 0) return null;
  const chosen = days.find((d) => d.day === picked) ?? days[6]!;
  const words = (d: (typeof days)[number]) =>
    `${part(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}: ${formatPeso(d.sales)}, ${d.count} ${d.count === 1 ? 'sale' : 'sales'}`;

  return (
    <section aria-label="Sales, 7 days">
      <div className="mb-[10px] flex items-baseline justify-between gap-[10px]">
        <h2 className="font-heading text-[16px] leading-[1.3]">Sales, 7 days</h2>
        <p aria-live="polite" className="text-right text-[13px] text-neutral-700 tabular-nums">
          {picked && (
            <>
              {part(chosen.day, { month: 'short', day: 'numeric' })}{' '}
              <b className="text-text">{formatPeso(chosen.sales)}</b>
            </>
          )}
        </p>
      </div>
      <div className="grid grid-cols-7 gap-[8px]">
        {days.map((d) => {
          const on = d.day === chosen.day;
          return (
            <button
              key={d.day}
              type="button"
              aria-label={words(d)}
              aria-pressed={on}
              onClick={() => setPicked(d.day)}
              className="flex flex-col items-center gap-[6px] rounded-[8px]"
            >
              <span
                aria-hidden
                className="flex w-full flex-col items-center justify-end gap-[4px] border-b border-divider"
                style={{ height: PLOT + 18 }}
              >
                {d.sales > 0 && (
                  <span
                    className={cn(
                      'text-[11.5px] leading-none tabular-nums',
                      on ? 'font-bold' : 'text-neutral-700',
                    )}
                  >
                    {Math.round(d.sales).toLocaleString('en-PH')}
                  </span>
                )}
                <span
                  className={cn('w-full rounded-t-[4px]', on ? 'bg-text' : 'bg-neutral-500')}
                  style={{ height: Math.max(2, (d.sales / best) * (PLOT - 4)) }}
                />
              </span>
              <span
                aria-hidden
                className={cn('text-[12px] leading-[1.25]', on ? 'font-bold' : 'text-neutral-700')}
              >
                {part(d.day, { weekday: 'short' })}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
