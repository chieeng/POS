import { OpenMore } from '@/components/ui/open-more';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { DateRange, HISTORY_ROW, StockHistory } from '@/features/stock/StockHistory';
import { formatWhen } from '@/features/stock/format';
import { formatPeso } from '@/lib/money';
import { qtyWithUnit } from '@/lib/quantity';
import { usePriceChanges, type PriceFilter, type Product } from './data';

const SOURCE_LABELS: Record<string, string> = {
  created: 'first price',
  owner_edit: '',
  approval: 'approved request',
  import: 'CSV import',
};

const TABS = [
  { value: 'price', label: 'Price' },
  { value: 'stock', label: 'Stock' },
] as const;

/**
 * One product's History (PROD-05, INV-06; Round 3, pop-up set 3, approved Nov 27, 2026): a
 * bottom sheet with Price and Stock, newest first, a date filter (and the type on Stock). For
 * the Owner and Special Sales; the cost per unit for the Owner only.
 */
export function HistorySheet({
  product,
  open,
  onOpenChange,
  showCost,
}: {
  product: Product;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  showCost: boolean;
}) {
  const [tab, setTab] = useState<'price' | 'stock'>('price');
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined} className="max-h-[calc(100dvh-40px)]">
        <div className="flex flex-col gap-[2px]">
          <SheetTitle>History</SheetTitle>
          <span className="text-[14px] text-neutral-700 [overflow-wrap:anywhere]">
            {product.name} · {formatPeso(product.sellPrice)} ·{' '}
            {qtyWithUnit(product.stockQty, product.unit)} left
          </span>
        </div>
        <Segmented label="History" options={TABS} value={tab} onChange={setTab} />
        {tab === 'price' ? (
          <PriceHistory productId={product.id} />
        ) : (
          <StockHistory productId={product.id} unit={product.unit} showCost={showCost} />
        )}
      </SheetContent>
    </Sheet>
  );
}

function PriceHistory({ productId }: { productId: string }) {
  const [filter, setFilter] = useState<PriceFilter>({ from: '', to: '' });
  const history = usePriceChanges(productId, filter);
  return (
    <section className="flex flex-col gap-[10px]" aria-labelledby="price-history">
      <h2 id="price-history" className="sr-only">
        Price history
      </h2>
      <OpenMore title="Filter" className="-mt-[8px]">
        <DateRange
          idPrefix="price"
          from={filter.from ?? ''}
          to={filter.to ?? ''}
          onChange={setFilter}
        />
      </OpenMore>
      {history.error ? (
        <Alert variant="danger">Couldn&apos;t load the price history.</Alert>
      ) : history.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : history.data.length === 0 ? (
        <p className="text-[14px] text-neutral-700">
          {filter.from || filter.to ? 'No price changes in these days.' : 'No price changes yet.'}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {history.data.map((change) => {
            const note = SOURCE_LABELS[change.source];
            return (
              <li
                key={change.id}
                className={`${HISTORY_ROW} border-b border-divider last:border-b-0`}
              >
                <span className="flex min-w-0 flex-col gap-[2px]">
                  <span className="font-heading text-[17px]">
                    {change.oldPrice === null
                      ? formatPeso(change.newPrice)
                      : `${formatPeso(change.oldPrice)} → ${formatPeso(change.newPrice)}`}
                  </span>
                  <span className="text-[13px] text-neutral-700">
                    {formatWhen(change.createdAt)} · {change.changedByName}
                    {note ? ` · ${note}` : ''}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
