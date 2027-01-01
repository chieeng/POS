import type { ReactNode } from 'react';

/** The first thing of a utang pop-up: whose money it is, how much, and one short line. */
export function MoneyCard({
  label,
  amount,
  note,
  children,
}: {
  label: ReactNode;
  amount: string;
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-[6px] rounded-[16px] bg-surface p-[16px]">
      <span className="text-[14px] [overflow-wrap:anywhere] text-neutral-700">{label}</span>
      <span className="font-heading text-[34px] leading-none tabular-nums">{amount}</span>
      {note && (
        <span className="text-[13px] [overflow-wrap:anywhere] text-neutral-700">{note}</span>
      )}
      {children}
    </div>
  );
}
