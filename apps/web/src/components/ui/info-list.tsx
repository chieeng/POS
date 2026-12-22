import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * The aligned two-column look for pages that show information (the owner, Dec 6, 2026): grey
 * labels on the left, values on the right, every label starting at one x and every value at
 * one x, equal row spacing. `compact` is the smaller version for answered or past items.
 */
export function InfoList({
  compact = false,
  className,
  ...props
}: HTMLAttributes<HTMLDListElement> & { compact?: boolean }) {
  return (
    <dl
      className={cn(
        'm-0 grid grid-cols-[92px_minmax(0,1fr)] items-baseline gap-x-[12px] leading-[1.4] [font-variant-numeric:tabular-nums]',
        compact ? 'gap-y-[4px] text-[13.5px]' : 'gap-y-[8px] text-[14.5px]',
        className,
      )}
      {...props}
    />
  );
}

interface InfoRowProps {
  label: ReactNode;
  children: ReactNode;
  /** A small grey line under the value, such as "from today's drawer". */
  note?: ReactNode;
  /** The one big number of the card: the money or count that matters most. */
  big?: boolean;
  className?: string;
}

export function InfoRow({ label, children, note, big = false, className }: InfoRowProps) {
  return (
    <>
      <dt className="text-neutral-700">{label}</dt>
      <dd className={cn('m-0 min-w-0 [overflow-wrap:anywhere]', className)}>
        <span className={cn('block', big && 'font-heading text-[26px] leading-[1.15]')}>
          {children}
        </span>
        {note && <span className="block text-[12.5px] text-neutral-700">{note}</span>}
      </dd>
    </>
  );
}
