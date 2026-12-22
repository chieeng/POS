import { formatPeso } from '@/lib/money';
import { formatQty, isSoldByMeasure } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import type { MoneyMove, ShownSale } from './correction';
import { METHOD_LABELS } from './history';

type Line = ShownSale['lines'][number];

const qty = (line: Line) =>
  `${formatQty(line.qty)}${isSoldByMeasure(line.unit) ? ` ${line.unit}` : ''} × ${formatPeso(line.unitPrice)}`;

/** POS-11: the sale as it was and as it will be, side by side; what differs is bold. */
export function CorrectionCompare({ before, after }: { before: ShownSale; after: ShownSale }) {
  const names = [...new Set([...before.lines, ...after.lines].map((line) => line.name))];
  const cell = (sale: ShownSale, name: string) => {
    const lines = sale.lines.filter((line) => line.name === name);
    return lines.length === 0
      ? '—'
      : lines
          .map((line) =>
            line.discount > 0
              ? `${qty(line)}\n${line.discountName ?? 'Discount'} −${formatPeso(line.discount)}`
              : qty(line),
          )
          .join('\n');
  };
  const paid = (sale: ShownSale) =>
    sale.payments
      .map(
        (payment) =>
          `${METHOD_LABELS[payment.method]} ${formatPeso(payment.amount)}${payment.reference ? `\nref ${payment.reference}` : ''}`,
      )
      .join('\n') || '—';
  const rows = [
    ...names.map((name) => ({ label: name, was: cell(before, name), now: cell(after, name) })),
    { label: 'Total', was: formatPeso(before.total), now: formatPeso(after.total) },
    { label: 'Paid', was: paid(before), now: paid(after) },
    ...(before.customer || after.customer
      ? [{ label: 'Customer', was: before.customer ?? '—', now: after.customer ?? '—' }]
      : []),
  ];
  return (
    <table className="w-full table-fixed border-collapse text-left text-[13.5px] [font-variant-numeric:tabular-nums]">
      <thead>
        <tr className="text-[12px] text-neutral-700">
          <th scope="col" className="w-[30%] py-[4px] pr-[8px] font-semibold">
            <span className="sr-only">What</span>
          </th>
          <th scope="col" className="py-[4px] pr-[8px] font-semibold">
            Original
          </th>
          <th scope="col" className="py-[4px] font-semibold">
            Corrected
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className="border-t border-text/8 align-top">
            <th
              scope="row"
              className="py-[6px] pr-[8px] font-normal text-neutral-700 [overflow-wrap:anywhere]"
            >
              {row.label}
            </th>
            <td className="py-[6px] pr-[8px] [overflow-wrap:anywhere] whitespace-pre-line">
              {row.was}
            </td>
            <td
              className={cn(
                'py-[6px] [overflow-wrap:anywhere] whitespace-pre-line',
                row.was !== row.now && 'font-bold',
              )}
            >
              {row.now}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The money to collect or give back, each as the card's big number. */
export function CorrectionMoney({ moves }: { moves: MoneyMove[] }) {
  if (moves.length === 0) {
    return <p className="m-0 text-[14px] text-neutral-700">No money moves.</p>;
  }
  return (
    <ul aria-label="Money" className="m-0 flex list-none flex-col gap-[8px] p-0">
      {moves.map((move, index) => (
        <li key={index} className="flex items-center justify-between gap-[12px]">
          <span className="flex min-w-0 flex-col">
            <span className="text-[14.5px] font-semibold">{move.label}</span>
            <span className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">
              {move.note}
            </span>
          </span>
          <span className="flex-none font-heading text-[24px] leading-none tabular-nums">
            {move.value}
          </span>
        </li>
      ))}
    </ul>
  );
}
