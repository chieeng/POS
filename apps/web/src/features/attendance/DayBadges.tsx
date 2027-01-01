import { ChevronDown } from 'lucide-react';
import { StatusBadge } from '@/components/ui/status-badge';
import { cn, ICON_STROKE } from '@/lib/utils';
import type { DayParts } from './dayRow';

/** A day's tags (see dayRow.ts), and "Details", a small button that opens the rest. */
export function DayTags({
  parts,
  open,
  onToggle,
  label,
  className,
}: {
  parts: DayParts;
  open: boolean;
  onToggle: () => void;
  /** The day or person, for the button's name: "2 more for Sun, Nov 22". */
  label: string;
  className?: string;
}) {
  const count = parts.more.length;
  if (parts.tags.length === 0 && count === 0) return null;
  return (
    <span className={cn('flex min-w-0 flex-wrap items-center gap-[6px]', className)}>
      {parts.tags.map((tag) => (
        <StatusBadge key={tag.text} tone={tag.tone} className="px-[8px]">
          {tag.text}
        </StatusBadge>
      ))}
      {count > 0 && (
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${count} more for ${label}`}
          onClick={onToggle}
          // A 44 px tap target around the small button.
          className='relative inline-flex cursor-pointer items-center gap-[2px] rounded-[6px] border border-neutral-400 bg-neutral-300 py-[2px] pr-[4px] pl-[7px] text-[12px] font-bold before:absolute before:-inset-[11px] before:content-[""] hover:bg-neutral-400'
        >
          Details
          <ChevronDown
            size={13}
            strokeWidth={ICON_STROKE}
            aria-hidden
            className={cn(open && 'rotate-180')}
          />
        </button>
      )}
    </span>
  );
}

/** What "Details" opens, one per line. */
export function DayMore({ parts, className }: { parts: DayParts; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-col rounded-[10px] bg-text/6 px-[12px] py-[8px] text-[13px] leading-[1.5] break-words',
        className,
      )}
    >
      {parts.more.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
