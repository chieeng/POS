import { Check, Clock } from 'lucide-react';
import { Fragment } from 'react';
import { cn, ICON_STROKE } from '@/lib/utils';
import { paidText, type Payslip } from './data';

/**
 * "✓ Paid Dec 24 · GCash · GC-123", or a clock and "Not paid yet": a small status with its mark.
 * A line breaks only between the parts, never inside one.
 */
export function PaidWords({
  slip,
  today,
  reference = true,
  className,
}: {
  slip: Pick<Payslip, 'paidOn' | 'paidMethod' | 'paidReference'>;
  today?: Date;
  /** Off in a list, where the payslip itself has it. */
  reference?: boolean;
  className?: string;
}) {
  const paid = slip.paidOn !== null;
  const Icon = paid ? Check : Clock;
  return (
    <span
      className={cn(
        'flex items-start gap-[5px] text-[13px] leading-[1.4]',
        paid ? 'text-accent-2-800' : 'text-neutral-700',
        className,
      )}
    >
      <Icon size={14} strokeWidth={ICON_STROKE} className="mt-[2px] flex-none" aria-hidden />
      <span className="min-w-0">
        {paidText(reference ? slip : { ...slip, paidReference: null }, today)
          .split(' · ')
          .map((part, index) => (
            <Fragment key={index}>
              {index > 0 && ' · '}
              <span className="inline-block max-w-full break-words">{part}</span>
            </Fragment>
          ))}
      </span>
    </span>
  );
}
