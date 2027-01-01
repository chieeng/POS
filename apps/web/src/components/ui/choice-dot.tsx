import { cn } from '@/lib/utils';

/** The round mark that says "pick one": empty until its option is chosen. */
export function ChoiceDot({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-[18px] flex-none items-center justify-center rounded-full border-[1.5px]',
        on ? 'border-bg' : 'border-neutral-600',
      )}
    >
      {on && <span className="size-[8px] rounded-full bg-bg" />}
    </span>
  );
}
