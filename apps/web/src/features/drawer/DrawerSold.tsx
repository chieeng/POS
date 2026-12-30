import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { OpenMore } from '@/components/ui/open-more';
import { Segmented } from '@/components/ui/segmented';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import { REASON_LABELS } from './data';
import { MoreSection, MovementRow } from './DrawerDetails';
import { METHOD_LABELS, signedPeso, timeLabel, timeOn } from './format';
import {
  correctedBy,
  discountLines,
  keptBy,
  movements,
  paidBy,
  refundedBy,
  useDrawerSaleList,
  type DrawerEntryRecord,
  type DrawerEvent,
  type DrawerRecord,
  type DrawerSales,
  type SaleListRow,
} from './report';

const TABS = [
  { value: 'sales', label: 'Sales' },
  { value: 'sellers', label: 'Sellers' },
  { value: 'cash', label: 'Cash' },
] as const;

type Tab = (typeof TABS)[number]['value'];

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

const total = (amounts: number[]) =>
  Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100;

/**
 * What the drawer sold (SHIFT-04): the total before returns, then its sales, who sold, and where
 * the cash came from and went. Rows that don't apply to the day are not there.
 */
export function DrawerSold({
  record,
  entries,
  events,
  sales,
  pending,
  expected,
  csv,
}: {
  record: DrawerRecord;
  entries: DrawerEntryRecord[];
  events: DrawerEvent[];
  /** Null while it loads, or if it could not be loaded. */
  sales: DrawerSales | null;
  /** What stands in for an amount that isn't here yet. */
  pending: string;
  /** What should be in the drawer; null while the Owner keeps it hidden. */
  expected: string | null;
  /** An open drawer's CSV button; a closed one has it on its card. */
  csv: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>('sales');
  const returned = total((sales?.returns ?? []).map((ret) => ret.refund));
  const corrected = total(
    (sales?.corrections ?? []).map((fix) => fix.totalAfter - fix.totalBefore),
  );
  return (
    <section
      aria-label="Sold"
      className="flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
    >
      <dl className="m-0 flex flex-col gap-[4px] text-[15px] tabular-nums">
        <div className="flex items-baseline justify-between gap-[12px]">
          <dt className="text-neutral-700">Sold{sales && ` · ${plural(sales.count, 'sale')}`}</dt>
          <dd className="m-0 font-heading text-[24px] leading-[1.2]">
            {sales ? formatPeso(sales.total) : pending}
          </dd>
        </div>
        {returned > 0 && (
          <div className="flex items-baseline justify-between gap-[12px]">
            <dt className="text-neutral-700">Returns</dt>
            <dd className="m-0 font-semibold text-danger-fg">−{formatPeso(returned)}</dd>
          </div>
        )}
        {corrected !== 0 && (
          <div className="flex items-baseline justify-between gap-[12px]">
            <dt className="text-neutral-700">Corrections</dt>
            <dd className={cn('m-0 font-semibold', corrected < 0 && 'text-danger-fg')}>
              {signedPeso(corrected)}
            </dd>
          </div>
        )}
      </dl>
      <Segmented label="Show" options={TABS} value={tab} onChange={setTab} />
      {tab === 'sales' && <SalesTab record={record} sales={sales} />}
      {tab === 'sellers' && <SellersTab sales={sales} pending={pending} />}
      {tab === 'cash' && (
        <CashTab
          record={record}
          entries={entries}
          events={events}
          sales={sales}
          pending={pending}
          expected={expected}
          csv={csv}
        />
      )}
    </section>
  );
}

const itemWords = ({ name, unit, qty }: SaleListRow['items'][number]) =>
  unit === 'kg' || unit === 'L'
    ? `${formatQty(qty)} ${unit} ${name}`
    : `${formatQty(qty)} × ${name}`;

function SalesTab({ record, sales }: { record: DrawerRecord; sales: DrawerSales | null }) {
  const { list, loading, error, more, loadMore } = useDrawerSaleList(record.id);
  if (!list) {
    return (
      <p className="m-0 text-[14.5px] text-neutral-700" role="status">
        {error || !loading ? 'Couldn’t load the sales. Try again.' : 'Loading…'}
      </p>
    );
  }
  if (list.rows.length === 0) return <p className="m-0 text-[14.5px] text-neutral-700">No sales</p>;
  // An older page is not loaded again: the report says which of its sales were voided since.
  const voided = new Set((sales?.voids ?? []).map((sale) => sale.id));
  return (
    <div>
      <ul className="-my-[10px] flex flex-col divide-y divide-divider">
        {list.rows.map((row) => (
          <SaleListItem
            key={row.id}
            row={voided.has(row.id) ? { ...row, status: 'voided' } : row}
            businessDate={record.businessDate}
          />
        ))}
      </ul>
      {list.hasMore && (
        <Button
          variant="secondary"
          size="md"
          className="mt-[14px] w-full"
          disabled={more === 'loading'}
          onClick={() => void loadMore()}
        >
          {more === 'loading' ? 'Loading…' : more === 'failed' ? 'Try again' : 'Show more'}
        </Button>
      )}
    </div>
  );
}

/** One sale or return: who and when, what, how much and how it was paid. It opens the sale. */
function SaleListItem({ row, businessDate }: { row: SaleListRow; businessDate: string }) {
  const back = row.kind === 'return';
  const gone = row.status === 'voided';
  const state = back
    ? 'Returned'
    : gone
      ? 'Voided'
      : row.status === 'corrected'
        ? 'Corrected'
        : null;
  return (
    <li>
      <Link
        to={`/sales/${row.saleId}`}
        state={{ drawerDay: businessDate }}
        className="flex min-h-[44px] items-start justify-between gap-[12px] py-[10px] text-[14.5px] leading-[1.4] text-text no-underline"
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <span className="block">
            <b>{row.salesperson}</b>{' '}
            <span className="text-neutral-700">· {timeOn(new Date(row.at), businessDate)}</span>
          </span>
          {row.items.map((item, index) => (
            <span key={index} className="block">
              {itemWords(item)}
            </span>
          ))}
          {row.lines > row.items.length && (
            <span className="block text-neutral-700">+ {row.lines - row.items.length} more</span>
          )}
        </span>
        <span className="flex-none text-right tabular-nums">
          <span
            className={cn(
              'block font-bold',
              gone && 'text-neutral-700 line-through',
              back && 'text-danger-fg',
            )}
          >
            {back && '−'}
            {formatPeso(row.total)}
          </span>
          <span
            className={cn(
              'block text-[13px]',
              state === null
                ? 'text-neutral-700'
                : state === 'Corrected'
                  ? 'font-semibold text-warn-fg'
                  : 'font-semibold text-danger-fg',
            )}
          >
            {state ?? row.methods.map((method) => METHOD_LABELS[method]).join(' + ')}
          </span>
        </span>
      </Link>
    </li>
  );
}

function SellersTab({ sales, pending }: { sales: DrawerSales | null; pending: string }) {
  if (!sales) return <p className="m-0 text-[14.5px] text-neutral-700">{pending}</p>;
  if (sales.salespeople.length === 0)
    return <p className="m-0 text-[14.5px] text-neutral-700">No sales</p>;
  const most = Math.max(...sales.salespeople.map((person) => person.total));
  return (
    <ul className="-my-[12px] flex flex-col divide-y divide-divider">
      {sales.salespeople.map((person) => (
        <li key={person.name} className="flex flex-col gap-[8px] py-[12px] text-[14.5px]">
          <div className="flex items-baseline justify-between gap-[12px]">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <b>{person.name}</b>{' '}
              <span className="text-neutral-700">· {plural(person.count, 'sale')}</span>
            </span>
            <span className="flex-none font-bold tabular-nums">{formatPeso(person.total)}</span>
          </div>
          <span aria-hidden className="block h-[8px] overflow-hidden rounded-full bg-neutral-200">
            <span
              className="block h-full rounded-full bg-text"
              style={{ width: `${most > 0 ? (person.total / most) * 100 : 0}%` }}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

function CashTab({
  record,
  entries,
  events,
  sales,
  pending,
  expected,
  csv,
}: Parameters<typeof DrawerSold>[0]) {
  const difference = record.prefillDifference ?? 0;
  const cashSales = paidBy(sales, 'cash');
  const { utangCash = 0, utangBackCash = 0, cashRefunds = 0, cashCorrections = 0 } = sales ?? {};
  // Money that is not in the drawer: GCash and Maya, less what went back, and what was sold on utang.
  const elsewhere = (['gcash', 'maya', 'credit'] as const).flatMap((method) => {
    const amount = paidBy(sales, method);
    const back = method === 'credit' ? 0 : refundedBy(sales, method);
    const fixed = method === 'credit' ? 0 : correctedBy(sales, method);
    if (amount === 0 && back === 0 && fixed === 0) return [];
    const notes = [
      back > 0 ? `${formatPeso(back)} refunded` : null,
      fixed !== 0 ? `${signedPeso(fixed)} from corrections` : null,
    ].filter(Boolean);
    return [
      {
        method,
        amount,
        note:
          notes.length > 0
            ? `${notes.join(', ')}, ${formatPeso(method === 'credit' ? amount : keptBy(sales, method))} kept`
            : undefined,
      },
    ];
  });
  // The cash in and out are rows above; what is left is how the drawer opened and closed.
  const rest = movements(record, entries, events).filter(
    (move) => move.kind !== 'cash_in' && move.kind !== 'cash_out',
  );
  return (
    <div className="flex flex-col gap-[14px]">
      <dl className="-mt-[10px] mb-0 flex flex-col divide-y divide-divider">
        <CashLine
          label="Opening cash"
          value={formatPeso(record.openingCash)}
          note={
            difference !== 0 && (
              <span className="text-warn-fg">
                {`${formatPeso(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than last count${record.openingReason ? `: ${record.openingReason}` : ''}`}
              </span>
            )
          }
        />
        {(!sales || cashSales > 0) && (
          <CashLine label="Cash sales" value={sales ? signedPeso(cashSales) : pending} />
        )}
        {utangCash > 0 && <CashLine label="Utang paid in cash" value={signedPeso(utangCash)} />}
        {entries.map((entry) => (
          <CashLine
            key={entry.id}
            label={entry.type === 'cash_in' ? 'Cash in' : 'Cash out'}
            value={signedPeso(entry.type === 'cash_in' ? entry.amount : -entry.amount)}
            negative={entry.type === 'cash_out'}
            note={`${[REASON_LABELS[entry.reason], entry.note].filter(Boolean).join(', ')} · ${entry.userName}, ${timeLabel(entry.createdAt)}`}
          />
        ))}
        {utangBackCash > 0 && (
          <CashLine label="Utang money given back" value={signedPeso(-utangBackCash)} negative />
        )}
        {cashRefunds > 0 && (
          <CashLine label="Cash refunds" value={signedPeso(-cashRefunds)} negative />
        )}
        {cashCorrections !== 0 && (
          <CashLine
            label="Sale corrections"
            value={signedPeso(cashCorrections)}
            negative={cashCorrections < 0}
          />
        )}
        {expected !== null && (
          <div className="flex justify-between gap-[12px] border-t-2 border-text pt-[12px] text-[15px] font-bold tabular-nums">
            <dt>Should be here</dt>
            <dd className="m-0">{expected}</dd>
          </div>
        )}
      </dl>
      {elsewhere.length > 0 && (
        <dl className="m-0 flex flex-col gap-[10px] rounded-[12px] bg-neutral-200 py-[12px]">
          {elsewhere.map(({ method, amount, note }) => (
            <CashLine
              key={method}
              flat
              label={`${METHOD_LABELS[method]}, not in the drawer`}
              value={formatPeso(amount)}
              note={note}
            />
          ))}
        </dl>
      )}
      {sales && discountLines(sales).length > 0 && (
        <dl className="-my-[10px] flex flex-col divide-y divide-divider">
          {discountLines(sales).map((line) => (
            <CashLine
              key={line.label}
              label={line.label === 'Deals' ? 'Deals given' : 'Discounts given'}
              value={formatPeso(line.amount)}
            />
          ))}
        </dl>
      )}
      <div className="border-t border-divider">
        {sales && <MoreSection sales={sales} />}
        <section aria-label="Opened and closed">
          <OpenMore title="Opened and closed" className={csv ? undefined : 'border-b-0'}>
            <ul className="flex flex-col divide-y divide-divider">
              {rest.map((move, index) => (
                <MovementRow key={index} move={move} businessDate={record.businessDate} />
              ))}
            </ul>
          </OpenMore>
        </section>
      </div>
      {csv}
    </div>
  );
}

function CashLine({
  label,
  value,
  note,
  negative,
  flat,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  negative?: boolean;
  /** In the grey box: its own padding, no row height. */
  flat?: boolean;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] text-[14.5px] leading-[1.4]',
        flat ? 'px-[12px]' : 'py-[10px]',
      )}
    >
      <dt>{label}</dt>
      <dd className={cn('m-0 font-bold tabular-nums', negative && 'text-danger-fg')}>{value}</dd>
      {note && (
        <dd className="col-span-2 m-0 text-[13px] [overflow-wrap:anywhere] text-neutral-700">
          {note}
        </dd>
      )}
    </div>
  );
}
