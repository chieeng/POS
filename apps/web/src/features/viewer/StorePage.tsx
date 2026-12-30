import { Link } from 'react-router-dom';
import { PageNotice } from '@/components/page-chrome';
import { AlertAction } from '@/components/ui/alert';
import { RowArrow } from '@/components/ui/row-arrow';
import { DayBars } from '@/features/reports/DayBars';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { compareText, countText, datesText, pesoText, useStoreView, type StoreView } from './data';
import { Amount, BigAmount, CARD, CardTitle, LINE, RangePicker, ViewerPage } from './parts';
import { useRange } from './range';

const SALES_LABEL = {
  today: 'Sales today',
  week: 'Sales this week',
  month: 'Sales this month',
} as const;
const ROW = cn(CARD, 'min-h-[60px] flex-row items-center gap-[12px] py-[8px] text-[16px]');

/** What was wrong with yesterday's drawer, for the top of the page; null when nothing was. */
function drawerWarning({ state, amount }: StoreView['drawer']): string | null {
  switch (state) {
    case 'short':
      return `Drawer short ${formatPeso(amount ?? 0)} yesterday`;
    case 'over':
      return `Drawer over ${formatPeso(amount ?? 0)} yesterday`;
    case 'open':
      return "Yesterday's drawer is still open";
    case 'not_counted':
      return "Yesterday's drawer not counted";
    default:
      return null;
  }
}

/** Every warning is one line at the top, never inside a card (the owner, Dec 30, 2026). */
function StoreWarnings({ store, noCost }: { store: StoreView; noCost: boolean }) {
  const drawer = drawerWarning(store.drawer);
  return (
    <>
      {drawer && <PageNotice variant="warn">{drawer}</PageNotice>}
      {store.lowOrOut > 0 && (
        <PageNotice
          variant="warn"
          action={
            <AlertAction asChild>
              <Link to="/store/stock" aria-label="See the stock">
                See
              </Link>
            </AlertAction>
          }
        >
          {countText(store.lowOrOut, 'product')} low or out
        </PageNotice>
      )}
      {noCost && <PageNotice variant="warn">Some items have no cost</PageNotice>}
    </>
  );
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
      above={
        <>
          {/* The drawer and the stock are the same for every choice of dates, so their lines stay
              while other dates load and the page doesn't jump. */}
          {view.last && <StoreWarnings store={view.last} noCost={view.data?.noCost ?? false} />}
          <RangePicker range={range} onChange={setRange} />
        </>
      }
    >
      {(store) => {
        const compared = compareText(store, range);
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
            </BigAmount>

            <div className={cn(CARD, 'pt-[14px] pb-[14px]')}>
              <DayBars title="Last 7 days" days={store.days} card />
            </div>

            {!drawerWarning(store.drawer) && (
              <section className={cn(ROW, 'justify-between')}>
                <span>Cash drawer, yesterday</span>
                <b>{store.drawer.state === 'none' ? 'No drawer' : 'Matched'}</b>
              </section>
            )}

            <Link to="/store/stock" className={cn(ROW, 'text-text no-underline')}>
              <span className="flex-1">Stock</span>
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
