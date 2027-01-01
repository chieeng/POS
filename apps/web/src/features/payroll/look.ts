/** One white card per group, 16 px inside; the page puts 16 px between them (SRS 7.2). */
export const card =
  'flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
/** A card that only holds rows: the rows bring their own height. */
export const listCard =
  'flex flex-col divide-y divide-divider rounded-[16px] bg-surface px-[16px] shadow-[var(--shadow-md)]';
export const heading = 'font-heading text-[16px] leading-[1.3]';
export const field =
  'min-h-[48px] w-full min-w-0 rounded-[12px] border border-neutral-600 bg-surface px-[12px] text-[15px]';
/** A picker that stands on the page: 15 px, so its words line up with the words in the cards. */
export const picker = `${field} pl-[15px]`;
/** A row that opens a page or a pop-up: the whole width, with an arrow at its right end. */
export const rowLink =
  'flex min-h-[56px] w-full items-center gap-[10px] py-[8px] text-left text-text no-underline hover:bg-text/5';
export const page = 'flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]';
export const grey = 'text-[13.5px] text-neutral-700';
