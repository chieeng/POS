import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import { useUsers } from '@/features/users/data';
import { formatPeso } from '@/lib/money';
import { watchOutboxSales, type OutboxItem } from '@/lib/outbox';
import { useSession } from '@/stores/session';
import {
  dayHeading,
  manilaDay,
  METHOD_LABELS,
  rangeFor,
  useSalesHistory,
  type HistorySale,
  type PayMethod,
  type RangeKey,
} from './history';
import { PageNotice, PageTitle } from '@/components/page-chrome';

const RANGES: { key: RangeKey; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'This week' },
  { key: 'all', label: 'All 30 days' },
];

const time = (at: Date) =>
  at.toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });

/** The end of the receipt number is enough to tell two sales apart. */
const shortNo = (receiptNo: string) => `No. ${receiptNo.split('-').slice(-2).join('-')}`;

const itemsText = (n: number) => `${n} ${n === 1 ? 'item' : 'items'}`;

const methodsText = (methods: PayMethod[]) =>
  methods.length === 0 ? '' : methods.map((m) => METHOD_LABELS[m]).join(' + ');

/** A sale still on this phone, from the outbox: shown until the server has it. */
interface LocalSale {
  id: string;
  receiptNo: string;
  madeAt: Date;
  total: number;
  methods: PayMethod[];
  refused: string | null;
}

function toLocalSale(item: OutboxItem): LocalSale {
  const payload = item.payload as {
    receipt_no?: string;
    made_at?: string;
    total?: number;
    payments?: { method: PayMethod }[];
  };
  return {
    id: item.id,
    receiptNo: String(payload.receipt_no ?? ''),
    madeAt: new Date(payload.made_at ?? item.madeAt),
    total: Number(payload.total ?? 0),
    methods: [...new Set((payload.payments ?? []).map((p) => p.method))],
    refused: item.status === 'needsAttention' ? (item.error ?? 'Refused.') : null,
  };
}

/** "2026-12-24", and a day that exists: Feb 31 typed in the address is not one. */
const isRealDay = (day: string) => {
  const at = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === day;
};

/**
 * Sales history (SRS 6.1, the owner's decisions of Nov 13, 2026). Staff: "My sales", their own
 * sales of the last 30 days, with one picker for Today, Yesterday, This week and All 30 days, and
 * the sales still waiting on this phone. The Owner: every sale, any day, any salesperson. Built
 * to the new look's "My sales" board; the laptop has no board, so it uses the same list wider.
 */
export function SalesHistoryPage() {
  const user = useSession((s) => s.user);
  const isOwner = user?.role === 'owner';
  const today = manilaDay(new Date());
  // In the address (?days=, or ?day=&by= for the Owner), so Back from a sale keeps them.
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const pick = (name: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(name, value);
        else next.delete(name);
        return next;
      },
      { replace: true },
    );
  const range = RANGES.find((each) => each.key === params.get('days'))?.key ?? 'today';
  const askedDay = params.get('day') ?? '';
  const ownerDay = isRealDay(askedDay) && askedDay <= today ? askedDay : today;
  const salesperson = params.get('by');

  const { from, to } = isOwner ? { from: ownerDay, to: ownerDay } : rangeFor(range, today);
  const history = useSalesHistory(from, to, isOwner ? salesperson : null);

  // Staff: the sales on this phone that the server doesn't have yet.
  const [local, setLocal] = useState<LocalSale[]>([]);
  useEffect(() => {
    if (!user || isOwner) return;
    return watchOutboxSales(user.uid, (items) => setLocal(items.map(toLocalSale).reverse()));
  }, [user, isOwner]);
  const localShown = local.filter((sale) => {
    const day = manilaDay(sale.madeAt);
    return day >= from && day <= to;
  });

  const groups = useMemo(() => {
    const byDay = new Map<string, HistorySale[]>();
    for (const sale of history.sales) {
      const day = manilaDay(sale.madeAt);
      byDay.set(day, [...(byDay.get(day) ?? []), sale]);
    }
    return [...byDay.entries()];
  }, [history.sales]);
  const dayTotals = new Map(history.days.map((day) => [day.day, day]));

  const empty =
    !history.loading && !history.error && history.sales.length === 0 && localShown.length === 0;
  // The raised card: the range's sales and total, from the server's day totals.
  const count = history.days.reduce((sum, day) => sum + day.count, 0);
  const total = history.days.reduce((sum, day) => sum + day.total, 0);
  const rangeLabel = isOwner
    ? dayHeading(ownerDay, today)
    : (RANGES.find((each) => each.key === range)?.label ?? '');

  return (
    <div className="flex w-full flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle>{isOwner ? 'Sales history' : 'My sales'}</PageTitle>
      {isOwner && (
        <OwnerFilters
          day={ownerDay}
          today={today}
          onDay={(day) => pick('day', day === today ? null : day)}
          salesperson={salesperson}
          onSalesperson={(uid) => pick('by', uid)}
        />
      )}

      {/* The total card holds the day picker too (the owner, Dec 6, 2026): the picker or the
          day at the left, the total big at the right with the number of sales under it. */}
      {(!isOwner || (!history.error && !history.loading)) && (
        <section
          aria-label="Total"
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-[12px] rounded-[16px] bg-surface px-[16px] py-[14px] shadow-[var(--shadow-md)]"
        >
          {isOwner ? (
            <span className="text-[15px] text-neutral-700">{rangeLabel}</span>
          ) : (
            // Round 3, set 6: one picker instead of four chips.
            <select
              aria-label="Days"
              value={range}
              onChange={(event) =>
                pick('days', event.target.value === 'today' ? null : event.target.value)
              }
              className={`${PICKER} justify-self-start`}
            >
              {RANGES.map((each) => (
                <option key={each.key} value={each.key}>
                  {each.label}
                </option>
              ))}
            </select>
          )}
          <span className="font-heading text-[28px] leading-none tabular-nums">
            {history.error || history.loading ? '—' : formatPeso(total)}
          </span>
          {!history.error && !history.loading && (
            <span className="col-start-2 mt-[4px] justify-self-end text-[13px] text-neutral-700">
              {count} {count === 1 ? 'sale' : 'sales'}
            </span>
          )}
        </section>
      )}

      {localShown.length > 0 && (
        <section aria-label="Waiting on this phone" className="flex flex-col">
          <h2 className="pb-[2px] text-[13.5px] font-bold text-neutral-700">
            On this phone · {localShown.length} not sent yet
          </h2>
          <ul className="flex flex-col">
            {localShown.map((sale) => (
              <li key={sale.id} className={`${ROW} grid-cols-[minmax(0,1fr)_auto]`}>
                <SaleText
                  title={time(sale.madeAt)}
                  sub={`${methodsText(sale.methods)} · ${shortNo(sale.receiptNo)}`}
                />
                <Amount value={sale.total} />
                <span className="col-start-1">
                  {sale.refused ? (
                    <StatusBadge tone="danger" className="max-w-full whitespace-normal">
                      Not saved: {sale.refused}
                    </StatusBadge>
                  ) : (
                    <StatusBadge tone="warn">Waiting to sync</StatusBadge>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.error ? (
        <PageNotice
          variant="danger"
          action={<AlertAction onClick={history.reload}>Try again</AlertAction>}
        >
          Sales history needs internet
        </PageNotice>
      ) : history.loading && history.sales.length === 0 ? (
        <p role="status" className="py-[16px] text-neutral-700">
          Loading…
        </p>
      ) : empty ? null : ( // The card above says "0 sales".
        groups.map(([day, sales]) => {
          const totals = dayTotals.get(day);
          return (
            <section key={day} aria-label={dayHeading(day, today)} className="flex flex-col">
              {/* The same bar for every day (the owner, Dec 6, 2026): the date at the left, the
                  day's total at the right, ₱0.00 when every sale of the day was voided. */}
              {/* With one day shown, the card above already says the day and its total, so the
                  bar would only repeat it ("Today" twice, QA row 25). */}
              {groups.length > 1 && (
                <h2 className="flex items-baseline justify-between gap-[12px] rounded-[8px] bg-neutral-200 px-[10px] py-[6px] text-[13.5px] font-semibold">
                  <span>{dayHeading(day, today)}</span>
                  <span className="font-bold tabular-nums">{formatPeso(totals?.total ?? 0)}</span>
                </h2>
              )}
              <ul className="flex flex-col">
                {sales.map((sale) => (
                  <li key={sale.id}>
                    <Link
                      to={`/sales/${sale.id}`}
                      state={{ listSearch: location.search }}
                      className={`${ROW} grid-cols-[minmax(0,1fr)_auto_auto] text-text no-underline hover:bg-text/4`}
                    >
                      <SaleText
                        title={time(sale.madeAt)}
                        who={isOwner ? sale.salesperson : null}
                        sub={
                          sale.status === 'voided' ? (
                            <span className="text-danger-fg">Voided · not counted</span>
                          ) : (
                            [
                              itemsText(sale.items),
                              methodsText(sale.methods),
                              shortNo(sale.receiptNo),
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          )
                        }
                      />
                      <Amount
                        value={sale.total}
                        struck={sale.status === 'voided' || sale.status === 'corrected'}
                      />
                      <RowArrow />
                      <SaleBadge sale={sale} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}

      {history.hasMore && (
        <Button
          variant="secondary"
          size="md"
          className="mt-[4px] self-start"
          disabled={history.loadingMore}
          onClick={history.loadMore}
        >
          {history.loadingMore ? 'Loading…' : 'Load more'}
        </Button>
      )}
    </div>
  );
}

/** One sale per row (Round 3, set 6): the words left, the amount big right, one tag under. */
const ROW =
  'grid min-h-[60px] items-center gap-x-[10px] gap-y-[4px] border-b border-divider py-[8px]';

const PICKER =
  'h-[48px] min-w-0 rounded-[12px] border bg-surface px-[14px] text-[15px] font-semibold';

function SaleText({
  title,
  who = null,
  sub,
}: {
  title: string;
  who?: string | null;
  sub: ReactNode;
}) {
  return (
    <span className="flex min-w-0 flex-col gap-[2px]">
      <span className="text-[15px] font-bold">
        {title}
        {who && <span className="font-normal text-neutral-700"> · {who}</span>}
      </span>
      <span className="text-[13px] break-words text-neutral-700">{sub}</span>
    </span>
  );
}

function Amount({ value, struck = false }: { value: number; struck?: boolean }) {
  return (
    <span
      className={
        struck
          ? 'justify-self-end font-heading text-[17px] text-neutral-700 tabular-nums line-through'
          : 'justify-self-end font-heading text-[17px] tabular-nums'
      }
    >
      {formatPeso(value)}
    </span>
  );
}

/** A sale that isn't simply completed says so: voided, corrected, returned (POS-10). */
function SaleBadge({ sale }: { sale: HistorySale }) {
  const badge =
    // A voided sale says so in red under its time (Dec 6, 2026), so it has no tag.
    sale.status === 'voided' ? null : sale.status === 'corrected' ? (
      <StatusBadge tone="pending">Corrected</StatusBadge>
    ) : sale.returned === 'all' ? (
      <StatusBadge tone="pending">Returned</StatusBadge>
    ) : sale.returned === 'some' ? (
      <StatusBadge tone="pending">Part returned</StatusBadge>
    ) : sale.correction ? (
      <StatusBadge tone="pending">After correction</StatusBadge>
    ) : null;
  return badge && <span className="col-start-1">{badge}</span>;
}

/** The Owner: one day at a time (any day), and everyone or one salesperson. */
function OwnerFilters({
  day,
  today,
  onDay,
  salesperson,
  onSalesperson,
}: {
  day: string;
  today: string;
  onDay: (day: string) => void;
  salesperson: string | null;
  onSalesperson: (uid: string | null) => void;
}) {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const users = useUsers(branchId);
  // Everyone who can sell, the Admin too; the view-only Owner and Attendance can't (AUTH-06, AUTH-07).
  const staff = users.data
    .filter((user) => user.role !== 'viewer' && user.role !== 'attendance')
    .sort((a, b) => a.displayName.localeCompare(b.displayName, 'en', { sensitivity: 'base' }));
  // Round 3, set 6: the day and the person on one line.
  return (
    <div className="grid grid-cols-2 gap-[8px]">
      <DateInput
        aria-label="Day"
        value={day}
        max={today}
        onChange={(event) => event.target.value && onDay(event.target.value)}
        className={`${PICKER} w-full`}
      />
      <select
        aria-label="Salesperson"
        value={salesperson ?? ''}
        onChange={(event) => onSalesperson(event.target.value || null)}
        className={`${PICKER} w-full`}
      >
        <option value="">Everyone</option>
        {staff.map((user) => (
          <option key={user.uid} value={user.uid}>
            {user.displayName}
          </option>
        ))}
      </select>
    </div>
  );
}
