import { Link } from 'react-router-dom';
import { manilaDay } from '@/features/attendance/clock';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { useReport } from './data';

const SHOWN = 5;

/**
 * REP-01 on the Owner home: today's top items by amount, behind the "Reports" switch (the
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
  const items = report.data.items.slice(0, SHOWN);
  return (
    <section
      aria-labelledby="top-items"
      className="flex w-full max-w-[560px] flex-col gap-[8px] rounded-[30px] bg-surface px-[18px] py-[16px]"
    >
      <h2
        id="top-items"
        className="font-body text-[12px] font-bold tracking-[0.08em] text-neutral-700 uppercase"
      >
        Top items today
      </h2>
      {items.length === 0 ? (
        <p className="m-0 text-[14px] text-neutral-700">No sales yet today.</p>
      ) : (
        <ul className="flex flex-col">
          {items.map((item) => (
            <li
              key={item.productId}
              className="flex items-baseline gap-[10px] border-b border-text/8 py-[7px] text-[14px] last:border-b-0"
            >
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              <span className="text-[12.5px] text-neutral-700">
                {formatQty(item.qty)} {item.unit}
              </span>
              <span className="font-semibold tabular-nums">{formatPeso(item.amount)}</span>
            </li>
          ))}
        </ul>
      )}
      <Link to="/reports" className="text-[14px]">
        Open reports
      </Link>
    </section>
  );
}
