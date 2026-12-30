import { ChevronDown, CircleAlert, TriangleAlert } from 'lucide-react';
import { qtyWithUnit } from '@/lib/quantity';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useStockView, type StockLine } from './data';
import { CARD, CardTitle, Counts, LINE, TALL, ViewerPage } from './parts';

const Quantity = ({ line }: { line: StockLine }) => (
  <b className="whitespace-nowrap tabular-nums">{qtyWithUnit(line.qty, line.unit)}</b>
);

/** Every active product as out, low or enough (INV-05), opened from Store. */
export function StockPage() {
  const view = useStockView();
  return (
    <ViewerPage title="Stock" backTo="/store" view={view}>
      {(stock) => (
        <>
          <Counts
            items={[
              { count: stock.enough, label: 'Enough' },
              {
                count: stock.low,
                label: 'Low',
                ...(stock.low ? { className: 'text-warn-fg' } : {}),
              },
              {
                count: stock.out,
                label: 'Out',
                ...(stock.out ? { className: 'text-danger-fg' } : {}),
              },
            ]}
          />
          {stock.lowOrOut.length > 0 && (
            <section className={cn(CARD, 'pb-[4px]')}>
              <CardTitle>Low or out</CardTitle>
              {stock.lowOrOut.map((line, index) => {
                const out = line.state === 'out';
                const Icon = out ? CircleAlert : TriangleAlert;
                return (
                  <div key={index} className={cn(LINE, TALL)}>
                    <span className="min-w-0 flex-1">
                      <span className="block [overflow-wrap:anywhere]">{line.name}</span>
                      <span
                        className={cn(
                          'flex items-center gap-[5px] text-[15px] font-bold',
                          out ? 'text-danger-fg' : 'text-warn-fg',
                        )}
                      >
                        <Icon size={14} strokeWidth={ICON_STROKE} aria-hidden />
                        {out ? 'Out' : 'Low'}
                      </span>
                    </span>
                    <Quantity line={line} />
                  </div>
                );
              })}
            </section>
          )}
          {stock.rest.length > 0 && (
            <details className={cn(CARD, 'group block')}>
              <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-[12px] [&::-webkit-details-marker]:hidden">
                <h2 className="font-body text-[17px] font-bold">Enough</h2>
                <ChevronDown
                  size={18}
                  strokeWidth={ICON_STROKE}
                  aria-hidden
                  className="-mr-[3.5px] flex-none text-neutral-700 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                />
              </summary>
              <div className="pb-[4px]">
                {stock.rest.map((line, index) => (
                  <div key={index} className={LINE}>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{line.name}</span>
                    <Quantity line={line} />
                  </div>
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </ViewerPage>
  );
}
