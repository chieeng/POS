/**
 * One row of the Owner home's "Needs you" card (the owner, Dec 6, 2026): a short line, the
 * whole row is the tap area, and a › at the end says it opens something.
 */
export const NEEDS_ROW =
  'flex min-h-[52px] w-full cursor-pointer items-center gap-[10px] border-b border-divider bg-transparent px-0 text-left text-[15px] font-bold text-text no-underline last:border-b-0 [&:has(+p)]:border-b-0';

/** How many are waiting, before the ›: the same ink mark as on the menu's Approvals. */
export const NEEDS_COUNT =
  'grid h-[24px] min-w-[24px] flex-none place-items-center rounded-full bg-text px-[7px] text-[13px] leading-none font-bold text-bg tabular-nums';
