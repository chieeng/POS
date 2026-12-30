import { cn } from '@/lib/utils';
import type { Customer } from './data';

/** The limit used up, as the board's thin bar. */
export function LimitBar({ customer, className }: { customer: Customer; className?: string }) {
  const used =
    customer.creditLimit > 0
      ? Math.min(100, Math.max(0, (customer.balance / customer.creditLimit) * 100))
      : customer.balance > 0
        ? 100
        : 0;
  return (
    <span
      aria-hidden
      className={cn('block h-[6px] overflow-hidden rounded-full bg-neutral-200', className)}
    >
      <span className="block h-full rounded-full bg-text" style={{ width: `${used}%` }} />
    </span>
  );
}
