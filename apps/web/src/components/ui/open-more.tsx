import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn, ICON_STROKE } from '@/lib/utils';

/**
 * Round 3 (SRS 7.2): the rest of a page, one tap away. A flat row with a hairline above and
 * below it and its answer on the right; tapping it shows the details under it. Never for
 * amounts that need an answer or for warnings: those stay on screen.
 */
export function OpenMore({
  title,
  value,
  children,
  className,
}: {
  title: ReactNode;
  /** What the closed row already tells: a total or a count. */
  value?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={cn('group border-b border-divider', className)}>
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center gap-[10px] py-[10px] [&::-webkit-details-marker]:hidden">
        <h2 className="min-w-0 flex-1 font-body text-[15px] leading-[1.3] font-semibold">
          {title}
        </h2>
        {value !== undefined && (
          <span className="flex-none text-[14px] font-semibold tabular-nums">{value}</span>
        )}
        <ChevronDown
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="flex-none text-neutral-700 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-[8px] pb-[16px]">{children}</div>
    </details>
  );
}
