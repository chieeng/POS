import { Fragment } from 'react';
import { paidText, type Payslip } from './data';

/** "Paid Dec 24 · GCash · GC-123": a line breaks only between the parts, never inside one. */
export function PaidWords({
  slip,
  today,
}: {
  slip: Pick<Payslip, 'paidOn' | 'paidMethod' | 'paidReference'>;
  today?: Date;
}) {
  return (
    <>
      {paidText(slip, today)
        .split(' · ')
        .map((part, index) => (
          <Fragment key={index}>
            {index > 0 && ' · '}
            <span className="inline-block max-w-full break-words">{part}</span>
          </Fragment>
        ))}
    </>
  );
}
