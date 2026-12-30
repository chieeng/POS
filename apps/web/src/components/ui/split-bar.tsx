import type { ReactNode } from 'react';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';

export interface SplitPart {
  key: string;
  label: string;
  amount: number;
  /** A small grey line under the label. */
  note?: ReactNode;
}

/**
 * Ink, two greys, then hollow for a fourth part, always in this order: no new colours, and never
 * lime (SRS 7.2).
 */
const FILLS = [
  'bg-text',
  'bg-neutral-600',
  'bg-neutral-400',
  'bg-transparent ring-1 ring-inset ring-text',
] as const;

/**
 * How one amount splits, such as cash, GCash and Maya: one thin bar with a row per part under
 * it. The rows carry the names and exact amounts, so the bar is only the picture.
 */
export function SplitBar({ parts }: { parts: SplitPart[] }) {
  const drawn = parts.filter((part) => part.amount > 0);
  // One part is the whole amount: no picture needed.
  const bar = drawn.length > 1;
  return (
    <div className="flex flex-col gap-[4px]">
      {bar && (
        <div aria-hidden className="flex h-[12px] gap-[2px] overflow-hidden rounded-[4px]">
          {drawn.map((part) => (
            <span
              key={part.key}
              className={cn('min-w-[4px]', FILLS[parts.indexOf(part) % FILLS.length])}
              style={{ flexGrow: part.amount, flexBasis: 0 }}
            />
          ))}
        </div>
      )}
      <ul className="flex flex-col divide-y divide-divider">
        {parts.map((part, index) => (
          <li key={part.key} className="flex items-baseline gap-[10px] py-[10px] text-[14.5px]">
            {bar && (
              <span
                aria-hidden
                className={cn('size-[10px] flex-none rounded-[3px]', FILLS[index % FILLS.length])}
              />
            )}
            <span className="min-w-0 flex-1">
              <span className="block">{part.label}</span>
              {part.note && (
                <span className="block text-[12.5px] text-neutral-700">{part.note}</span>
              )}
            </span>
            <span className="flex-none font-semibold tabular-nums">{formatPeso(part.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
