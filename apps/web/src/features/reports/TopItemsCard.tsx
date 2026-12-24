import { Link } from 'react-router-dom';
import { manilaDay } from '@/features/attendance/clock';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { useReport } from './data';

const SHOWN = 5;

/**
 * REP-01 on the Owner home: today's sales and how many, then the top items by amount, behind the "Reports" switch (the
 * owner's decision of Dec 3, 2026). Nothing at all while the switch is off.
 */
export function TopItemsCard() {
  const on = useFeature('reports');
  return on ? <TopItemsToday /> : null;
}

function TopItemsToday() {
  const today = manilaDay(new Date());
  const report = useReport(today, today);
  if (report.loading || report.error || !report.data) return null;
  const { totals } = report.data;
  const items = report.data.items.slice(0, SHOWN);
  if (totals.count === 0) {
    return <p className="m-0 text-[14px] text-neutral-700">No sales yet today.</p>;
  }
  return (
    <>
      <section aria-label="Sales today" className="flex items-baseline justify-between gap-[12px]">
        <span className="text-[14px] text-neutral-700">
          <b className="text-[15px] text-text">Sales today</b> · {totals.count}
        </span>
        <span className="font-heading text-[26px] leading-none whitespace-nowrap tabular-nums">
          {formatPeso(totals.sales)}
        </span>
      </section>
      <section aria-labelledby="top-items" className="flex w-full flex-col gap-[4px]">
        <h2 id="top-items" className="font-body text-[15px] font-bold">
          Top items today
        </h2>
        <ul className="flex flex-col">
          {items.map((item) => (
            <li
              key={item.productId}
              className="flex min-h-[48px] items-center gap-[10px] border-b border-divider py-[6px] text-[14.5px] last:border-b-0"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.name}</span>
              <span className="flex-none text-[12.5px] text-neutral-700">
                {formatQty(item.qty)} {item.unit}
              </span>
              <span className="font-semibold tabular-nums">{formatPeso(item.amount)}</span>
            </li>
          ))}
        </ul>
        <Link to="/reports" className="flex min-h-[44px] items-center text-[14px]">
          Open reports
        </Link>
      </section>
    </>
  );
}
