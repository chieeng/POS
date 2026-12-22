import { Download } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FilterChip, FilterChips } from '@/components/ui/filter-chips';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { manilaDay } from '@/features/attendance/clock';
import { useProducts } from '@/features/catalog/data';
import { download } from '@/features/catalog/export';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { ICON_STROKE } from '@/lib/utils';
import { itemsCsv, periodsCsv, summaryCsv } from './csv';
import {
  addDays,
  groupDays,
  rangeDays,
  useReport,
  useStockValue,
  type Grouping,
  type Range,
  type Report,
} from './data';
import { PageTitle, PageNotice } from '@/components/page-chrome';

const RANGES: { key: Range; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'custom', label: 'Pick days' },
];
const GROUPINGS: { key: Grouping; label: string }[] = [
  { key: 'day', label: 'By day' },
  { key: 'week', label: 'By week' },
  { key: 'month', label: 'By month' },
];
const METHOD = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', credit: 'Utang' } as const;
const SHOWN = 10;

const card = 'flex flex-col gap-[8px] rounded-[24px] bg-surface px-[18px] py-[16px]';
const heading = 'font-body text-[12px] font-bold tracking-[0.08em] text-neutral-700 uppercase';

/**
 * Reports for the Owner (SRS REP-01 to REP-06), behind the "Reports" switch (the owner's
 * decision of Dec 3, 2026). A range of days, then: totals, by method, by salesperson, profit,
 * sales by day/week/month, best and slow sellers, stock value, and CSV files.
 */
export function ReportsPage() {
  const on = useFeature('reports');
  const today = manilaDay(new Date());
  const [range, setRange] = useState<Range>('today');
  const [custom, setCustom] = useState({ from: addDays(today, -6), to: today });
  const days = range === 'custom' ? custom : rangeDays(range, today);
  const valid = days.from <= days.to;

  if (!on) {
    return (
      <main className="flex flex-col gap-[12px] p-[16px]">
        <PageTitle>Reports</PageTitle>
        <p className="text-neutral-700">Reports are off. Turn them on in Settings &gt; Features.</p>
      </main>
    );
  }

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[14px] pb-[24px]">
      <PageTitle>Reports</PageTitle>
      <FilterChips label="Days">
        {RANGES.map(({ key, label }) => (
          <FilterChip key={key} selected={range === key} onClick={() => setRange(key)}>
            {label}
          </FilterChip>
        ))}
      </FilterChips>
      {range === 'custom' && (
        <div className="grid grid-cols-2 gap-[10px]">
          <div>
            <Label htmlFor="report-from">From</Label>
            <Input
              id="report-from"
              type="date"
              size="touch"
              value={custom.from}
              max={today}
              onChange={(event) => setCustom((c) => ({ ...c, from: event.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="report-to">To</Label>
            <Input
              id="report-to"
              type="date"
              size="touch"
              value={custom.to}
              max={today}
              onChange={(event) => setCustom((c) => ({ ...c, to: event.target.value }))}
            />
          </div>
        </div>
      )}
      {valid ? (
        <ReportView key={`${days.from}|${days.to}`} from={days.from} to={days.to} />
      ) : (
        <Alert variant="danger">The first day must be on or before the last day.</Alert>
      )}
      <StockValueCard />
    </main>
  );
}

function ReportView({ from, to }: { from: string; to: string }) {
  const report = useReport(from, to);
  const [grouping, setGrouping] = useState<Grouping>('day');
  if (report.loading) return <p className="text-neutral-700">Loading…</p>;
  if (report.error || !report.data) {
    return (
      <PageNotice variant="danger">
        Couldn&apos;t load the report. Reports need internet; a range is at most one year.
      </PageNotice>
    );
  }
  const r = report.data;
  const periods = groupDays(r.byDay, grouping);
  const name = (what: string) => `report-${what}-${from}_${to}.csv`;

  return (
    <>
      <section aria-label="Totals" className={card}>
        <h2 className={heading}>{from === to ? from : `${from} to ${to}`}</h2>
        <Row label="Sales" value={formatPeso(r.totals.sales)} big />
        <Row label="Number of sales" value={String(r.totals.count)} />
        <Row label="Discounts (deals and presets)" value={formatPeso(r.totals.discounts)} />
        <Row label="Refunds" value={formatPeso(r.totals.refunds)} />
        <Row label="Net sales" value={formatPeso(r.totals.net)} strong />
      </section>

      <section aria-label="By method" className={card}>
        <h2 className={heading}>By method</h2>
        {r.byMethod.length === 0 && <Empty />}
        {r.byMethod.map((m) => (
          <Row
            key={m.method}
            label={`${METHOD[m.method]} · ${m.count}`}
            value={formatPeso(m.amount)}
          />
        ))}
      </section>

      <section aria-label="By salesperson" className={card}>
        <h2 className={heading}>By salesperson</h2>
        {r.byPerson.length === 0 && <Empty />}
        {r.byPerson.map((p) => (
          <Row key={p.name} label={`${p.name} · ${p.count}`} value={formatPeso(p.sales)} />
        ))}
      </section>

      <Profit report={r} />

      <section aria-label="Sales over time" className={card}>
        <h2 className={heading}>Sales over time</h2>
        <FilterChips label="Group">
          {GROUPINGS.map(({ key, label }) => (
            <FilterChip key={key} selected={grouping === key} onClick={() => setGrouping(key)}>
              {label}
            </FilterChip>
          ))}
        </FilterChips>
        {periods.length === 0 && <Empty />}
        {periods.map((p) => (
          <Row
            key={p.key}
            label={`${grouping === 'week' ? `Week from ${p.key}` : p.key} · ${p.count}`}
            value={formatPeso(p.sales)}
          />
        ))}
      </section>

      <Sellers report={r} />

      <section aria-label="Download" className="flex flex-wrap gap-[8px]">
        <Csv label="Summary CSV" onClick={() => download(name('summary'), summaryCsv(r))} />
        <Csv
          label={`${GROUPINGS.find((g) => g.key === grouping)?.label ?? ''} CSV`}
          onClick={() => download(name(grouping), periodsCsv(periods, grouping))}
        />
        <Csv label="Items CSV" onClick={() => download(name('items'), itemsCsv(r))} />
      </section>
    </>
  );
}

/** REP-03: the Owner only (the whole page is). */
function Profit({ report: { profit } }: { report: Report }) {
  return (
    <section aria-label="Profit" className={card}>
      <h2 className={heading}>Profit</h2>
      <Row label="Goods sold (after discounts)" value={formatPeso(profit.goods)} />
      <Row label="Cost of goods sold" value={`−${formatPeso(profit.cost)}`} />
      <Row label="Refunded" value={`−${formatPeso(profit.returnedRefunds)}`} />
      <Row label="Cost of items back in stock" value={`+${formatPeso(profit.returnedCost)}`} />
      <Row label="Gross profit" value={formatPeso(profit.gross)} strong />
      {profit.linesWithoutCost > 0 && (
        <p className="m-0 text-[12.5px] text-neutral-700">
          {profit.linesWithoutCost} sale {profit.linesWithoutCost === 1 ? 'line has' : 'lines have'}{' '}
          no cost yet (no stock-in with a cost): the profit is higher than it really is.
        </p>
      )}
    </section>
  );
}

/** REP-04: best sellers by amount; slow sellers are active products that sold least, or none. */
function Sellers({ report }: { report: Report }) {
  const products = useProducts();
  const slow = useMemo(() => {
    const sold = new Map(report.items.map((i) => [i.productId, i.qty]));
    return products.data
      .filter((p) => p.active)
      .map((p) => ({ name: p.name, unit: p.unit, qty: sold.get(p.id) ?? 0 }))
      .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name))
      .slice(0, SHOWN);
  }, [products.data, report.items]);

  return (
    <>
      <section aria-label="Best sellers" className={card}>
        <h2 className={heading}>Best sellers</h2>
        {report.items.length === 0 && <Empty />}
        {report.items.slice(0, SHOWN).map((i) => (
          <Row
            key={i.productId}
            label={`${i.name} · ${formatQty(i.qty)} ${i.unit}`}
            value={formatPeso(i.amount)}
          />
        ))}
      </section>
      <section aria-label="Slow sellers" className={card}>
        <h2 className={heading}>Slow sellers</h2>
        {slow.map((p) => (
          <Row key={p.name} label={p.name} value={`${formatQty(p.qty)} ${p.unit} sold`} />
        ))}
      </section>
    </>
  );
}

/** REP-05: what the stock on hand is worth now. */
function StockValueCard() {
  const value = useStockValue();
  if (value.loading || value.error || !value.data) return null;
  const v = value.data;
  return (
    <section aria-label="Stock value" className={card}>
      <h2 className={heading}>Stock value now</h2>
      <Row label="At cost" value={formatPeso(v.atCost)} />
      <Row label="At selling price" value={formatPeso(v.atPrice)} />
      <Row label="Products in stock" value={String(v.products)} />
      {v.withoutCost > 0 && (
        <p className="m-0 text-[12.5px] text-neutral-700">
          {v.withoutCost} {v.withoutCost === 1 ? 'product has' : 'products have'} no cost yet and
          {v.withoutCost === 1 ? ' is' : ' are'} left out of the value at cost.
        </p>
      )}
    </section>
  );
}

function Row({
  label,
  value,
  big = false,
  strong = false,
}: {
  label: string;
  value: string;
  big?: boolean;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-[10px] text-[14px]">
      <span className={strong ? 'font-semibold' : undefined}>{label}</span>
      <span
        className={
          big
            ? 'font-heading text-[26px] tabular-nums'
            : `tabular-nums ${strong ? 'font-bold' : ''}`
        }
      >
        {value}
      </span>
    </div>
  );
}

function Empty(): ReactNode {
  return <p className="m-0 text-[14px] text-neutral-700">No sales in these days.</p>;
}

function Csv({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" size="md" onClick={onClick}>
      <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
      {label}
    </Button>
  );
}
