import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { timeText } from '@/features/attendance/clock';
import { cn } from '@/lib/utils';
import { countText, dayText, SALES_MAX, SALES_PAGE, useSalesView } from './data';
import { Amount, CARD, CardTitle, LINE, SUB, TALL, ViewerPage } from './parts';

/** Today's sales and returns as they happen: asked again every 10 seconds while open. */
export function LiveSalesPage() {
  const [limit, setLimit] = useState(SALES_PAGE);
  const view = useSalesView(limit);
  return (
    <ViewerPage title="Sales" detail={(sales) => dayText(sales.today)} view={view}>
      {(sales) => (
        <section className={cn(CARD, sales.lines.length === 0 ? 'py-[4px]' : 'pb-[4px]')}>
          {sales.lines.length === 0 ? (
            <p className={cn(LINE, 'm-0')}>No sales yet</p>
          ) : (
            <CardTitle>{countText(sales.count, 'sale')} today</CardTitle>
          )}
          {sales.lines.map((line, index) => (
            <div key={index} className={cn(LINE, TALL)}>
              <span className="min-w-0">
                <b className="block [overflow-wrap:anywhere]">{line.name}</b>
                <span className={SUB}>{timeText(new Date(line.at))}</span>
              </span>
              <span className="text-right">
                <Amount amount={line.amount} className="block" />
                {line.amount < 0 && (
                  <span className="text-[15px] font-semibold text-danger-fg">Returned</span>
                )}
              </span>
            </div>
          ))}
          {sales.more && limit < SALES_MAX && (
            <Button
              variant="secondary"
              size="md"
              className="my-[12px] w-full"
              onClick={() => setLimit((now) => Math.min(now + SALES_PAGE, SALES_MAX))}
            >
              Show more
            </Button>
          )}
        </section>
      )}
    </ViewerPage>
  );
}
