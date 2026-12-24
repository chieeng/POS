import { ChevronRight } from 'lucide-react';
import { cn, ICON_STROKE } from '@/lib/utils';

/**
 * The arrow at the end of a row that opens something. The icon has empty space around its
 * drawing, so it is pulled out by that much: the arrow itself ends on the same right edge as
 * the amounts, buttons and lines above and below it (the owner, Dec 24, 2026: nothing offset).
 */
export function RowArrow({ className }: { className?: string }) {
  return (
    <ChevronRight
      size={18}
      strokeWidth={ICON_STROKE}
      className={cn('-mr-[6px] flex-none', className)}
      aria-hidden
    />
  );
}
