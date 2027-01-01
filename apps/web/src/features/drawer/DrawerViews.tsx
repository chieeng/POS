import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { RowArrow } from '@/components/ui/row-arrow';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import { REASON_LABELS } from './data';
import { manilaDay, METHOD_LABELS, shortDay, signedPeso, timeLabel, timeOn } from './format';
import {
  correctedBy,
  correctionWords,
  damagedItems,
  discountLines,
  flagWords,
  keptBy,
  movementDay,
  movements,
  paidBy,
  refundedBy,
  refundWords,
  returnItemsText,
  useDrawerSaleList,
  type DrawerEntryRecord,
  type DrawerEvent,
  type DrawerRecord,
  type DrawerSales,
  type FlaggedSale,
  type Movement,
  type SaleListRow,
} from './report';
import { saleState, type DrawerView } from './views';

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

const sum = (rows: { amount: number }[]) =>
  Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100;

/** Keeps words that belong together on one line. */
const NBSP = '\u00a0';

const quietText = 'm-0 text-[14.5px] text-neutral-700';

interface ViewProps {
  record: DrawerRecord;
  entries: DrawerEntryRecord[];
  events: DrawerEvent[];
  /** Null while it loads, or if it could not be loaded. */
  sales: DrawerSales | null;
  /** What stands in for an amount that isn't here yet. */
  pending: string;
  /** What should be in the drawer; null while the Owner keeps it hidden. */
  expected: string | null;
}

/** One part of the day on its own page: only its own content. */
export function DrawerViewPage({ view, ...props }: ViewProps & { view: DrawerView }) {
  const { record, sales, pending } = props;
  if (view === 'sales') return <SalesView record={record} sales={sales} />;
  if (view === 'cash') return <CashView {...props} />;
  if (!sales) return <p className={quietText}>{pending}</p>;
  const day = record.businessDate;
  if (view === 'check') return <CheckView sales={sales} day={day} />;
  if (view === 'sellers') return <SellersView sales={sales} />;
  if (view === 'discounts') return <DiscountsView sales={sales} />;
  if (view === 'wallets') return <WalletsView sales={sales} />;
  if (view === 'utang') return <UtangView sales={sales} day={day} />;
  if (view === 'back') return <BackView sales={sales} day={day} />;
  return <CorrectionsView sales={sales} day={day} />;
}

/** A white card; its title, with the total at the right, only where a page has more than one. */
function Part({
  label,
  title,
  value,
  negative,
  note,
  children,
}: {
  label: string;
  title?: string;
  value?: string;
  negative?: boolean;
  /** What happens to the money, in a few words. */
  note?: string;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[6px] shadow-[var(--shadow-md)]"
    >
      {title && (
        <div className="py-[10px]">
          <div className="flex items-baseline justify-between gap-[12px]">
            <h2 className="min-w-0 font-body text-[16px] leading-[1.3] font-bold">{title}</h2>
            {value && (
              <span
                className={cn(
                  'flex-none font-heading text-[20px] leading-[1.2] tabular-nums',
                  negative && 'text-danger-fg',
                )}
              >
                {value}
              </span>
            )}
          </div>
          {note && <p className="m-0 text-[13px] text-neutral-700">{note}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

const list = 'flex flex-col divide-y divide-divider';
const underTitle = 'border-t border-divider';

const itemWords = ({ name, unit, qty }: SaleListRow['items'][number]) =>
  unit === 'kg' || unit === 'L'
    ? `${formatQty(qty)} ${unit} ${name}`
    : `${formatQty(qty)} × ${name}`;

function SalesView({ record, sales }: Pick<ViewProps, 'record' | 'sales'>) {
  const { list: page, loading, error, more, loadMore } = useDrawerSaleList(record.id);
  if (!page) {
    return (
      <p className={quietText} role="status">
        {error || !loading ? 'Couldn’t load the sales. Try again.' : 'Loading…'}
      </p>
    );
  }
  if (page.rows.length === 0) return <p className={quietText}>No sales</p>;
  // An older page is not loaded again: the report says which of its sales were voided since.
  const voided = new Set((sales?.voids ?? []).map((sale) => sale.id));
  return (
    <>
      <Part label="Sales">
        <ul className={list}>
          {page.rows.map((row) => (
            <SaleListItem
              key={row.id}
              row={voided.has(row.id) ? { ...row, status: 'voided' } : row}
              businessDate={record.businessDate}
            />
          ))}
        </ul>
      </Part>
      {page.hasMore && (
        <Button
          variant="secondary"
          className="min-h-[48px] w-full text-[15px]"
          disabled={more === 'loading'}
          onClick={() => void loadMore()}
        >
          {more === 'loading' ? 'Loading…' : more === 'failed' ? 'Try again' : 'Show more'}
        </Button>
      )}
    </>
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
        state={saleState(businessDate, 'sales')}
        className="flex min-h-[44px] items-center gap-[12px] py-[10px] text-[14.5px] leading-[1.4] text-text no-underline"
      >
        <span className="min-w-0 flex-1 self-start [overflow-wrap:anywhere]">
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
        <span className="flex-none self-start text-right tabular-nums">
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
        <RowArrow />
      </Link>
    </li>
  );
}

const madeWhen = (sale: FlaggedSale, businessDate: string) =>
  `${timeOn(sale.madeAt, businessDate)}${
    manilaDay(sale.syncedAt) !== manilaDay(sale.madeAt)
      ? `, ${`sent ${shortDay(manilaDay(sale.syncedAt))}`.replaceAll(' ', NBSP)}`
      : ''
  }`;

/** POS-14: the sales the Owner should look at, each with why. A row opens its sale. */
function CheckView({ sales, day }: { sales: DrawerSales; day: string }) {
  if (sales.flagged.length === 0) return <p className={quietText}>Nothing to check</p>;
  return (
    <>
      <Part label="Sales to check">
        <ul className={list}>
          {sales.flagged.map((sale) => (
            <li key={sale.id}>
              <Link
                to={`/sales/${sale.id}`}
                state={saleState(day, 'check')}
                className="flex min-h-[44px] items-center gap-[12px] py-[10px] text-[14.5px] leading-[1.4] text-text no-underline"
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <b className="block text-warn-fg first-letter:uppercase">{flagWords(sale)}</b>
                  <span className="block text-[13px] text-neutral-700">
                    {sale.salesperson} · {madeWhen(sale, day)}
                  </span>
                </span>
                <span className="flex-none font-bold tabular-nums">{formatPeso(sale.total)}</span>
                <RowArrow />
              </Link>
            </li>
          ))}
        </ul>
      </Part>
      {sales.flaggedCount > sales.flagged.length && (
        <p className={quietText}>
          Showing {sales.flagged.length} of {sales.flaggedCount}.
        </p>
      )}
    </>
  );
}

function SellersView({ sales }: { sales: DrawerSales }) {
  if (sales.salespeople.length === 0) return <p className={quietText}>No sales</p>;
  const most = Math.max(...sales.salespeople.map((person) => person.total));
  return (
    <Part label="Sellers">
      <ul className={list}>
        {sales.salespeople.map((person) => (
          <li key={person.name} className="flex flex-col gap-[8px] py-[12px] text-[15px]">
            <div className="flex items-baseline justify-between gap-[12px]">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <b>{person.name}</b>{' '}
                <span className="text-[14px] text-neutral-700">
                  · {plural(person.count, 'sale')}
                </span>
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
    </Part>
  );
}

function DiscountsView({ sales }: { sales: DrawerSales }) {
  const lines = discountLines(sales);
  if (lines.length === 0) return <p className={quietText}>No discounts</p>;
  return (
    <Part label="Discounts">
      <dl className={cn(list, 'm-0')}>
        {lines.map((line) => (
          <Line
            key={line.label}
            label={line.label === 'Deals' ? 'Deals given' : 'Discounts given'}
            value={formatPeso(line.amount)}
          />
        ))}
      </dl>
    </Part>
  );
}

/** Where the drawer's cash came from and went, then who opened and closed it. */
function CashView({ record, entries, events, sales, pending, expected }: ViewProps) {
  const difference = record.prefillDifference ?? 0;
  const cashSales = paidBy(sales, 'cash');
  const { utangCash = 0, utangBackCash = 0, cashRefunds = 0, cashCorrections = 0 } = sales ?? {};
  // The cash in and out are rows above; what is left is how the drawer opened and closed.
  const rest = movements(record, entries, events).filter(
    (move) => move.kind !== 'cash_in' && move.kind !== 'cash_out',
  );
  return (
    <>
      <Part label="Cash in and out">
        <dl className={cn(list, 'm-0')}>
          <Line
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
            <Line label="Cash sales" value={sales ? signedPeso(cashSales) : pending} />
          )}
          {utangCash > 0 && <Line label="Utang paid in cash" value={signedPeso(utangCash)} />}
          {entries.map((entry) => (
            <Line
              key={entry.id}
              label={entry.type === 'cash_in' ? 'Cash in' : 'Cash out'}
              value={signedPeso(entry.type === 'cash_in' ? entry.amount : -entry.amount)}
              negative={entry.type === 'cash_out'}
              note={
                <>
                  <span className="block">
                    {[REASON_LABELS[entry.reason], entry.note].filter(Boolean).join(', ')}
                  </span>
                  <span className="block">
                    {entry.userName} · {timeLabel(entry.createdAt)}
                  </span>
                </>
              }
            />
          ))}
          {utangBackCash > 0 && (
            <Line label="Utang money given back" value={signedPeso(-utangBackCash)} negative />
          )}
          {cashRefunds > 0 && (
            <Line label="Cash refunds" value={signedPeso(-cashRefunds)} negative />
          )}
          {cashCorrections !== 0 && (
            <Line
              label="Sale corrections"
              value={signedPeso(cashCorrections)}
              negative={cashCorrections < 0}
            />
          )}
          {expected !== null && (
            <div className="flex justify-between gap-[12px] border-t-2 border-text py-[12px] text-[15.5px] font-bold tabular-nums">
              <dt>Should be here</dt>
              <dd className="m-0">{expected}</dd>
            </div>
          )}
        </dl>
      </Part>
      <Part label="Opened and closed" title="Opened and closed">
        <ul className={cn(list, underTitle)}>
          {rest.map((move, index) => (
            <MovementRow key={index} move={move} businessDate={record.businessDate} />
          ))}
        </ul>
      </Part>
    </>
  );
}

/** Paid by GCash and Maya, less what went back: money that is not in the drawer. */
function WalletsView({ sales }: { sales: DrawerSales }) {
  return (
    <>
      {(['gcash', 'maya'] as const).map((method) => {
        const amount = paidBy(sales, method);
        const back = refundedBy(sales, method);
        const fixed = correctedBy(sales, method);
        if (amount === 0 && back === 0 && fixed === 0) return null;
        const name = METHOD_LABELS[method];
        const changed = back !== 0 || fixed !== 0;
        return (
          <Part
            key={method}
            label={name}
            title={name}
            note="Not in the drawer"
            value={changed ? undefined : formatPeso(amount)}
          >
            {changed && (
              <dl className={cn(list, underTitle, 'm-0')}>
                <Line label="Sold" value={formatPeso(amount)} />
                {back > 0 && <Line label="Refunded" value={signedPeso(-back)} negative />}
                {fixed !== 0 && (
                  <Line label="Corrections" value={signedPeso(fixed)} negative={fixed < 0} />
                )}
                <Line label="Kept" value={formatPeso(keptBy(sales, method))} strong />
              </dl>
            )}
          </Part>
        );
      })}
    </>
  );
}

function UtangView({ sales, day }: { sales: DrawerSales; day: string }) {
  const sold = paidBy(sales, 'credit');
  return (
    <>
      {sold !== 0 && (
        <Part
          label="Sold on utang"
          title="Sold on utang"
          value={formatPeso(sold)}
          note="Not in the drawer"
        />
      )}
      {sales.utangPayments.length > 0 && (
        <Part
          label="Utang paid"
          title={`Utang paid · ${sales.utangPayments.length}`}
          value={formatPeso(sum(sales.utangPayments))}
        >
          <ul className={cn(list, underTitle)}>
            {sales.utangPayments.map((payment) => (
              <Record
                key={payment.id}
                title={payment.customer}
                amount={formatPeso(payment.amount)}
                who={`${payment.by} · ${timeOn(payment.at, day)}`}
              >
                {`${METHOD_LABELS[payment.method]}${payment.reference ? `, ref ${payment.reference}` : ', in the drawer'}`}
              </Record>
            ))}
          </ul>
        </Part>
      )}
      {sales.utangBack.length > 0 && (
        <Part
          label="Utang money given back"
          title={`Given back · ${sales.utangBack.length}`}
          value={`−${formatPeso(sum(sales.utangBack))}`}
          negative
        >
          <ul className={cn(list, underTitle)}>
            {sales.utangBack.map((back) => (
              <Record
                key={back.id}
                title={back.customer}
                amount={`−${formatPeso(back.amount)}`}
                negative
                who={`${timeOn(back.at, day)} · approved by ${back.by}`}
              >
                {`${METHOD_LABELS[back.method]}${back.reference ? `, ref ${back.reference}` : ', out of the drawer'}`}
              </Record>
            ))}
          </ul>
        </Part>
      )}
    </>
  );
}

/** POS-10: the drawer's voids, returns and damaged items, each with who, why and what went back. */
function BackView({ sales, day }: { sales: DrawerSales; day: string }) {
  const damaged = damagedItems(sales);
  return (
    <>
      {sales.voids.length > 0 && (
        <Part
          label="Voids"
          title={`Voids · ${sales.voids.length}`}
          note="Already out of the sold total"
        >
          <ul className={cn(list, underTitle)}>
            {sales.voids.map((sale) => (
              <Record
                key={sale.id}
                title={sale.receiptNo}
                amount={`−${formatPeso(sale.total)}`}
                negative
                who={`${sale.salesperson} · voided ${timeOn(sale.at, day)} by ${sale.by}`}
                reason={sale.reason}
              >
                {[
                  sale.cash > 0 ? `${formatPeso(sale.cash)} cash back` : null,
                  sale.ewallet > 0
                    ? `${formatPeso(sale.ewallet)} GCash/Maya sent back${sale.refundReference ? `, ref ${sale.refundReference}` : ''}`
                    : null,
                  sale.credit > 0
                    ? `${formatPeso(sale.credit)} off what ${sale.customer ?? 'the customer'} owes`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Record>
            ))}
          </ul>
        </Part>
      )}
      {sales.returns.length > 0 && (
        <Part label="Returns" title={`Returns · ${sales.returns.length}`}>
          <ul className={cn(list, underTitle)}>
            {sales.returns.map((ret) => (
              <Record
                key={ret.id}
                title={ret.receiptNo}
                amount={`−${formatPeso(ret.refund)}`}
                negative
                who={`${ret.salesperson} · returned ${timeOn(ret.at, day)} by ${ret.by}`}
                reason={`${ret.reason}${ret.defective ? ' · defective' : ''}`}
              >
                <span className="block">{returnItemsText(ret.items)}</span>
                <span className="block">{refundWords(ret)}</span>
              </Record>
            ))}
          </ul>
        </Part>
      )}
      {damaged.length > 0 && (
        <Part label="Damaged, at cost" title={`Damaged, at cost · ${damaged.length}`}>
          <dl className={cn(list, underTitle, 'm-0')}>
            {damaged.map((item, index) => (
              <Line
                key={index}
                label={`${item.name} × ${item.qty}${item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : ''}`}
                value={formatPeso(item.cost)}
              />
            ))}
            {damaged.length > 1 && (
              <Line
                label="Written off"
                value={formatPeso(damaged.reduce((total, item) => total + item.cost, 0))}
                strong
              />
            )}
          </dl>
        </Part>
      )}
    </>
  );
}

function CorrectionsView({ sales, day }: { sales: DrawerSales; day: string }) {
  if (sales.corrections.length === 0) return <p className={quietText}>No corrections</p>;
  return (
    <Part label="Corrections">
      <ul className={list}>
        {sales.corrections.map((fix) => {
          const words = correctionWords(fix);
          return (
            <Record
              key={fix.id}
              title={fix.receiptNo}
              amount={`${formatPeso(fix.totalBefore)} → ${formatPeso(fix.totalAfter)}`}
              amountBelow
              who={`${fix.salesperson} · corrected ${timeOn(fix.at, day)} by ${fix.by}`}
              reason={fix.reason}
            >
              {words.items && <span className="block">{words.items}</span>}
              <span className="block">{words.money}</span>
            </Record>
          );
        })}
      </ul>
    </Part>
  );
}

/** One thing that happened to the drawer: what and how much, then when, who and why under it. */
function MovementRow({ move, businessDate }: { move: Movement; businessDate: string }) {
  const day = movementDay(move.at, businessDate);
  const when = move.at
    ? day === businessDate
      ? timeLabel(move.at)
      : `${shortDay(day)}, ${timeLabel(move.at)}`
    : '';
  return (
    <li className="py-[10px] text-[14.5px] leading-[1.4]">
      <div className="flex justify-between gap-[12px]">
        <span className="font-semibold">{move.type}</span>
        {move.amount !== null && (
          <span className="flex-none font-bold tabular-nums">{formatPeso(move.amount)}</span>
        )}
      </div>
      <p className="m-0 text-[13px] text-neutral-700">
        {[move.by, when].filter(Boolean).join(' · ')}
      </p>
      {move.note && (
        <p className="m-0 text-[13px] [overflow-wrap:anywhere] text-neutral-700">
          {move.note.replaceAll(' × ', NBSP + '×' + NBSP)}
        </p>
      )}
    </li>
  );
}

/** A record in a list: its receipt or customer and amount, what happened, then why and who. */
function Record({
  title,
  amount,
  amountBelow,
  who,
  reason,
  negative,
  children,
}: {
  title: string;
  amount: string;
  /** Two amounts don't fit beside a receipt number: they take their own line. */
  amountBelow?: boolean;
  who: string;
  reason?: string;
  negative?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-[2px] py-[10px] text-[14px] leading-[1.4]">
      <div
        className={cn(
          'flex text-[14.5px] font-bold',
          amountBelow ? 'flex-col' : 'items-baseline justify-between gap-[12px]',
        )}
      >
        <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
        <span className={cn('flex-none tabular-nums', negative && 'text-danger-fg')}>{amount}</span>
      </div>
      <div className="[overflow-wrap:anywhere]">{children}</div>
      {reason && <p className="m-0 [overflow-wrap:anywhere]">Reason: {reason}</p>}
      <p className="m-0 text-[13px] text-neutral-700">{who}</p>
    </li>
  );
}

function Line({
  label,
  value,
  note,
  negative,
  strong,
}: {
  label: string;
  value: string;
  note?: ReactNode;
  negative?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] py-[11px] text-[14.5px] leading-[1.4]',
        strong && 'font-bold',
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
