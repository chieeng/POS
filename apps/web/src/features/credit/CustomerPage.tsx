import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { shortDate } from '@/lib/short-date';
import { Button } from '@/components/ui/button';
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
  refund: 'Money given back',
};

/** The canvas board "Customers", the ledger view (CRED-03, CRED-04). */
export function CustomerPage() {
  const on = useFeature('credit');
  const { customerId = '' } = useParams();
  return on ? (
    <Detail key={customerId} id={customerId} />
  ) : (
    <div className="flex flex-col gap-[12px] p-[16px]">
      <PageTitle>Customers</PageTitle>
      <p className="text-neutral-700">
        Utang is off. The Owner turns it on in Settings &gt; Features.
      </p>
    </div>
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
  const limit = customer
    ? customer.active
      ? limitWords(customer)
      : 'Switched off for new utang'
    : null;
  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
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
          {(contact || isOwner) && (
            <div className="flex items-center gap-[10px]">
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
            aria-label="Balance"
            className="flex flex-col gap-[8px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
          >
            <span className="text-[14px] font-semibold text-neutral-700">
              {customer.balance < 0 ? 'The store owes them' : 'Owes the store'}
            </span>
            <span className="font-heading text-[36px] leading-none tabular-nums">
              {formatPeso(Math.abs(customer.balance))}
            </span>
            {customer.balance >= 0 && <LimitBar customer={customer} />}
            {customer.balance > 0 && buckets.length === 1 && (
              <span className="text-[13px] text-neutral-700">All of it {buckets[0]?.label}</span>
            )}
            {limit && <span className="text-[13px] text-neutral-700">{limit}</span>}
            {customer.balance > 0 && buckets.length > 1 && (
              <dl
                aria-label="How old it is"
                className="m-0 mt-[4px] grid auto-cols-fr grid-flow-col gap-[6px] text-center text-[12.5px]"
              >
                {buckets.map(({ key, short }) => (
                  <div
                    key={key}
                    className={cn(
                      'flex flex-col-reverse rounded-[8px] px-[2px] py-[6px]',
                      key === 'over' && customer.aging.over > 0
                        ? 'bg-danger-bg text-danger-fg'
                        : 'bg-neutral-200',
                    )}
                  >
                    <dt>{short}</dt>
                    <dd className="m-0 text-[14px] font-bold tabular-nums">
                      {formatPeso(customer.aging[key])}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          {customer.balance > 0 && (
            <Button
              variant="money"
              needsInternet
              className="min-h-[58px] w-full text-[18px]"
              onClick={() => setSheet('pay')}
            >
              Record a payment
            </Button>
          )}

          {customer.balance < 0 &&
            (refundPending ? (
              <p role="status" className="m-0 text-[14px] text-neutral-700">
                Waiting for the Owner to give {formatPeso(refundPending.amount)} back by{' '}
                {METHODS[refundPending.method]}.
              </p>
            ) : (
              <Button
                variant={isOwner ? 'money' : 'primary'}
                needsInternet
                size="lg"
                className="w-full"
                onClick={() => setSheet('refund')}
              >
                Give money back · {formatPeso(-customer.balance)}
              </Button>
            ))}

          <section aria-labelledby="ledger-heading" className="flex flex-col">
            <h2 id="ledger-heading" className="m-0 py-[6px] font-body text-[15px] font-bold">
              Ledger
            </h2>
            {entries.length === 0 ? (
              <p className="m-0 text-[14px] text-neutral-700">No utang yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col p-0">
                {entries.map((entry) => (
                  <Entry key={entry.seq} entry={entry} />
                ))}
              </ul>
            )}
            {hasMore && (
              <Button
                variant="secondary"
                needsInternet
                className="mt-[10px]"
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
                setNotice('Request sent. The Owner will decide.');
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

function Entry({ entry }: { entry: LedgerEntry }) {
  const label =
    entry.type === 'payment' || entry.type === 'refund'
      ? `${LABELS[entry.type]} · ${METHODS[entry.method ?? 'cash']}`
      : LABELS[entry.type];
  return (
    <li className="flex items-start gap-[10px] border-b border-divider py-[10px] text-[14px] tabular-nums last:border-b-0">
      <span className="flex min-w-0 flex-1 flex-col">
        {entry.saleId ? (
          <Link
            to={`/sales/${entry.saleId}`}
            aria-label={`${label}, ${entry.receiptNo ?? ''}`}
            className="self-start font-semibold text-text underline decoration-1 underline-offset-[3px]"
          >
            {label}
          </Link>
        ) : (
          <span className="font-semibold">{label}</span>
        )}
        <span className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">
          {[
            dayText(entry.at),
            entry.receiptNo && `No. ${entry.receiptNo.split('-').slice(-2).join('-')}`,
            entry.reference && `ref ${entry.reference}`,
            entry.accountLabel,
            entry.type === 'refund' ? `approved by ${entry.by}` : entry.by,
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="flex flex-col items-end whitespace-nowrap">
        <b>
          {entry.amount < 0 ? '−' : '+'}
          {formatPeso(Math.abs(entry.amount))}
        </b>
        <span className="text-[12.5px] text-neutral-700">
          Balance {entry.balanceAfter < 0 ? '−' : ''}
          {formatPeso(Math.abs(entry.balanceAfter))}
        </span>
      </span>
    </li>
  );
}
