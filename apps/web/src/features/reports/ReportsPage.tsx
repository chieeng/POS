import { Download } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OpenMore } from '@/components/ui/open-more';
import { RowArrow } from '@/components/ui/row-arrow';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { SplitBar } from '@/components/ui/split-bar';
import { KeepCount, Whole } from '@/components/ui/whole';
import { manilaDay } from '@/features/attendance/clock';
import { useProducts } from '@/features/catalog/data';
import { download } from '@/features/catalog/export';
import { shortDay } from '@/features/drawer/format';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { qtyWithUnit } from '@/lib/quantity';
import { cn, ICON_STROKE } from '@/lib/utils';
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
import { WeekChart } from './WeekChart';

/** Short, so all five fit on one row of a phone. */
const RANGES: { value: Range; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'custom', label: 'Dates' },
];
const GROUPINGS: { value: Grouping; label: string }[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];
const METHOD = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', credit: 'Utang' } as const;
/** Best and slow sellers listed; the first few best sellers show before "Show more". */
const SHOWN = 10;
const FIRST = 3;

const salesText = (count: number) => `${count} ${count === 1 ? 'sale' : 'sales'}`;

const heading = 'font-body text-[16px] leading-[1.3] font-bold';
const card = 'rounded-[16px] bg-surface p-[16px]';

/** The card's own lines divide its rows. */
const flat = 'border-b-0';

/** "Dec 2", or "Dec 2 to Dec 3". */
const daysText = (from: string, to: string) =>
  from === to
    ? shortDay(from)
    : from.slice(0, 7) === to.slice(0, 7)
      ? `${shortDay(from)} – ${Number(to.slice(8))}`
      : `${shortDay(from)} – ${shortDay(to)}`;

/** A day, "Week from Nov 30" or "December 2026". */
const periodText = (key: string, grouping: Grouping) =>
  grouping === 'day'
    ? shortDay(key)
    : grouping === 'week'
      ? `Week from ${shortDay(key)}`
      : new Date(`${key}-15T12:00:00+08:00`).toLocaleDateString('en-PH', {
          month: 'long',
          year: 'numeric',
          timeZone: 'Asia/Manila',
        });

/**
 * Reports for the Owner (SRS REP-01 to REP-06), behind the "Reports" switch (the owner's
 * decision of Dec 3, 2026). Round 3 order: the chips pick the days; one raised card has net
 * sales, gross profit and the number of sales; then the last 7 days, how it was paid and the
 * best sellers. The rest, and all CSV files, open from one card of rows.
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
      <>
        <PageTitle>Reports</PageTitle>
        <PageNotice
          variant="info"
          action={
            <AlertAction asChild>
              <Link to="/settings/features">Turn on</Link>
            </AlertAction>
          }
        >
          Reports are off
        </PageNotice>
      </>
    );
  }

  return (
    <div className="flex w-full flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle>Reports</PageTitle>
      <Segmented label="Days" fit options={RANGES} value={range} onChange={setRange} />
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
        <ReportView
          key={`${days.from}|${days.to}`}
          from={days.from}
          to={days.to}
          // The chip or the two date boxes already say which day; a week or month adds its dates.
          showDays={range === 'week' || range === 'month'}
        />
      ) : (
        <>
          <PageNotice variant="danger">The first day is after the last day.</PageNotice>
          <div className="rounded-[16px] bg-surface px-[16px] empty:hidden">
            <StockValue />
          </div>
        </>
      )}
    </div>
  );
}

function ReportView({ from, to, showDays }: { from: string; to: string; showDays: boolean }) {
  const report = useReport(from, to);
  const [grouping, setGrouping] = useState<Grouping>('day');
  if (report.loading) return <p className="text-neutral-700">Loading…</p>;
  if (report.error || !report.data) {
    return (
      <>
        <PageNotice variant="danger">
          {/* The server refuses more than 366 days. */}
          {!from || !to
            ? 'Pick both days.'
            : addDays(from, 365) < to
              ? 'Pick at most one year.'
              : "Couldn't load the report. Try again."}
        </PageNotice>
        {/* It doesn't depend on the days, so it stays when they can't load. */}
        <div className="rounded-[16px] bg-surface px-[16px] empty:hidden">
          <StockValue />
        </div>
      </>
    );
  }
  const r = report.data;
  const { totals, profit } = r;
  const periods = groupDays(r.byDay, grouping);
  const any = totals.count > 0 || totals.refunds > 0;
  // Paid one way, net sales already says the amount (unless the cash was rounded).
  const oneWay =
    r.byMethod.length === 1 && r.byMethod[0]!.amount === totals.sales ? r.byMethod[0]! : null;

  return (
    <>
      {profit.linesWithoutCost > 0 && (
        <PageNotice variant="warn">
          Profit: {profit.linesWithoutCost}{' '}
          {profit.linesWithoutCost === 1 ? 'item has' : 'items have'} no cost
        </PageNotice>
      )}
      <section
        aria-label="Totals"
        className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
      >
        <div>
          <h2 className="font-body text-[14px] leading-[1.4] font-semibold text-neutral-700">
            Net sales{showDays && ` · ${daysText(from, to)}`}
          </h2>
          <p className="mt-[4px] font-heading text-[36px] leading-[1.1] tabular-nums">
            {formatPeso(totals.net)}
          </p>
        </div>
        {any && (
          <dl className="m-0 grid grid-cols-[auto_auto] justify-between gap-x-[16px] border-t border-divider pt-[12px]">
            <div>
              <dt className="text-[13px] text-neutral-700">Gross profit</dt>
              <dd className="m-0 font-heading text-[20px] tabular-nums">
                {formatPeso(profit.gross)}
              </dd>
            </div>
            <div className="text-right">
              <dt className="text-[13px] text-neutral-700">Sales made</dt>
              <dd className="m-0 font-heading text-[20px] tabular-nums">{totals.count}</dd>
            </div>
          </dl>
        )}
      </section>

      <WeekChart to={to} />

      {r.byMethod.length > 0 && (
        <section aria-label="By method" className={card}>
          <div className={cn('flex items-baseline justify-between', !oneWay && 'mb-[10px]')}>
            <h2 className={heading}>How it was paid</h2>
            {oneWay && <span className="text-[14.5px] font-semibold">{METHOD[oneWay.method]}</span>}
          </div>
          {!oneWay && (
            <SplitBar
              parts={r.byMethod.map((m) => ({
                key: m.method,
                label: `${METHOD[m.method]} · ${m.count}`,
                amount: m.amount,
              }))}
            />
          )}
        </section>
      )}

      <BestSellers items={r.items} />

      <div className="flex flex-col divide-y divide-divider rounded-[16px] bg-surface px-[16px]">
        {r.byPerson.length > 0 && (
          <section aria-label="By salesperson">
            <OpenMore title="By salesperson" className={flat}>
              <Rows>
                {r.byPerson.map((p) => (
                  <Row
                    key={p.name}
                    label={`${p.name} · ${salesText(p.count)}`}
                    value={formatPeso(p.sales)}
                  />
                ))}
              </Rows>
            </OpenMore>
          </section>
        )}
        {(totals.refunds > 0 || totals.discounts > 0) && (
          <section aria-label="Sales and refunds">
            <OpenMore title="Sales and refunds" className={flat}>
              <Rows>
                <Row label="Sales" value={formatPeso(totals.sales)} />
                {totals.refunds > 0 && (
                  <Row label="Refunds" value={`−${formatPeso(totals.refunds)}`} />
                )}
                {totals.refunds > 0 && (
                  <Row label="Net sales" value={formatPeso(totals.net)} strong />
                )}
                {totals.discounts > 0 && (
                  <Row label="Discounts, already off" value={formatPeso(totals.discounts)} />
                )}
              </Rows>
            </OpenMore>
          </section>
        )}
        {any && (
          <section aria-label="Profit">
            <OpenMore title="Profit" className={flat}>
              <Rows>
                <Row label="Goods sold" value={formatPeso(profit.goods)} />
                <Row label="Cost of goods" value={`−${formatPeso(profit.cost)}`} />
                {profit.returnedRefunds > 0 && (
                  <Row label="Refunded" value={`−${formatPeso(profit.returnedRefunds)}`} />
                )}
                {profit.returnedCost > 0 && (
                  <Row
                    label="Cost of items returned"
                    value={`+${formatPeso(profit.returnedCost)}`}
                  />
                )}
                <Row label="Gross profit" value={formatPeso(profit.gross)} strong />
              </Rows>
            </OpenMore>
          </section>
        )}
        {r.byDay.length > 1 && (
          <section aria-label="Sales over time">
            <OpenMore title="Sales over time" className={flat}>
              <Segmented
                label="Group"
                options={GROUPINGS}
                value={grouping}
                onChange={setGrouping}
              />
              <Rows>
                {periods.map((p) => (
                  <Row
                    key={p.key}
                    label={`${periodText(p.key, grouping)} · ${salesText(p.count)}`}
                    value={formatPeso(p.sales)}
                  />
                ))}
              </Rows>
            </OpenMore>
          </section>
        )}
        <SlowSellers report={r} />
        <StockValue />
        {any && <DownloadSheet report={r} from={from} to={to} />}
      </div>
    </>
  );
}

/** REP-06: one button; the file is chosen in the sheet. */
function DownloadSheet({ report, from, to }: { report: Report; from: string; to: string }) {
  const [open, setOpen] = useState(false);
  const save = (what: string, csv: string) => {
    download(`report-${what}-${from}_${to}.csv`, csv);
    setOpen(false);
  };
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <button
          type="button"
          className="flex min-h-[52px] w-full items-center justify-between gap-[10px] text-left text-[15px] font-bold"
        >
          Download for Excel
          <RowArrow className="text-neutral-700" />
        </button>
      </SheetTrigger>
      <SheetContent aria-describedby={undefined}>
        <SheetTitle>Download for Excel</SheetTitle>
        <ul className="flex flex-col divide-y divide-divider rounded-[16px] bg-surface px-[16px]">
          <FileRow label="Summary" onClick={() => save('summary', summaryCsv(report))} />
          {GROUPINGS.map(({ value: key, label }) => (
            <FileRow
              key={key}
              label={`Sales by ${label.toLowerCase()}`}
              onClick={() => save(key, periodsCsv(groupDays(report.byDay, key), key))}
            />
          ))}
          <FileRow label="Items sold" onClick={() => save('items', itemsCsv(report))} />
        </ul>
      </SheetContent>
    </Sheet>
  );
}

function FileRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-[52px] w-full items-center justify-between gap-[10px] text-left text-[15px] font-semibold"
      >
        {label}
        <Download
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="-mr-[1px] flex-none text-neutral-700"
        />
      </button>
    </li>
  );
}

/** REP-04: best sellers by amount, ranked; names wrap and are never cut. */
function BestSellers({ items }: { items: Report['items'] }) {
  const [all, setAll] = useState(false);
  const top = items.slice(0, SHOWN);
  if (top.length === 0) return null;
  return (
    <section aria-label="Best sellers" className={cn(card, 'pb-[6px]')}>
      <h2 className={heading}>Best sellers</h2>
      <ol className="flex flex-col divide-y divide-divider">
        {(all ? top : top.slice(0, FIRST)).map((i, index) => (
          <li key={i.productId} className="flex items-baseline gap-[10px] py-[10px] text-[14.5px]">
            <span className="w-[20px] flex-none font-heading text-[14px] text-neutral-700 tabular-nums">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold [overflow-wrap:anywhere]">
                <Whole>{i.name}</Whole>
              </span>
              <span className="block text-[12.5px] text-neutral-700">
                {qtyWithUnit(i.qty, i.unit)}
              </span>
            </span>
            <span className="flex-none font-semibold tabular-nums">{formatPeso(i.amount)}</span>
          </li>
        ))}
      </ol>
      {!all && top.length > FIRST && (
        <Button
          variant="secondary"
          size="md"
          className="mt-[4px] mb-[10px] w-full"
          onClick={() => setAll(true)}
        >
          Show {top.length - FIRST} more
        </Button>
      )}
    </section>
  );
}

/** REP-04: active products that sold least, or none. */
function SlowSellers({ report }: { report: Report }) {
  const products = useProducts();
  const slow = useMemo(() => {
    const sold = new Map(report.items.map((i) => [i.productId, i.qty]));
    return products.data
      .filter((p) => p.active)
      .map((p) => ({ name: p.name, unit: p.unit, qty: sold.get(p.id) ?? 0 }))
      .sort((a, b) => a.qty - b.qty || a.name.localeCompare(b.name))
      .slice(0, SHOWN);
  }, [products.data, report.items]);
  if (slow.length === 0) return null;
  return (
    <section aria-label="Slow sellers">
      <OpenMore title="Slow sellers" className={flat}>
        <Rows>
          {slow.map((p) => (
            <Row key={p.name} label={p.name} value={qtyWithUnit(p.qty, p.unit)} />
          ))}
        </Rows>
      </OpenMore>
    </section>
  );
}

/** REP-05: what the stock on hand is worth now. */
function StockValue() {
  const value = useStockValue();
  if (value.loading || value.error || !value.data) return null;
  const v = value.data;
  return (
    <section aria-label="Stock value">
      <OpenMore title="Stock value, at cost" className={flat} value={formatPeso(v.atCost)}>
        <Rows>
          <Row label="At selling price" value={formatPeso(v.atPrice)} />
          <Row label="Products in stock" value={String(v.products)} />
        </Rows>
        {v.withoutCost > 0 && (
          <p className="m-0 text-[12.5px] text-neutral-700">
            {v.withoutCost} {v.withoutCost === 1 ? 'product has' : 'products have'} no cost yet.
          </p>
        )}
      </OpenMore>
    </section>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <dl className="m-0 flex flex-col divide-y divide-divider">{children}</dl>;
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] py-[10px] text-[14.5px]',
        strong && 'font-bold',
      )}
    >
      <dt>
        <KeepCount>{label}</KeepCount>
      </dt>
      <dd className="m-0 text-right tabular-nums">{value}</dd>
    </div>
  );
}
