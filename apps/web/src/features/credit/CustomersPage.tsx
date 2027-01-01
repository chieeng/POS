import { Download, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageTitle, ReloadNotice } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { OpenMore } from '@/components/ui/open-more';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import { manilaDay } from '@/features/attendance/clock';
import { download } from '@/features/catalog/export';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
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
import { UtangOff } from './UtangOff';

/**
 * Customers (SRS CRED-01, CRED-05), the canvas board "Customers": who owes what against their
 * limit, the ones near it or over 90 days marked. All roles; the Owner also gets the aging report.
 */
export function CustomersPage() {
  const on = useFeature('credit');
  if (!on) {
    return (
      <>
        <PageTitle>Customers</PageTitle>
        <UtangOff />
      </>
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
  const searching = search.trim() !== '';

  const owing = customers.data.filter((customer) => customer.balance > 0);
  const owed = owing.reduce((sum, customer) => sum + customer.balance, 0);
  const shown = customers.data
    .filter((customer) => matchesCustomer(customer, search))
    // Who owes the most first, then by name.
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle>Customers</PageTitle>
      {customers.error && <ReloadNotice>Customers need the internet</ReloadNotice>}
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
            {/* The total is everyone's, so it steps aside while a search shows only some. */}
            {customers.data.length > 0 && !searching && (
              <section
                aria-label="Owed to the store"
                className="rounded-[16px] bg-surface px-[16px] pt-[16px] shadow-[var(--shadow-md)]"
              >
                <div className="flex items-baseline justify-between gap-[10px] text-[14px] text-neutral-700">
                  <span className="font-semibold">Owed to the store</span>
                  {owing.length > 0 && (
                    <span>
                      {owing.length} {owing.length === 1 ? 'customer' : 'customers'}
                    </span>
                  )}
                </div>
                <p className="m-0 mt-[8px] pb-[16px] font-heading text-[36px] leading-none tabular-nums">
                  {formatPeso(owed)}
                </p>
                {isOwner && owing.length > 0 && <AgingReport customers={owing} />}
              </section>
            )}
            {shown.length === 0 ? (
              <p className="text-neutral-700">
                {customers.data.length === 0 ? 'No customers yet.' : 'No customers match.'}
              </p>
            ) : (
              <ul
                aria-label="Customers"
                className="m-0 flex list-none flex-col divide-y divide-divider rounded-[16px] bg-surface px-[16px] py-0"
              >
                {shown.map((customer) => (
                  <CustomerRow key={customer.id} customer={customer} />
                ))}
              </ul>
            )}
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
    </div>
  );
}

/** The one thing to know about a customer beside the amount, or nothing. */
function CustomerStatus({ customer }: { customer: Customer }) {
  const { balance, creditLimit, aging } = customer;
  if (balance < 0) return <span className="text-[12.5px] text-neutral-700">Store owes</span>;
  if (aging.over > 0) return <StatusBadge tone="danger">Over 90 days</StatusBadge>;
  if (balance > creditLimit) return <StatusBadge tone="danger">Over the limit</StatusBadge>;
  if (balance > 0 && balance >= creditLimit * 0.9) {
    return <StatusBadge tone="pending">Near the limit</StatusBadge>;
  }
  return null;
}

function CustomerRow({ customer }: { customer: Customer }) {
  const { balance, creditLimit, active } = customer;
  return (
    <li>
      <Link
        to={`/customers/${customer.id}`}
        className="flex min-h-[64px] items-center gap-[10px] py-[10px] text-text no-underline"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">
            {customer.name}
          </span>
          <span className="text-[12.5px] text-neutral-700">
            {active ? `Limit ${formatPeso(creditLimit)}` : 'No new utang'}
          </span>
        </span>
        <span className="flex flex-col items-end gap-[3px]">
          {balance === 0 ? (
            <span className="text-[14px] whitespace-nowrap text-neutral-700">Owes nothing</span>
          ) : (
            <span className="font-heading text-[17px] whitespace-nowrap tabular-nums">
              {formatPeso(Math.abs(balance))}
            </span>
          )}
          <CustomerStatus customer={customer} />
        </span>
        <RowArrow className="text-neutral-700" />
      </Link>
    </li>
  );
}

/** CRED-05, for the Owner: what is owed by age, all together here and per customer in the CSV. */
function AgingReport({ customers }: { customers: Customer[] }) {
  const total = totalAging(customers);
  const today = manilaDay(new Date());
  return (
    <OpenMore title="How old the utang is" className="border-t border-b-0">
      <dl className="m-0 flex flex-col divide-y divide-divider text-[14.5px] tabular-nums">
        {AGING_LABELS.filter(({ key }) => total[key] > 0).map(({ key, label }) => {
          const who = customers.filter((customer) => customer.aging[key] > 0).length;
          return (
            <div key={key} className="flex min-h-[44px] items-center justify-between gap-[12px]">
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
      <p className="m-0 text-[12.5px] text-neutral-700">Payments cover the oldest first.</p>
      <Button
        variant="secondary"
        size="md"
        onClick={() => download(`utang-aging-${today}.csv`, agingCsv(customers, today))}
      >
        <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
        Download for Excel
      </Button>
    </OpenMore>
  );
}
