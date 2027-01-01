import { cn } from '@/lib/utils';

/** Options side by side, two to a row and all the same width. */
export const choiceGrid = 'grid grid-cols-2 gap-[8px]';

export const choiceClass = (on: boolean) =>
  cn(
    'flex min-h-[44px] w-full cursor-pointer items-center gap-[8px] rounded-[10px] border px-[12px] py-[6px] text-left text-[14px] leading-[1.25]',
    on
      ? 'border-text bg-text font-semibold text-bg'
      : 'border-neutral-400 bg-surface hover:bg-neutral-100',
  );
