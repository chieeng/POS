import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { shortDate } from '@/lib/short-date';
import { Button } from '@/components/ui/button';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { CustomerSheet } from './CustomerSheet';
import {
  AGING_LABELS,
  describeCreditError,
  fetchCustomer,
  limitWords,
  type Customer,
  type LedgerEntry,
  type RefundPending,
} from './data';
import { LimitBar } from './LimitBar';
import { PaySheet } from './PaySheet';
import { RefundSheet } from './RefundSheet';
import { UtangOff } from './UtangOff';

const METHODS = { cash: 'cash', gcash: 'GCash', maya: 'Maya' } as const;

/** "Dec 18", with the year only when it isn't this year. */
const dayText = (at: Date) =>
  shortDate(at.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }));

const LABELS: Record<LedgerEntry['type'], string> = {
  charge: 'Utang',
  payment: 'Payment',
  void: 'Sale voided',
  return: 'Items returned',
  correction: 'Sale corrected',
  refund: 'Money back',
};

/** The canvas board "Customers", the ledger view (CRED-03, CRED-04). */
export function CustomerPage() {
  const on = useFeature('credit');
  const { customerId = '' } = useParams();
  return on ? (
    <Detail key={customerId} id={customerId} />
  ) : (
    <>
      <PageTitle>Customers</PageTitle>
      <UtangOff />
    </>
  );
}

function Detail({ id }: { id: string }) {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'pay' | 'edit' | 'refund' | null>(null);
  const [refundPending, setRefundPending] = useState<RefundPending | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "Customer added." brought from the list, shown once in the green line.
  const location = useLocation();
  const brought = (location.state as { done?: string } | null)?.done ?? null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (brought && shownFor !== location.key) {
    setShownFor(location.key);
    setNotice(brought);
  }

  const load = useCallback(
    () =>
      fetchCustomer(id).then(
        (found) => {
          setCustomer(found.customer);
          setEntries(found.entries);
          setHasMore(found.hasMore);
          setRefundPending(found.refundPending);
          setProblem(null);
        },
        (error: unknown) => setProblem(describeCreditError(error)),
      ),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const older = () =>
    fetchCustomer(id, entries.at(-1)?.seq ?? null).then(
      (found) => {
        setEntries((all) => [...all, ...found.entries]);
        setHasMore(found.hasMore);
        setProblem(null);
      },
      (error: unknown) => setProblem(describeCreditError(error)),
    );

  const contact = [customer?.phone, customer?.address].filter(Boolean).join(' · ');
  const buckets = customer ? AGING_LABELS.filter(({ key }) => customer.aging[key] > 0) : [];
  // Only today's utang needs no word about its age.
  const old = buckets.some(({ key }) => key !== 'd30');
  const limit = !customer?.active
    ? null
    : customer.balance === 0
      ? `Limit ${formatPeso(customer.creditLimit)}`
      : limitWords(customer);
  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle backTo="/customers" backLabel="Back to customers">
        {customer?.name ?? 'Customer'}
      </PageTitle>
      {problem && <PageNotice variant="danger">{problem}</PageNotice>}
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      {!customer ? (
        !problem && (
          <p role="status" className="text-neutral-700">
            Loading…
          </p>
        )
      ) : (
        <>
          <section
            aria-label="Balance"
            className="flex flex-col gap-[8px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
          >
            <span className="text-[14px] font-semibold text-neutral-700">
              {customer.balance < 0 ? 'The store owes them' : 'Owes the store'}
            </span>
            <span className="font-heading text-[36px] leading-none tabular-nums">
              {formatPeso(Math.abs(customer.balance))}
            </span>
            {customer.balance > 0 && <LimitBar customer={customer} />}
            {limit && <span className="text-[13px] text-neutral-700">{limit}</span>}
            {!customer.active && (
              <StatusBadge tone="warn" className="self-start">
                No new utang
              </StatusBadge>
            )}
            {customer.balance > 0 && old && (
              <dl
                aria-label="How old it is"
                className="m-0 flex flex-col divide-y divide-divider text-[14px] tabular-nums"
              >
                {buckets.map(({ key, label }) => (
                  <div
                    key={key}
                    className={cn(
                      'flex items-baseline justify-between gap-[12px] py-[8px]',
                      key === 'over' && 'text-danger-fg',
                    )}
                  >
                    <dt>{label}</dt>
                    <dd className="m-0 font-bold">{formatPeso(customer.aging[key])}</dd>
                  </div>
                ))}
              </dl>
            )}
            {customer.balance > 0 && (
              <Button
                variant="money"
                size="lg"
                needsInternet
                className="mt-[8px]"
                onClick={() => setSheet('pay')}
              >
                Record a payment
              </Button>
            )}
            {customer.balance < 0 &&
              (refundPending ? (
                <div role="status" className="flex flex-col items-start gap-[6px]">
                  <StatusBadge tone="pending">Waiting for the Admin</StatusBadge>
                  <span className="text-[13px] text-neutral-700">
                    {formatPeso(refundPending.amount)} back by {METHODS[refundPending.method]}
                  </span>
                </div>
              ) : (
                <Button
                  variant={isOwner ? 'money' : 'primary'}
                  needsInternet
                  size="lg"
                  className="mt-[8px]"
                  onClick={() => setSheet('refund')}
                >
                  Give money back
                </Button>
              ))}
          </section>

          {(contact || isOwner) && (
            <div className="flex min-h-[60px] items-center gap-[10px] rounded-[16px] bg-surface px-[16px] py-[8px]">
              <span className="min-w-0 flex-1 text-[14px] [overflow-wrap:anywhere] text-neutral-700">
                {contact || 'No phone or address'}
              </span>
              {isOwner && (
                <Button variant="secondary" size="md" onClick={() => setSheet('edit')}>
                  Edit
                </Button>
              )}
            </div>
          )}

          <section
            aria-labelledby="ledger-heading"
            className="flex flex-col rounded-[16px] bg-surface px-[16px] pt-[14px] pb-[4px]"
          >
            <h2 id="ledger-heading" className="m-0 font-body text-[16px] font-bold">
              History
            </h2>
            {entries.length === 0 ? (
              <p className="m-0 py-[10px] text-[14px] text-neutral-700">No utang yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col divide-y divide-divider p-0">
                {entries.map((entry) => (
                  <Entry key={entry.seq} entry={entry} />
                ))}
              </ul>
            )}
            {hasMore && (
              <Button
                variant="secondary"
                size="md"
                needsInternet
                className="mt-[4px] mb-[12px]"
                onClick={() => void older()}
              >
                Show older
              </Button>
            )}
          </section>

          {sheet === 'pay' && (
            <PaySheet
              customer={customer}
              onOpenChange={(open) => !open && setSheet(null)}
              onPaid={() => void load()}
            />
          )}
          {sheet === 'refund' && (
            <RefundSheet
              customer={customer}
              isOwner={isOwner}
              onOpenChange={(open) => !open && setSheet(null)}
              onGiven={() => void load()}
              onAsked={() => {
                setSheet(null);
                setNotice('Request sent. The Admin will decide.');
                void load();
              }}
            />
          )}
          {sheet === 'edit' && (
            <CustomerSheet
              customer={customer}
              onOpenChange={(open) => !open && setSheet(null)}
              onSaved={() => {
                setSheet(null);
                setNotice('Customer saved.');
                void load();
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

const ENTRY = 'flex min-h-[60px] items-center gap-[10px] py-[10px] text-[14px] tabular-nums';

function Entry({ entry }: { entry: LedgerEntry }) {
  const label =
    entry.type === 'payment' || entry.type === 'refund'
      ? `${LABELS[entry.type]} · ${METHODS[entry.method ?? 'cash']}`
      : LABELS[entry.type];
  // The sale itself, one tap away, says who made it; every other line says it here.
  const by = entry.saleId ? null : entry.type === 'refund' ? `Approved by ${entry.by}` : entry.by;
  const receipt = entry.receiptNo && `No. ${entry.receiptNo.split('-').slice(-2).join('-')}`;
  const lines = [
    // A name after the day fits one line; after a receipt number or "Approved by" it would not.
    [dayText(entry.at), receipt || (entry.type !== 'refund' && by)],
    [(receipt || entry.type === 'refund') && by],
    [entry.reference && `Ref ${entry.reference}`, entry.accountLabel],
  ]
    .map((parts) => parts.filter(Boolean).join(' · '))
    .filter(Boolean);
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{label}</span>
        {lines.map((words) => (
          <span key={words} className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">
            {words}
          </span>
        ))}
      </span>
      <span className="flex flex-col items-end whitespace-nowrap">
        <b className="text-[15px]">
          {entry.amount < 0 ? '−' : '+'}
          {formatPeso(Math.abs(entry.amount))}
        </b>
        <span className="text-[12.5px] text-neutral-700">
          Balance {entry.balanceAfter < 0 ? '−' : ''}
          {formatPeso(Math.abs(entry.balanceAfter))}
        </span>
      </span>
    </>
  );
  return (
    <li>
      {entry.saleId ? (
        <Link
          to={`/sales/${entry.saleId}`}
          aria-label={`${label}, ${entry.receiptNo ?? ''}`}
          className={cn(ENTRY, 'text-text no-underline')}
        >
          {body}
          <RowArrow className="text-neutral-700" />
        </Link>
      ) : (
        // The arrow's space stays empty, so all amounts end on one line.
        <div className={cn(ENTRY, 'pr-[22px]')}>{body}</div>
      )}
    </li>
  );
}
