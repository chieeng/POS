import { Whole } from '@/components/ui/whole';
import { RowArrow } from '@/components/ui/row-arrow';
import { Link } from 'react-router-dom';
import { manilaDay } from '@/features/attendance/clock';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { qtyWithUnit } from '@/lib/quantity';
import { useReport } from './data';

/** The rest are in Reports, one tap on the card above. */
const SHOWN = 3;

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
  const items = report.data.items.slice(0, SHOWN);
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="top-items"
      className="flex w-full flex-col gap-[2px] rounded-[16px] bg-surface px-[16px] pt-[14px] pb-[4px]"
    >
      <h2 id="top-items" className="font-body text-[16px] font-bold">
        Top items
      </h2>
      <ul className="flex flex-col">
        {items.map((item) => (
          <li
            key={item.productId}
            className="flex min-h-[48px] items-center gap-[10px] border-b border-divider py-[6px] text-[14.5px] last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-col [overflow-wrap:anywhere]">
              <span>
                <Whole>{item.name}</Whole>
              </span>
              <span className="text-[12.5px] text-neutral-700">
                {qtyWithUnit(item.qty, item.unit)}
              </span>
            </span>
            <span className="flex-none font-semibold tabular-nums">{formatPeso(item.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The first thing on the Owner's home: today's sales, with what was given back taken off, as
 * Reports and the view-only Owner's Store say it. The whole card opens Reports.
 */
export function SalesTodayCard() {
  const on = useFeature('reports');
  return on ? <SalesToday /> : null;
}

function SalesToday() {
  const today = manilaDay(new Date());
  const report = useReport(today, today);
  if (report.loading || report.error || !report.data) return null;
  const { totals } = report.data;
  return (
    <Link
      to="/reports"
      aria-label={`Sales today ${formatPeso(totals.net)}, open reports`}
      className="flex items-center gap-[12px] rounded-[16px] bg-surface p-[16px] text-text no-underline shadow-[var(--shadow-md)]"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-[4px]">
        <span className="text-[14px] text-neutral-700">Sales today</span>
        <span className="font-heading text-[36px] leading-none tabular-nums">
          {formatPeso(totals.net)}
        </span>
        <span className="text-[14px] text-neutral-700">
          {totals.count} {totals.count === 1 ? 'sale' : 'sales'}
        </span>
      </span>
      <RowArrow className="text-neutral-700" />
    </Link>
  );
}
