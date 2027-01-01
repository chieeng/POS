/** Money that moves, as a sheet's first and biggest thing: what it is at the left, how much right. */
export function MoneyLine({ label, note, value }: { label: string; note: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-[12px] [font-variant-numeric:tabular-nums]">
      <span className="flex min-w-0 flex-col">
        <span className="text-[15px] font-semibold">{label}</span>
        <span className="text-[13px] [overflow-wrap:anywhere] text-neutral-700">{note}</span>
      </span>
      <span className="flex-none font-heading text-[28px] leading-none whitespace-nowrap">
        {value}
      </span>
    </div>
  );
}

/** The white card a sheet puts its money in. */
export const MONEY_CARD = 'flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px]';
