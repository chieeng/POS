import { Download, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { manilaDay } from '@/features/attendance/clock';
import { download } from '@/features/catalog/export';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { CustomerSheet } from './CustomerSheet';
import {
  AGING_LABELS,
  agingCsv,
  matchesCustomer,
  totalAging,
  useCustomers,
  type Customer,
} from './data';
import { LimitBar } from './LimitBar';

/**
 * Customers (SRS CRED-01, CRED-05), the canvas board "Customers": who owes what against their
 * limit, the ones near it or over 90 days marked. All roles; the Owner also gets the aging report.
 */
export function CustomersPage() {
  const on = useFeature('credit');
  if (!on) {
    return (
      <main className="flex flex-col gap-[12px] p-[16px]">
        <PageTitle>Customers</PageTitle>
        <p className="text-neutral-700">
          Utang is off. The Owner turns it on in Settings &gt; Features.
        </p>
      </main>
    );
  }
  return <Customers />;
}

function Customers() {
  const navigate = useNavigate();
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const customers = useCustomers();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);

  const owing = customers.data.filter((customer) => customer.balance > 0);
  const owed = owing.reduce((sum, customer) => sum + customer.balance, 0);
  const shown = customers.data
    .filter((customer) => matchesCustomer(customer, search))
    // Who owes the most first, then by name.
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[12px] px-[16px] pt-[14px] pb-[24px]">
      <PageTitle>Customers</PageTitle>
      {customers.error && (
        <PageNotice variant="danger">
          Customers need the internet. Connect and open this page again.
        </PageNotice>
      )}
      <div className="flex items-center gap-[8px]">
        <label className="relative block min-w-0 flex-1">
          <Search
            size={18}
            strokeWidth={ICON_STROKE}
            className="absolute top-1/2 left-[14px] -translate-y-1/2 text-neutral-700"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search name or phone"
            placeholder="Search name or phone"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-[42px]"
          />
        </label>
        {/* The same round "+" as on Products, beside the search. */}
        <Button
          size="icon"
          needsInternet
          aria-label="Add customer"
          className="size-[44px] flex-none rounded-full"
          onClick={() => setAdding(true)}
        >
          <Plus size={20} strokeWidth={ICON_STROKE} aria-hidden />
        </Button>
      </div>
      {customers.loading ? (
        <p role="status" className="text-neutral-700">
          Loading…
        </p>
      ) : (
        !customers.error && (
          <>
            {customers.data.length > 0 && (
              <p className="m-0 text-[13px] text-neutral-700">
                {owing.length === 0
                  ? 'Nobody owes the store.'
                  : `${owing.length} ${owing.length === 1 ? 'owes' : 'owe'} the store · ${formatPeso(owed)} in total`}
              </p>
            )}
            {shown.length === 0 ? (
              <p className="text-neutral-700">
                {customers.data.length === 0 ? 'No customers yet.' : 'No customers match.'}
              </p>
            ) : (
              <ul aria-label="Customers" className="m-0 flex list-none flex-col p-0">
                {shown.map((customer) => (
                  <CustomerRow key={customer.id} customer={customer} />
                ))}
              </ul>
            )}
            {isOwner && owing.length > 0 && <AgingReport customers={owing} />}
          </>
        )
      )}
      {adding && (
        <CustomerSheet
          onOpenChange={setAdding}
          initialName={/\d/.test(search) ? '' : search.trim()}
          onSaved={(id) =>
            void navigate(`/customers/${id}`, { state: { done: 'Customer added.' } })
          }
        />
      )}
    </main>
  );
}

function CustomerRow({ customer }: { customer: Customer }) {
  const { balance, creditLimit, aging, active } = customer;
  return (
    <li>
      <Link
        to={`/customers/${customer.id}`}
        className="flex min-h-[64px] items-center gap-[12px] border-b border-divider py-[10px] text-text no-underline"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-[5px]">
          <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">
            {customer.name}
          </span>
          {/* Nothing owed: no empty bar, just the limit. */}
          {balance > 0 && <LimitBar customer={customer} className="w-[140px]" />}
          <span className="text-[12.5px] text-neutral-700">
            {!active
              ? 'Switched off for new utang'
              : balance > 0
                ? `of ${formatPeso(creditLimit)} limit`
                : `Limit ${formatPeso(creditLimit)}`}
          </span>
        </span>
        <span className="flex flex-col items-end gap-[3px]">
          <span
            className={cn(
              'font-heading text-[17px] whitespace-nowrap tabular-nums',
              balance <= 0 && 'text-neutral-700',
            )}
          >
            {balance < 0 ? `−${formatPeso(-balance)}` : formatPeso(balance)}
          </span>
          {aging.over > 0 ? (
            <StatusBadge tone="danger">Over 90 days</StatusBadge>
          ) : balance > creditLimit ? (
            <StatusBadge tone="danger">Over the limit</StatusBadge>
          ) : balance > 0 && balance >= creditLimit * 0.9 ? (
            <StatusBadge tone="pending">Near the limit</StatusBadge>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** CRED-05, for the Owner: what is owed by age, all together here and per customer in the CSV. */
function AgingReport({ customers }: { customers: Customer[] }) {
  const total = totalAging(customers);
  const today = manilaDay(new Date());
  return (
    <section
      aria-labelledby="aging-heading"
      className="mt-[6px] flex flex-col gap-[8px] rounded-[16px] bg-surface px-[16px] py-[14px]"
    >
      <div className="flex items-center gap-[10px]">
        <h2 id="aging-heading" className="m-0 flex-1 font-body text-[15px] font-bold">
          How old the utang is
        </h2>
        <Button
          variant="secondary"
          size="md"
          onClick={() => download(`utang-aging-${today}.csv`, agingCsv(customers, today))}
        >
          <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
          CSV
        </Button>
      </div>
      <dl className="m-0 flex flex-col text-[14.5px] tabular-nums">
        {AGING_LABELS.map(({ key, label }) => {
          const who = customers.filter((customer) => customer.aging[key] > 0).length;
          return (
            <div
              key={key}
              className="flex min-h-[40px] items-center justify-between gap-[12px] border-t border-divider"
            >
              <dt>
                {label}
                {who > 0 && (
                  <span className="text-[12.5px] text-neutral-700">
                    {' '}
                    · {who} {who === 1 ? 'customer' : 'customers'}
                  </span>
                )}
              </dt>
              <dd className="m-0 font-semibold">{formatPeso(total[key])}</dd>
            </div>
          );
        })}
      </dl>
      <p className="m-0 text-[12.5px] text-neutral-700">
        Counted from the day of each sale. Payments cover the oldest first.
      </p>
    </section>
  );
}
