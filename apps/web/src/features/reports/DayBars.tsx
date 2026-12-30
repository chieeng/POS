import { useState } from 'react';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';

const part = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00+08:00`).toLocaleDateString('en-PH', {
    ...options,
    timeZone: 'Asia/Manila',
  });
const peso = (amount: number) => `${amount < 0 ? '−' : ''}${formatPeso(Math.abs(amount))}`;

/**
 * Seven days as bars, drawn from days the page already has: the first and the last on the edges,
 * the chosen day (the last one at first) dark. Bars are as tall as their share of the best day; a
 * day with no sales keeps a thin foot. Reports writes each amount above its bar and a tapped day's
 * exact amount beside the title. `card` is the view-only Owner's: no numbers above the bars, and
 * the chosen day's amount always beside the title.
 */
export function DayBars({
  title,
  days,
  card = false,
}: {
  title: string;
  days: readonly { day: string; sales: number; count?: number }[];
  card?: boolean;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const best = Math.max(1, ...days.map((d) => d.sales));
  const chosen = days.find((d) => d.day === picked) ?? days[days.length - 1];
  if (!chosen) return null;
  const plot = card ? 80 : 96;
  const words = (d: (typeof days)[number]) =>
    `${part(d.day, { weekday: 'short', month: 'short', day: 'numeric' })}: ${peso(d.sales)}${d.count === undefined ? '' : `, ${d.count} ${d.count === 1 ? 'sale' : 'sales'}`}`;

  return (
    <section aria-label={title}>
      <div className={cn('flex items-baseline justify-between gap-[10px]', !card && 'mb-[10px]')}>
        <h2
          className={
            card ? 'font-body text-[17px] font-bold' : 'font-heading text-[16px] leading-[1.3]'
          }
        >
          {title}
        </h2>
        <p
          aria-live="polite"
          className={cn(
            'm-0 text-right text-neutral-700 tabular-nums',
            card ? 'text-[15px]' : 'text-[13px]',
          )}
        >
          {(card || picked) && (
            <>
              {part(chosen.day, card ? { weekday: 'short' } : { month: 'short', day: 'numeric' })}{' '}
              <b className="text-text">{peso(chosen.sales)}</b>
            </>
          )}
        </p>
      </div>
      <div className={cn('grid grid-cols-7 gap-[8px]', card && 'mt-[8px]')}>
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
                style={{ height: card ? plot : plot + 18 }}
              >
                {!card && d.sales > 0 && (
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
                  style={{ height: Math.max(2, (d.sales / best) * (plot - (card ? 2 : 4))) }}
                />
              </span>
              <span
                aria-hidden
                className={cn(
                  'leading-[1.25]',
                  card ? 'text-[13px]' : 'text-[12px]',
                  on ? 'font-bold' : 'text-neutral-700',
                )}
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
