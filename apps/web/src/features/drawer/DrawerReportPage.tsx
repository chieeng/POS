import {
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CirclePlus,
  Download,
  Lock,
  LockOpen,
  RotateCcw,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { Button } from '@/components/ui/button';
import { OpenMore } from '@/components/ui/open-more';
import { SplitBar } from '@/components/ui/split-bar';
import { InfoTip } from '@/components/ui/info-tip';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { download } from '@/features/catalog/export';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { DateInput } from '@/components/ui/date-input';
import { cn, ICON_STROKE } from '@/lib/utils';
import { describeDrawerError } from './data';
import { shortDay, timeLabel } from './format';
import {
  countedLater,
  damagedItems,
  drawerCsv,
  earlierCount,
  expectedFrom,
  FLAG_LABELS,
  movementDay,
  movements,
  paidBy,
  discountLines,
  refundWords,
  correctedBy,
  correctionWords,
  refundedBy,
  reopenDrawer,
  returnItemsText,
  useDrawerDay,
  useDrawerEntries,
  useDrawerEvents,
  useDrawerSales,
  useLatestDrawer,
  type DrawerEntryRecord,
  type DrawerEvent,
  type DrawerRecord,
  type DrawerSales,
  type Movement,
} from './report';
import { PageNotice } from '@/components/page-chrome';

const manilaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

const signed = (amount: number) =>
  `${amount < 0 ? '−' : amount > 0 ? '+' : ''}${formatPeso(Math.abs(amount))}`;

const MOVE_ICONS: Record<Movement['kind'], LucideIcon> = {
  opened: LockOpen,
  cash_in: ArrowDownToLine,
  cash_out: ArrowUpFromLine,
  closed: Lock,
  reopened: RotateCcw,
  not_counted: CircleAlert,
};

/**
 * Cash Drawer.dc.html 8e (SHIFT-04): the Owner's drawer report for one day, live: how it
 * opened (and any difference from the last count), every cash in and out, expected cash,
 * the count and the exact over/short. The Owner can reopen the latest drawer with a reason
 * and download the day as CSV. The result is the one raised card; everything under it is flat,
 * and what rarely needs reading (who sold, voids, returns, damaged) opens with one tap.
 */
export function DrawerReportPage() {
  const [params, setParams] = useSearchParams();
  const today = manilaToday();
  const day = params.get('date') ?? today;
  const drawer = useDrawerDay(day);
  const record = drawer.data[0] ?? null;
  const entries = useDrawerEntries(record?.id);
  const events = useDrawerEvents(record?.id);
  const sales = useDrawerSales(record?.id);
  const salesData = sales.data[0] ?? null;
  const latest = useLatestDrawer();
  const [reopening, setReopening] = useState(false);

  const canReopen = record !== null && record.status !== 'open' && latest.data[0]?.id === record.id;

  return (
    <div className="flex w-full flex-col gap-[20px] px-[16px] pt-[14px] pb-[24px]">
      <PageHeader
        title="Drawer"
        detail={shortDay(day)}
        backTo="/drawer"
        backLabel="Back to the drawer"
      >
        <div className="flex w-full items-center justify-between gap-[10px]">
          <DateInput
            aria-label="Day"
            value={day}
            max={today}
            onChange={(event) => {
              if (event.target.value) setParams({ date: event.target.value }, { replace: true });
            }}
            className="h-[40px] rounded-[10px] bg-neutral-200 px-[14px] text-[14px]"
          />
          <Button
            variant="secondary"
            className="min-h-[40px]"
            disabled={!record}
            onClick={() =>
              record &&
              download(`drawer-${day}.csv`, drawerCsv(record, entries.data, events.data, salesData))
            }
          >
            <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
            CSV
          </Button>
        </div>
      </PageHeader>

      {drawer.error ? (
        <PageNotice variant="danger">
          <b>The drawer needs internet.</b> Connect and try again.
        </PageNotice>
      ) : drawer.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !record ? (
        <p className="px-[4px] text-neutral-700">No drawer was opened on this day.</p>
      ) : (
        <Report
          record={record}
          entries={entries.data}
          events={events.data}
          sales={salesData}
          salesFailed={sales.error}
          canReopen={canReopen}
          onReopen={() => setReopening(true)}
        />
      )}

      {record && (
        <ReopenDialog
          open={reopening}
          sessionId={record.id}
          day={record.businessDate}
          onOpenChange={setReopening}
        />
      )}
    </div>
  );
}

function Report({
  record,
  entries,
  events,
  sales,
  salesFailed,
  canReopen,
  onReopen,
}: {
  record: DrawerRecord;
  entries: DrawerEntryRecord[];
  events: DrawerEvent[];
  /** Null while it loads, or if it could not be loaded. */
  sales: DrawerSales | null;
  salesFailed: boolean;
  canReopen: boolean;
  onReopen: () => void;
}) {
  const {
    cashIn,
    cashOut,
    cashSales,
    cashRefunds,
    cashCorrections,
    expected: expectedNow,
  } = expectedFrom(
    record,
    entries,
    paidBy(sales, 'cash'),
    sales?.cashRefunds ?? 0,
    sales?.cashCorrections ?? 0,
    sales?.utangCash ?? 0,
    sales?.utangBackCash ?? 0,
  );
  const utangCash = sales?.utangCash ?? 0;
  const utangBackCash = sales?.utangBackCash ?? 0;
  const formula = (
    <>
      Opening + cash sales{utangCash > 0 && ' + utang paid in cash'}
      {utangBackCash > 0 && ' − utang money given back'} + cash in − cash out − refunds
      {cashCorrections !== 0 && ' ± sale corrections'}
    </>
  );
  // A closed drawer keeps the server's figure; an open one waits for its sales.
  const expected = record.expectedCash ?? (sales ? expectedNow : null);
  const pending = salesFailed ? 'Needs internet' : '…';
  const difference = record.prefillDifference ?? 0;
  const rows = movements(record, entries, events);
  const countedBefore = events.some((event) => event.kind === 'closed');
  const earlier = earlierCount(record, events);

  const late = countedLater(record.businessDate, record.closedAt);

  return (
    <>
      {/* Round 3: the day's result is the main thing, one raised card with one big number. */}
      <section
        aria-label="Drawer result"
        className="flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
      >
        <Result
          status={record.status}
          formula={formula}
          overShort={record.overShort}
          expected={expected === null ? pending : formatPeso(expected)}
          note={
            record.status === 'closed'
              ? `${late ?? `Closed ${record.closedAt ? timeLabel(record.closedAt) : ''}`} by ${record.closedByName ?? ''}`
              : record.status === 'open'
                ? 'Still open'
                : (earlier ?? '')
          }
        />
        {record.status !== 'open' && (
          <InfoList className="border-t border-divider pt-[12px]">
            <InfoRow label={<ExpectedLabel open={false} formula={formula} />}>
              <b>{expected === null ? pending : formatPeso(expected)}</b>
            </InfoRow>
            <InfoRow
              label="Counted"
              note={
                record.status === 'not_counted' && countedBefore
                  ? 'Not counted again after the reopen'
                  : undefined
              }
            >
              <b>{record.countedCash === null ? '—' : formatPeso(record.countedCash)}</b>
            </InfoRow>
          </InfoList>
        )}
      </section>

      {record.status === 'not_counted' && (
        <Alert variant="warn">
          {countedBefore
            ? 'Nobody counted this drawer again after it was reopened.'
            : 'Nobody counted this drawer.'}{' '}
          {earlier && `${earlier}. `}
          It was closed when the next day&apos;s drawer opened.
        </Alert>
      )}

      <section aria-labelledby="cash-heading">
        <h2 id="cash-heading" className={heading}>
          Cash in the drawer
        </h2>
        <dl className="m-0 flex flex-col divide-y divide-divider">
          <Line
            label="Opening cash"
            value={formatPeso(record.openingCash)}
            note={
              difference !== 0 && (
                <span className="text-warn-fg">
                  {`${formatPeso(Math.abs(difference))} ${difference < 0 ? 'less' : 'more'} than the last count${record.openingReason ? `: ${record.openingReason}` : ''}`}
                </span>
              )
            }
          />
          <Line label="Cash sales" value={sales ? formatPeso(cashSales) : pending} />
          {utangCash > 0 && <Line label="Utang paid in cash" value={formatPeso(utangCash)} />}
          {utangBackCash > 0 && (
            <Line label="Utang money given back" value={`−${formatPeso(utangBackCash)}`} negative />
          )}
          {cashIn > 0 && <Line label="Cash in" value={formatPeso(cashIn)} />}
          {cashOut > 0 && <Line label="Cash out" value={`−${formatPeso(cashOut)}`} negative />}
          {cashRefunds > 0 && (
            <Line label="Cash refunds" value={`−${formatPeso(cashRefunds)}`} negative />
          )}
          {cashCorrections !== 0 && (
            <Line
              label="Sale corrections"
              value={signed(cashCorrections)}
              negative={cashCorrections < 0}
            />
          )}
          <Line
            label={record.status === 'open' ? 'Expected now' : 'Expected'}
            value={expected === null ? pending : formatPeso(expected)}
            strong
          />
        </dl>
      </section>

      {sales ? (
        <SalesSection sales={sales} />
      ) : (
        salesFailed && (
          <Alert variant="danger">
            <b>The sales could not be loaded.</b> Connect and try again.
          </Alert>
        )
      )}

      <section aria-labelledby="day-heading">
        <h2 id="day-heading" className={heading}>
          Through the day
        </h2>
        <ul className="flex flex-col divide-y divide-divider">
          {rows.map((move, index) => (
            <MovementRow key={index} move={move} businessDate={record.businessDate} />
          ))}
        </ul>
      </section>

      {sales && <MoreSection sales={sales} />}

      {canReopen && (
        <Button
          needsInternet
          variant="secondary"
          size="md"
          className="self-start"
          onClick={onReopen}
        >
          <RotateCcw size={16} strokeWidth={ICON_STROKE} aria-hidden />
          Reopen this drawer
        </Button>
      )}
    </>
  );
}

const METHOD_LABELS = { cash: 'Cash', gcash: 'GCash', maya: 'Maya', credit: 'Utang' } as const;

const heading = 'mb-[4px] font-heading text-[16px] leading-[1.3]';

const sum = (rows: { amount: number }[]) =>
  Math.round(rows.reduce((total, row) => total + row.amount, 0) * 100) / 100;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;

const madeLabel = (date: Date) =>
  date.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

function ExpectedLabel({ open, formula }: { open: boolean; formula: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-[4px]">
      {open ? 'Expected so far' : 'Expected'}
      <InfoTip label={open ? 'About expected so far' : 'About expected'}>{formula}</InfoTip>
    </span>
  );
}

/** The card's one answer: exact, short or over. An open drawer shows the cash expected so far. */
function Result({
  status,
  formula,
  overShort,
  expected,
  note,
}: {
  status: DrawerRecord['status'];
  /** What the expected cash is made of, behind its (i). */
  formula: ReactNode;
  overShort: number | null;
  expected: string;
  note: string;
}) {
  const [Icon, label, value, tone]: [LucideIcon, ReactNode, string, string] =
    status === 'open'
      ? [LockOpen, <ExpectedLabel key="open" open formula={formula} />, expected, 'text-text']
      : overShort === null
        ? [CircleAlert, 'Over / short', 'Not counted', 'text-warn-fg']
        : overShort === 0
          ? [CircleCheck, 'Exact', formatPeso(0), 'text-accent-2-800']
          : overShort < 0
            ? [CircleMinus, 'Short', signed(overShort), 'text-danger-fg']
            : [CirclePlus, 'Over', signed(overShort), 'text-accent-2-800'];
  return (
    <div className={cn('flex flex-col gap-[2px]', tone)}>
      <span className="flex items-center gap-[6px] text-[15px] font-bold">
        <Icon size={18} strokeWidth={ICON_STROKE} aria-hidden />
        {label}
      </span>
      <span className="font-heading text-[38px] leading-[1.15] tabular-nums">{value}</span>
      {note && <span className="text-[13px] text-neutral-700">{note}</span>}
    </div>
  );
}

/** One thing that happened to the drawer: what and how much, then when, who and why under it. */
function MovementRow({ move, businessDate }: { move: Movement; businessDate: string }) {
  const Icon = MOVE_ICONS[move.kind];
  const day = movementDay(move.at, businessDate);
  const when = move.at
    ? day === businessDate
      ? timeLabel(move.at)
      : `${shortDay(day)}, ${timeLabel(move.at)}`
    : '';
  return (
    <li className="flex items-start gap-[10px] py-[10px]">
      <Icon
        size={16}
        strokeWidth={ICON_STROKE}
        aria-hidden
        className="mt-[2px] flex-none text-neutral-700"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[14.5px] font-semibold">{move.type}</p>
        <p className="text-[12.5px] text-neutral-700">
          {[when, move.by].filter(Boolean).join(' · ')}
        </p>
        {move.note && (
          <p className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">{move.note}</p>
        )}
      </div>
      {move.amount !== null && (
        <span
          className={cn(
            'flex-none text-[14.5px] font-semibold tabular-nums',
            move.amount < 0 && 'text-danger-fg',
          )}
        >
          {move.kind === 'cash_in' || move.kind === 'cash_out'
            ? signed(move.amount)
            : formatPeso(move.amount)}
        </span>
      )}
    </li>
  );
}

/**
 * SHIFT-04: the drawer's sales by payment method, and the sales the Owner should check (POS-14:
 * late, price or settings changed, stock below zero, reused reference). Both stay on screen.
 */
function SalesSection({ sales }: { sales: DrawerSales }) {
  // GCash or Maya that only came in, or went back, through a correction still gets its row.
  const methods = [
    ...sales.methods,
    ...(['gcash', 'maya'] as const)
      .filter(
        (method) =>
          !sales.methods.some((m) => m.method === method) &&
          (refundedBy(sales, method) !== 0 || correctedBy(sales, method) !== 0),
      )
      .map((method) => ({ method, count: 0, amount: 0 })),
  ];
  return (
    <section aria-label="Sales" className="flex flex-col gap-[20px]">
      <div>
        <div className="mb-[8px] flex items-baseline justify-between gap-[10px]">
          <h2 className="flex items-center gap-[6px] font-heading text-[16px] leading-[1.3]">
            {plural(sales.count, 'sale')}
            {sales.methods.length > 1 && (
              <InfoTip label="About sales by payment">
                A sale paid two ways counts under each. Cash is what stayed in the drawer.
              </InfoTip>
            )}
          </h2>
          <span className="font-heading text-[20px] tabular-nums">{formatPeso(sales.total)}</span>
        </div>
        <SplitBar
          parts={methods.map((m) => {
            const ewallet = m.method === 'gcash' || m.method === 'maya' ? m.method : null;
            const back = ewallet ? refundedBy(sales, ewallet) : 0;
            const fixed = ewallet ? correctedBy(sales, ewallet) : 0;
            const notes = [
              back > 0 ? `${formatPeso(back)} refunded` : null,
              fixed !== 0 ? `${signed(fixed)} from corrections` : null,
            ].filter(Boolean);
            return {
              key: m.method,
              label: `${METHOD_LABELS[m.method]} · ${plural(m.count, 'sale')}`,
              amount: m.amount,
              note:
                notes.length > 0
                  ? `${notes.join(', ')}, ${formatPeso(m.amount - back + fixed)} kept`
                  : undefined,
            };
          })}
        />
        {discountLines(sales).length > 0 && (
          <dl className="m-0 flex flex-col divide-y divide-divider border-t border-divider">
            {discountLines(sales).map((line) => (
              <Line key={line.label} label={line.label} value={`−${formatPeso(line.amount)}`} />
            ))}
          </dl>
        )}
      </div>

      {sales.flaggedCount > 0 && (
        <div>
          <h2 className={heading}>Sales to check · {sales.flaggedCount}</h2>
          <ul className="flex flex-col divide-y divide-divider">
            {sales.flagged.map((sale) => (
              <SaleRow
                key={sale.id}
                receiptNo={sale.receiptNo}
                amount={formatPeso(sale.total)}
                who={`${sale.salesperson} · made ${madeLabel(sale.madeAt)}${sale.madeOffline ? ` offline, reached the store ${madeLabel(sale.syncedAt)}` : ''}`}
              >
                <p className="flex items-start gap-[5px] text-[13px] font-semibold text-warn-fg">
                  <TriangleAlert
                    size={14}
                    strokeWidth={ICON_STROKE}
                    aria-hidden
                    className="mt-[2px] flex-none"
                  />
                  {sale.flags.map((flag) => FLAG_LABELS[flag]).join(' · ')}
                </p>
              </SaleRow>
            ))}
          </ul>
          {sales.flaggedCount > sales.flagged.length && (
            <p className="text-[12.5px] text-neutral-700">
              Showing {sales.flagged.length} of {sales.flaggedCount}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * One tap away: who sold, and the drawer's voids, returns and damaged items (POS-10), each with
 * who, why and what went back. A row shows only when there is something in it.
 */
function MoreSection({ sales }: { sales: DrawerSales }) {
  const damaged = damagedItems(sales);
  const fixes = sales.voids.length > 0 || sales.returns.length > 0;
  if (
    sales.salespeople.length === 0 &&
    !fixes &&
    sales.corrections.length === 0 &&
    sales.utangPayments.length === 0 &&
    sales.utangBack.length === 0
  )
    return null;
  return (
    <div className="border-t border-divider">
      {sales.salespeople.length > 0 && (
        <section aria-label="By salesperson">
          <OpenMore title="By salesperson" value={sales.salespeople.length}>
            <dl className="m-0 flex flex-col divide-y divide-divider">
              {sales.salespeople.map((person) => (
                <Line
                  key={person.name}
                  label={`${person.name} · ${plural(person.count, 'sale')}`}
                  value={formatPeso(person.total)}
                />
              ))}
            </dl>
          </OpenMore>
        </section>
      )}
      {sales.utangPayments.length > 0 && (
        <section aria-label="Utang paid">
          <OpenMore
            title={`Utang paid · ${sales.utangPayments.length}`}
            value={formatPeso(sum(sales.utangPayments))}
          >
            <ul className="flex flex-col divide-y divide-divider">
              {sales.utangPayments.map((payment) => (
                <SaleRow
                  key={payment.id}
                  receiptNo={payment.customer}
                  amount={formatPeso(payment.amount)}
                  who={`${METHOD_LABELS[payment.method]}${payment.reference ? `, ref ${payment.reference}` : ', in the drawer'} · ${madeLabel(payment.at)} · ${payment.by}`}
                />
              ))}
            </ul>
          </OpenMore>
        </section>
      )}
      {sales.utangBack.length > 0 && (
        <section aria-label="Utang money given back">
          <OpenMore
            title={`Utang money given back · ${sales.utangBack.length}`}
            value={`−${formatPeso(sum(sales.utangBack))}`}
          >
            <ul className="flex flex-col divide-y divide-divider">
              {sales.utangBack.map((back) => (
                <SaleRow
                  key={back.id}
                  receiptNo={back.customer}
                  amount={`−${formatPeso(back.amount)}`}
                  negative
                  who={`${METHOD_LABELS[back.method]}${back.reference ? `, ref ${back.reference}` : ', out of the drawer'} · ${madeLabel(back.at)} · approved by ${back.by}`}
                />
              ))}
            </ul>
          </OpenMore>
        </section>
      )}
      {fixes && (
        <section aria-label="Voids and returns">
          {sales.voids.length > 0 && (
            <OpenMore title={`Voids · ${sales.voids.length}`}>
              <p className="text-[12.5px] text-neutral-700">
                Voided sales are already left out of the sales and the cash sales.
              </p>
              <ul className="flex flex-col divide-y divide-divider">
                {sales.voids.map((sale) => (
                  <SaleRow
                    key={sale.id}
                    receiptNo={sale.receiptNo}
                    amount={`−${formatPeso(sale.total)}`}
                    negative
                    who={`${sale.salesperson} · voided ${madeLabel(sale.at)} by ${sale.by}`}
                  >
                    <p className="text-[13px]">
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
                    </p>
                    <p className="text-[13px] text-neutral-700">Reason: {sale.reason}</p>
                  </SaleRow>
                ))}
              </ul>
            </OpenMore>
          )}
          {sales.returns.length > 0 && (
            <OpenMore title={`Returns · ${sales.returns.length}`}>
              <ul className="flex flex-col divide-y divide-divider">
                {sales.returns.map((ret) => (
                  <SaleRow
                    key={ret.id}
                    receiptNo={ret.receiptNo}
                    amount={`−${formatPeso(ret.refund)}`}
                    negative
                    who={`${ret.salesperson} · returned ${madeLabel(ret.at)} by ${ret.by}${ret.defective ? ' · defective' : ''}`}
                  >
                    <p className="text-[13px]">{returnItemsText(ret.items)}</p>
                    <p className="text-[13px]">{refundWords(ret)}</p>
                    <p className="text-[13px] text-neutral-700">Reason: {ret.reason}</p>
                  </SaleRow>
                ))}
              </ul>
            </OpenMore>
          )}
          {damaged.length > 0 && (
            <OpenMore title={`Damaged · ${damaged.length}`}>
              <dl className="m-0 flex flex-col divide-y divide-divider">
                {damaged.map((item, index) => (
                  <Line
                    key={index}
                    label={`${item.name} × ${item.qty}${item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : ''}`}
                    value={formatPeso(item.cost)}
                  />
                ))}
                <Line
                  label="Written off at cost"
                  value={formatPeso(damaged.reduce((sum, item) => sum + item.cost, 0))}
                  strong
                />
              </dl>
            </OpenMore>
          )}
        </section>
      )}
      {sales.corrections.length > 0 && (
        <section aria-label="Corrections">
          <OpenMore title={`Corrections · ${sales.corrections.length}`}>
            <p className="text-[12.5px] text-neutral-700">
              The sales above are as first entered; only the difference counts here.
            </p>
            <ul className="flex flex-col divide-y divide-divider">
              {sales.corrections.map((fix) => {
                const words = correctionWords(fix);
                return (
                  <SaleRow
                    key={fix.id}
                    receiptNo={fix.receiptNo}
                    amount={`${formatPeso(fix.totalBefore)} → ${formatPeso(fix.totalAfter)}`}
                    who={`${fix.salesperson} · corrected ${madeLabel(fix.at)} by ${fix.by}`}
                  >
                    {words.items && <p className="text-[13px]">{words.items}</p>}
                    <p className="text-[13px]">{words.money}</p>
                    <p className="text-[13px] text-neutral-700">Reason: {fix.reason}</p>
                  </SaleRow>
                );
              })}
            </ul>
          </OpenMore>
        </section>
      )}
    </div>
  );
}

/** A sale in a list: its receipt and amount, who and when, then what is special about it. */
function SaleRow({
  receiptNo,
  amount,
  who,
  negative,
  children,
}: {
  receiptNo: string;
  amount: string;
  who: string;
  negative?: boolean;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-[2px] py-[10px]">
      <div className="flex items-baseline justify-between gap-[10px] text-[14.5px] font-semibold">
        <span className="min-w-0 [overflow-wrap:anywhere]">{receiptNo}</span>
        <span className={cn('flex-none tabular-nums', negative && 'text-danger-fg')}>{amount}</span>
      </div>
      <p className="text-[12.5px] text-neutral-700">{who}</p>
      {children}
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
        'grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] py-[10px] text-[14.5px]',
        negative && 'text-danger-fg',
        strong && 'font-bold',
      )}
    >
      <dt>{label}</dt>
      <dd className="m-0 tabular-nums">{value}</dd>
      {note && <dd className="col-span-2 m-0 text-[12.5px]">{note}</dd>}
    </div>
  );
}

/** SHIFT-01: the Owner reopens the latest drawer, with a reason. */
function ReopenDialog({
  open,
  sessionId,
  day,
  onOpenChange,
}: {
  open: boolean;
  sessionId: string;
  day: string;
  onOpenChange: (open: boolean) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reopenDrawer(sessionId, reason.trim());
      setReason('');
      onOpenChange(false);
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message === 'not_found'
          ? 'Only the latest drawer can be reopened.'
          : describeDrawerError(caught),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogTitle>Reopen the drawer for {shortDay(day)}?</DialogTitle>
        <DialogDescription>
          Its count is set aside (it stays on this report and in the audit log), and it has to be
          counted and closed again.
        </DialogDescription>
        <div className="flex flex-col gap-[6px]">
          <Label htmlFor="reopen-reason" className="text-[13px]">
            Reason
          </Label>
          <textarea
            id="reopen-reason"
            value={reason}
            maxLength={200}
            rows={2}
            onChange={(event) => setReason(event.target.value)}
            className="min-h-[64px] rounded-[12px] border-2 border-transparent bg-neutral-200 px-[14px] py-[10px] text-[14px] outline-none focus-visible:border-accent"
          />
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
        <DialogActions>
          <DialogClose asChild>
            <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            needsInternet
            className="min-h-[46px] px-[22px]"
            // Grey until a reason is typed (the Tester, Nov 29, 2026).
            disabled={busy || !reason.trim()}
            onClick={() => void confirm()}
          >
            {busy ? 'Reopening…' : 'Reopen drawer'}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
