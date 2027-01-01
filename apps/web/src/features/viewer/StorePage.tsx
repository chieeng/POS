import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageNotice } from '@/components/page-chrome';
import { AlertAction } from '@/components/ui/alert';
import { RowArrow } from '@/components/ui/row-arrow';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { DayBars } from '@/features/reports/DayBars';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { compareText, countText, datesText, pesoText, useStoreView, type StoreView } from './data';
import {
  Amount,
  BigAmount,
  CARD,
  CardTitle,
  LINE,
  RangePicker,
  TALL,
  ViewerPage,
  Warn,
} from './parts';
import { useRange } from './range';

const SALES_LABEL = {
  today: 'Sales today',
  week: 'Sales this week',
  month: 'Sales this month',
} as const;
const ROW = cn(CARD, 'min-h-[60px] flex-row items-center gap-[12px] py-[8px] text-[16px]');

/** What was wrong with yesterday's drawer; null when nothing was. */
function drawerWarning({ state, amount }: StoreView['drawer']) {
  const peso = formatPeso(amount ?? 0);
  switch (state) {
    case 'short':
      return {
        line: `Drawer short ${peso} yesterday`,
        few: `Drawer short ${peso}`,
        value: `Short ${peso}`,
      };
    case 'over':
      return {
        line: `Drawer over ${peso} yesterday`,
        few: `Drawer over ${peso}`,
        value: `Over ${peso}`,
      };
    case 'open':
      return {
        line: "Yesterday's drawer is still open",
        few: 'Drawer still open',
        value: 'Still open',
      };
    case 'not_counted':
      return {
        line: "Yesterday's drawer not counted",
        few: 'Drawer not counted',
        value: 'Not counted',
      };
    default:
      return null;
  }
}

/** What needs a look: alone it is said whole; with others, `few` and the rest behind See. */
interface Warning {
  line: string;
  few: string;
  /** In the pop-up: what it is about, and what is wrong. */
  title: string;
  value: string;
  to?: string;
}

function warningsOf(store: StoreView, noCost: boolean): Warning[] {
  const drawer = drawerWarning(store.drawer);
  const stock = `${countText(store.lowOrOut, 'product')} low or out`;
  return [
    ...(drawer ? [{ ...drawer, title: 'Cash drawer, yesterday' }] : []),
    ...(store.lowOrOut > 0
      ? [{ line: stock, few: stock, title: 'Stock', value: stock, to: '/store/stock' }]
      : []),
    ...(noCost
      ? [
          {
            line: 'Some items have no cost',
            few: 'Some items have no cost',
            title: 'Profit',
            value: 'Some items have no cost',
          },
        ]
      : []),
  ];
}

/**
 * Warnings are at the top, never inside a card, and take one line together, so the sales stay
 * the first thing on the page (the owner, Dec 30, 2026).
 */
function StoreWarnings({ warnings }: { warnings: Warning[] }) {
  const [open, setOpen] = useState(false);
  const [first] = warnings;
  if (!first) return null;
  const more = warnings.length - 1;
  return (
    <>
      <PageNotice
        variant="warn"
        className="text-[15px]"
        action={
          more > 0 ? (
            <AlertAction className="text-[15px]" onClick={() => setOpen(true)}>
              See
            </AlertAction>
          ) : (
            first.to && (
              <AlertAction asChild className="text-[15px]">
                <Link to={first.to} aria-label="See the stock">
                  See
                </Link>
              </AlertAction>
            )
          )
        }
      >
        {more > 0 ? `${first.few} · ${more} more` : first.line}
      </PageNotice>
      <Sheet open={open && more > 0} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle>To check</SheetTitle>
          <ul className="m-0 flex list-none flex-col rounded-[16px] bg-surface px-[16px] py-0">
            {warnings.map(({ title, value, to }) => {
              const words = (
                <span className="min-w-0 flex-1">
                  <b className="block">{title}</b>
                  <Warn>{value}</Warn>
                </span>
              );
              return (
                <li key={title} className="border-b border-divider last:border-b-0">
                  {to ? (
                    <Link to={to} className={cn(LINE, TALL, 'text-text no-underline')}>
                      {words}
                      <RowArrow className="text-neutral-700" />
                    </Link>
                  ) : (
                    <div className={cn(LINE, TALL)}>{words}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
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
          {/* The drawer and the stock are the same for every choice of dates, so their line stays
              while other dates load and the page doesn't jump. */}
          {view.last && (
            <StoreWarnings warnings={warningsOf(view.last, view.data?.noCost ?? false)} />
          )}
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
