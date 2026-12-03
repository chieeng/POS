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
];

/** The History pop-up's rows (Round 3, pop-up set 3): one grid, the change at the right. */
export const HISTORY_ROW =
  'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-[12px] border-b border-divider py-[10px] text-[14px] last:border-b-0';

const FIELD = 'min-h-[40px] w-full min-w-0 bg-neutral-200 border-transparent px-[10px] text-[14px]';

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
      <div className="flex min-w-0 flex-col gap-[4px]">
        <Label htmlFor={`${idPrefix}-from`} className="text-[12.5px]">
          From
        </Label>
        <Input
          id={`${idPrefix}-from`}
          type="date"
          value={from}
          onChange={(event) => onChange({ from: event.target.value, to })}
          className={FIELD}
        />
      </div>
      <div className="flex min-w-0 flex-col gap-[4px]">
        <Label htmlFor={`${idPrefix}-to`} className="text-[12.5px]">
          To
        </Label>
        <Input
          id={`${idPrefix}-to`}
          type="date"
          value={to}
          onChange={(event) => onChange({ from, to: event.target.value })}
          className={FIELD}
        />
      </div>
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
  const receipt =
    movement.receiptNo &&
    (movement.canOpenSale && movement.refId ? (
      <Link to={`/sales/${movement.refId}`}>{movement.receiptNo}</Link>
    ) : (
      movement.receiptNo
    ));
  return (
    <li className={HISTORY_ROW}>
      <span className="flex min-w-0 flex-col gap-[2px]">
        <span className="[overflow-wrap:anywhere]">
          <b>
            {movement.refType === 'stock_receipt' && movement.refId ? (
              <Link to={`/stock-in/${movement.refId}`}>{MOVEMENT_LABELS[movement.type]}</Link>
            ) : (
              MOVEMENT_LABELS[movement.type]
            )}
            {movement.adjustmentType && ` · ${ADJUSTMENT_LABELS[movement.adjustmentType]}`}
          </b>
          {damaged && (
            <span className="text-neutral-700">
              {' '}
              {formatQty(movement.damagedQty ?? 0)} {unit} written off
            </span>
          )}
          {receipt && (
            <span className="text-neutral-700">
              {' '}
              {damaged ? 'Return on ' : ''}
              {receipt}
            </span>
          )}
        </span>
        <span className="text-[13px] text-neutral-700">
          {formatWhen(movement.createdAt)} · {movement.userName}
          {showCost &&
            movement.unitCost !== null &&
            ` · ${formatPeso(movement.unitCost)} / ${unit}`}
        </span>
        {movement.reason && (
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
            ? `→ ${formatQty(movement.stockAfter)} left`
            : 'stock unchanged'}
        </span>
      </span>
    </li>
  );
}
