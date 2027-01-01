import type { ReactNode } from 'react';
import { Whole } from '@/components/ui/whole';
import { formatPeso } from '@/lib/money';
import { formatQty, isSoldByMeasure } from '@/lib/quantity';
import type { MoneyMove, ShownSale } from './correction';
import { METHOD_LABELS } from './history';
import { MoneyLine } from './MoneyLine';

type Line = ShownSale['lines'][number];

const count = (line: Line) =>
  `${formatQty(line.qty)}${isSoldByMeasure(line.unit) ? ` ${line.unit}` : ''}`;
const off = (line: Line) =>
  line.discount > 0
    ? `${line.discountName ?? 'Discount'} −${formatPeso(line.discount)}`
    : 'no discount';

interface Change {
  label: string;
  /** Which item a discount line is about. */
  item?: string;
  was?: string;
  now: string;
}

/** A discount that came, went or gives another amount now. */
function discountChange(item: string, was: Line, now: Line): Change[] {
  const [name, next] = [was, now].map((line) => line.discountName ?? 'Discount') as [
    string,
    string,
  ];
  const less = (line: Line) => `−${formatPeso(line.discount)}`;
  if (off(was) === off(now)) return [];
  if (name === next && was.discount > 0 && now.discount > 0) {
    return [{ label: name, item, was: less(was), now: less(now) }];
  }
  return [
    ...(was.discount > 0 ? [{ label: `${name} removed`, item, now: less(was) }] : []),
    ...(now.discount > 0 ? [{ label: `${next} added`, item, now: less(now) }] : []),
  ];
}

/** What is different about one item; nothing when it is the same. */
function itemChanges(name: string, was: Line[], now: Line[]): Change[] {
  const one = (lines: Line[]) =>
    lines.map((line) => `${count(line)} · ${formatPeso(line.lineTotal)}`).join(' + ');
  // "Cola added, ₱75.00"; the count only when it is not one.
  const whole = (lines: Line[], word: string): Change => {
    const [only] = lines;
    return lines.length === 1 && only
      ? {
          label: `${name}${only.qty === 1 ? '' : ` × ${count(only)}`} ${word}`,
          now: formatPeso(only.lineTotal),
        }
      : { label: `${name} ${word}`, now: one(lines) };
  };
  if (was.length === 0) return [whole(now, 'added')];
  if (now.length === 0) return [whole(was, 'removed')];
  const [before, after] = [was[0]!, now[0]!];
  if (was.length > 1 || now.length > 1) {
    const full = (lines: Line[]) => lines.map((line) => `${one([line])}, ${off(line)}`).join(' + ');
    return full(was) === full(now) ? [] : [{ label: name, was: full(was), now: full(now) }];
  }
  return [
    ...(count(before) === count(after)
      ? []
      : [{ label: name, was: count(before), now: count(after) }]),
    ...(before.unitPrice === after.unitPrice
      ? []
      : [
          {
            label: `${name}, price`,
            was: formatPeso(before.unitPrice),
            now: formatPeso(after.unitPrice),
          },
        ]),
    ...discountChange(name, before, after),
  ];
}

/** How it was paid, in as few words as tell the two apart: amounts only for a split payment. */
function paidChange(before: ShownSale, after: ShownSale): Change[] {
  const say = (sale: ShownSale) =>
    sale.payments
      .map((payment) =>
        [
          METHOD_LABELS[payment.method],
          ...(sale.payments.length > 1 ? [formatPeso(payment.amount)] : []),
          ...(payment.reference ? [`ref ${payment.reference}`] : []),
        ].join(' '),
      )
      .join(' + ') || '—';
  return say(before) === say(after)
    ? []
    : [{ label: 'Paid by', was: say(before), now: say(after) }];
}

/** POS-11: only what the correction changes, one line each, then the total. */
export function CorrectionCompare({ before, after }: { before: ShownSale; after: ShownSale }) {
  const names = [...new Set([...before.lines, ...after.lines].map((line) => line.name))];
  const of = (sale: ShownSale, name: string) => sale.lines.filter((line) => line.name === name);
  const changes: Change[] = [
    ...names.flatMap((name) => itemChanges(name, of(before, name), of(after, name))),
    ...paidChange(before, after),
    ...((before.customer ?? null) === (after.customer ?? null)
      ? []
      : [{ label: 'Customer', was: before.customer ?? '—', now: after.customer ?? '—' }]),
    before.total === after.total
      ? { label: 'Total, no change', now: formatPeso(after.total) }
      : { label: 'Total', was: formatPeso(before.total), now: formatPeso(after.total) },
  ];
  return (
    <ul
      aria-label="What changed"
      className="m-0 flex list-none flex-col p-0 text-[14.5px] [font-variant-numeric:tabular-nums]"
    >
      {changes.map((change, index) => (
        <li
          key={index}
          className="flex justify-between gap-[16px] border-b border-divider py-[9px] first:pt-0 last:border-b-0 last:pb-0"
        >
          <span className="min-w-0 break-words">
            <Whole>{change.label}</Whole>
            {change.item && names.length > 1 && (
              <span className="block text-[13px] text-neutral-700">{change.item}</span>
            )}
          </span>
          <Value change={change} />
        </li>
      ))}
    </ul>
  );
}

function Value({ change: { was, now } }: { change: Change }): ReactNode {
  return (
    <span className="max-w-[62%] flex-none text-right [overflow-wrap:anywhere]">
      {was !== undefined && (
        <>
          <span className="sr-only">was </span>
          <span className="text-neutral-700">{was}</span>
          <span aria-hidden className="text-neutral-700">
            {' → '}
          </span>
          <span className="sr-only">, now </span>
        </>
      )}
      <b>{now}</b>
    </span>
  );
}

/** The money to collect or give back, each as the card's big number. */
export function CorrectionMoney({ moves }: { moves: MoneyMove[] }) {
  if (moves.length === 0) {
    return <p className="m-0 text-[15px] font-semibold">No money moves</p>;
  }
  return (
    <ul aria-label="Money" className="m-0 flex list-none flex-col gap-[12px] p-0">
      {moves.map((move, index) => (
        <li key={index}>
          <MoneyLine {...move} />
        </li>
      ))}
    </ul>
  );
}
