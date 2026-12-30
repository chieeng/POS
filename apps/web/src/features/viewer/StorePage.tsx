import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge, type StatusTone } from '@/components/ui/status-badge';
import { DayBars } from '@/features/reports/DayBars';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { compareText, datesText, pesoText, useStoreView, type StoreView } from './data';
import { Amount, BigAmount, CARD, CardTitle, LINE, RangePicker, ViewerPage } from './parts';
import { useRange } from './range';

const SALES_LABEL = {
  today: 'Sales today',
  week: 'Sales this week',
  month: 'Sales this month',
} as const;
const ROW = cn(CARD, 'min-h-[60px] flex-row items-center gap-[12px] py-[8px] text-[16px]');

function drawerWords({ state, amount }: StoreView['drawer']): [StatusTone, string] {
  switch (state) {
    case 'matched':
      return ['ok', 'Matched'];
    case 'short':
      return ['warn', `Short ${formatPeso(amount ?? 0)}`];
    case 'over':
      return ['warn', `Over ${formatPeso(amount ?? 0)}`];
    case 'open':
      return ['warn', 'Still open'];
    case 'not_counted':
      return ['warn', 'Not counted'];
    case 'none':
      return ['pending', 'No drawer'];
  }
}

/** The view-only Owner's first page (AUTH-06): sales, profit, the last 7 days, drawer, stock. */
export function StorePage() {
  const [range, setRange] = useRange();
  const view = useStoreView(range);
  return (
    <ViewerPage
      title="Store"
      detail={datesText}
      view={view}
      above={<RangePicker range={range} onChange={setRange} />}
    >
      {(store) => {
        const compared = compareText(store, range);
        const [tone, words] = drawerWords(store.drawer);
        return (
          <>
            <BigAmount label={SALES_LABEL[range]} amount={store.sales}>
              {compared && (
                <span
                  className={cn('text-[15px] font-semibold', compared.more && 'text-accent-2-800')}
                >
                  {compared.text}
                </span>
              )}
              <div className="mt-[10px] flex items-baseline justify-between gap-[12px] border-t border-divider pt-[12px]">
                <span className="text-[16px] text-neutral-700">Profit</span>
                <span className="font-heading text-[24px] leading-[1.2] tabular-nums">
                  {pesoText(store.profit)}
                </span>
              </div>
              {store.noCost && (
                <span className="text-[15px] text-neutral-700">Some items have no cost</span>
              )}
            </BigAmount>

            <div className={cn(CARD, 'pt-[14px] pb-[14px]')}>
              <DayBars title="Last 7 days" days={store.days} card />
            </div>

            <section className={cn(ROW, 'justify-between')}>
              <span>Cash drawer, yesterday</span>
              <StatusBadge tone={tone} className="text-[14px]">
                {words}
              </StatusBadge>
            </section>

            <Link to="/store/stock" className={cn(ROW, 'text-text no-underline')}>
              <span className="flex-1">Stock</span>
              <StatusBadge tone={store.lowOrOut > 0 ? 'warn' : 'ok'} className="text-[14px]">
                {store.lowOrOut > 0
                  ? `${store.lowOrOut.toLocaleString('en-PH')} low or out`
                  : 'All enough'}
              </StatusBadge>
              <RowArrow className="text-neutral-700" />
            </Link>

            <section className={cn(CARD, 'pb-[4px]')}>
              <CardTitle>Best sellers</CardTitle>
              {store.best.length === 0 && <p className={cn(LINE, 'm-0')}>No sales yet</p>}
              {store.best.map((item) => (
                <div key={item.name} className={LINE}>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
                  <Amount amount={item.amount} />
                </div>
              ))}
            </section>
          </>
        );
      }}
    </ViewerPage>
  );
}
