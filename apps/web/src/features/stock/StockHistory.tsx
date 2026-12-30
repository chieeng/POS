import { OpenMore } from '@/components/ui/open-more';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/features/catalog/helpers';
import { formatPeso } from '@/lib/money';
import { formatQty, signedQty } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import {
  ADJUSTMENT_LABELS,
  MOVEMENT_LABELS,
  useStockHistory,
  type HistoryFilter,
  type Movement,
  type MovementType,
} from './data';
import { formatWhen } from './format';

const TYPES: MovementType[] = [
  'stock_in',
  'stock_in_reversal',
  'adjustment',
  'sale',
  'void',
  'return',
  'damaged',
  'count',
  'correction',
];

/** The History pop-up's rows (Round 3, pop-up set 3): one grid, the change at the right. */
export const HISTORY_ROW =
  'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-[12px] py-[10px] text-[14px]';

const FIELD = 'min-h-[40px] w-full min-w-0 bg-neutral-200 border-transparent px-[10px] text-[14px]';

/**
 * One day box with its label. Empty, it says "Any date" (a date field can't show a hint of its
 * own), so staff know they can pick one (the owner's look of Dec 3, 2026).
 */
function DateBox({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-[4px]">
      <Label htmlFor={id} className="text-[12.5px]">
        {label}
      </Label>
      <span className="relative block">
        <Input
          id={id}
          type="date"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={cn(FIELD, !value && 'text-transparent focus:text-text')}
        />
        {!value && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-[10px] flex items-center text-[14px] text-neutral-700 [input:focus+&]:hidden"
          >
            Any date
          </span>
        )}
      </span>
    </div>
  );
}

/** From and To, side by side: the History pop-up's date filter. */
export function DateRange({
  idPrefix,
  from,
  to,
  onChange,
}: {
  idPrefix: string;
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-[8px]">
      <DateBox
        id={`${idPrefix}-from`}
        label="From"
        value={from}
        onChange={(value) => onChange({ from: value, to })}
      />
      <DateBox
        id={`${idPrefix}-to`}
        label="To"
        value={to}
        onChange={(value) => onChange({ from, to: value })}
      />
    </div>
  );
}

/**
 * A product's stock history (INV-06) for the Owner and Special Sales, in the History pop-up,
 * newest first and filterable by date and type. The cost per unit shows for the Owner only; the
 * server sends it to no one else.
 */
export function StockHistory({
  productId,
  unit,
  showCost,
}: {
  productId: string;
  unit: string;
  showCost: boolean;
}) {
  const [filter, setFilter] = useState<HistoryFilter>({ from: '', to: '', type: '' });
  const history = useStockHistory(productId, filter);

  return (
    <section className="flex flex-col gap-[10px]" aria-labelledby="stock-history">
      <h2 id="stock-history" className="sr-only">
        Stock history
      </h2>
      <OpenMore title="Filter" className="-mt-[8px]">
        <DateRange
          idPrefix="history"
          from={filter.from ?? ''}
          to={filter.to ?? ''}
          onChange={(range) => setFilter((current) => ({ ...current, ...range }))}
        />
        <div className="flex flex-col gap-[4px]">
          <Label htmlFor="history-type" className="text-[12.5px]">
            Type
          </Label>
          <select
            id="history-type"
            className={cn(selectClass, FIELD)}
            value={filter.type}
            onChange={(event) =>
              setFilter((current) => ({
                ...current,
                type: event.target.value as MovementType | '',
              }))
            }
          >
            <option value="">All types</option>
            {TYPES.map((type) => (
              <option key={type} value={type}>
                {MOVEMENT_LABELS[type]}
              </option>
            ))}
          </select>
        </div>
      </OpenMore>

      {history.error ? (
        <Alert variant="danger">Couldn&apos;t load the stock history.</Alert>
      ) : history.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : history.data.length === 0 ? (
        <p className="text-[14px] text-neutral-700">No stock movements yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {history.data.map((movement) => (
            <MovementRow key={movement.id} movement={movement} unit={unit} showCost={showCost} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Where a line leads: its sale (when this user may open it) or its stock-in. */
function linkOf(movement: Movement): string | null {
  if (movement.refType === 'stock_receipt' && movement.refId) return `/stock-in/${movement.refId}`;
  if (movement.receiptNo && movement.canOpenSale && movement.refId)
    return `/sales/${movement.refId}`;
  return null;
}

function MovementRow({
  movement,
  unit,
  showCost,
}: {
  movement: Movement;
  unit: string;
  showCost: boolean;
}) {
  const damaged = movement.type === 'damaged';
  const to = linkOf(movement);
  const opensSale = to?.startsWith('/sales/') ?? false;
  const body = (
    <>
      <span className="flex min-w-0 flex-col gap-[2px]">
        <span className="[overflow-wrap:anywhere]">
          <b className={cn(to && !opensSale && 'underline underline-offset-[3px]')}>
            {MOVEMENT_LABELS[movement.type]}
            {movement.adjustmentType && ` · ${ADJUSTMENT_LABELS[movement.adjustmentType]}`}
          </b>
          {damaged && (
            <span className="text-neutral-700">
              {' '}
              {formatQty(movement.damagedQty ?? 0)} {unit} written off
            </span>
          )}
          {movement.receiptNo && (
            <span className="text-neutral-700">
              {' '}
              {damaged ? 'Return on ' : ''}
              {/* A receipt that opens its sale looks tappable; one this user can't open stays plain. */}
              <span className={cn(opensSale && 'text-text underline underline-offset-[3px]')}>
                {opensSale
                  ? `No. ${movement.receiptNo.split('-').slice(-2).join('-')}`
                  : movement.receiptNo}
              </span>
            </span>
          )}
        </span>
        <span className="text-[13px] text-neutral-700">
          {formatWhen(movement.createdAt)} · {movement.userName}
          {showCost && movement.unitCost !== null && (
            <span className="whitespace-nowrap"> · cost {formatPeso(movement.unitCost)}</span>
          )}
        </span>
        {/* A plain "Damage" is already said above. */}
        {movement.reason &&
          !(
            movement.adjustmentType &&
            movement.reason === ADJUSTMENT_LABELS[movement.adjustmentType]
          ) && (
            <span className="text-[13px] text-neutral-700 [overflow-wrap:anywhere]">
              {movement.reason}
            </span>
          )}
      </span>
      <span className="flex flex-col items-end gap-[2px] text-right">
        {damaged ? (
          <span className="font-heading text-[15px] text-neutral-700">±0</span>
        ) : (
          <span
            className={cn(
              'font-heading text-[15px] whitespace-nowrap',
              movement.qtyChange > 0 ? 'text-accent-2-800' : 'text-danger-fg',
            )}
          >
            {signedQty(movement.qtyChange)} {unit}
          </span>
        )}
        <span className="text-[12.5px] whitespace-nowrap text-neutral-700">
          {movement.stockAfter !== null
            ? `${formatQty(movement.stockAfter)} left`
            : 'stock unchanged'}
        </span>
      </span>
    </>
  );
  return (
    <li className="border-b border-divider last:border-b-0">
      {to ? (
        // The whole line is the tap area (at least 44 px high), not just the receipt number.
        <Link
          to={to}
          aria-label={
            opensSale
              ? `Open sale ${movement.receiptNo}`
              : `Open the ${MOVEMENT_LABELS[movement.type].toLowerCase()}`
          }
          className={cn(HISTORY_ROW, 'min-h-[56px] text-text no-underline hover:bg-text/4')}
        >
          {body}
        </Link>
      ) : (
        <div className={HISTORY_ROW}>{body}</div>
      )}
    </li>
  );
}
