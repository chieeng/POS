import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/features/catalog/helpers';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import { CustomerSheet } from './CustomerSheet';
import {
  balanceWords,
  describeCreditError,
  overBy,
  requestOverLimit,
  roomLeft,
  utangAllowed,
  type Customer,
} from './data';

/** The customer picker, for checkout and for correcting a sale. */
export function CustomerSelect({
  id,
  customers,
  value,
  onChange,
}: {
  id: string;
  customers: Customer[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <select
      id={id}
      className={`${selectClass} min-h-[48px] w-full bg-surface text-[15px]`}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value="">Choose the customer</option>
      {customers
        .filter((customer) => customer.active || customer.id === value)
        .map((customer) => (
          <option key={customer.id} value={customer.id}>
            {customer.name}
          </option>
        ))}
    </select>
  );
}

/**
 * The utang part of a payment (POS-04): whose it is, what they owe, and, over the limit, the
 * request to the Owner. The sale is completed after the Owner approves.
 */
export function UtangPart({
  customers,
  loading,
  failed,
  customerId,
  onCustomer,
  amount,
  total,
  reload,
}: {
  customers: Customer[];
  loading: boolean;
  failed: boolean;
  customerId: string;
  onCustomer: (id: string) => void;
  amount: number;
  total: number;
  reload: () => Promise<void>;
}) {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const [adding, setAdding] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const customer = customers.find((each) => each.id === customerId);
  const over = customer && amount > 0 ? overBy(customer, amount) : 0;
  const allowed = customer ? utangAllowed(customer, amount, isOwner) : false;

  const ask = async () => {
    if (!customer) return;
    if (!reason.trim()) {
      setError('Say why the Owner should allow it.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await requestOverLimit(customer.id, amount, total, reason);
      setReason('');
    } catch (caught) {
      setError(describeCreditError(caught));
    } finally {
      await reload();
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-[10px]">
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="pay-customer" className="text-[13px]">
          Whose utang
        </Label>
        <div className="flex gap-[8px]">
          <div className="min-w-0 flex-1">
            <CustomerSelect
              id="pay-customer"
              customers={customers}
              value={customerId}
              onChange={(id) => {
                setError(null);
                onCustomer(id);
              }}
            />
          </div>
          <Button
            variant="secondary"
            size="md"
            needsInternet
            aria-label="New customer"
            onClick={() => setAdding(true)}
          >
            New
          </Button>
        </div>
      </div>
      {loading && <p className="m-0 text-[13.5px] text-neutral-700">Loading customers…</p>}
      {failed && (
        <Alert variant="danger">Customers need the internet. Connect and try again.</Alert>
      )}
      {customer && (
        <p className="m-0 text-[13.5px] text-neutral-700">
          {balanceWords(customer.balance)} ·{' '}
          {overBy(customer, 0) > 0
            ? `over the ${formatPeso(customer.creditLimit)} limit`
            : `${formatPeso(roomLeft(customer))} left of the ${formatPeso(customer.creditLimit)} limit`}
        </p>
      )}
      {over > 0 && isOwner && (
        <Alert variant="warn">
          This goes {formatPeso(over)} over the limit. As the Owner you can still complete it.
        </Alert>
      )}
      {over > 0 && !isOwner && allowed && (
        <Alert variant="info">
          The Owner approved up to {formatPeso(customer?.approved ?? 0)}. Complete the sale.
        </Alert>
      )}
      {over > 0 && !allowed && customer?.pending && (
        <Alert
          variant="warn"
          action={
            <Button variant="secondary" size="md" needsInternet onClick={() => void reload()}>
              Check again
            </Button>
          }
        >
          Waiting for the Owner to allow this. Keep the items here until then.
        </Alert>
      )}
      {over > 0 && !allowed && !customer?.pending && (
        <div className="flex flex-col gap-[10px] rounded-[14px] bg-neutral-200 px-[14px] py-[12px]">
          <p className="m-0 text-[14px] font-semibold">
            {formatPeso(over)} over the limit. Only the Owner can allow it.
          </p>
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="over-reason" className="text-[13px]">
              Why should they allow it?
            </Label>
            <Input
              id="over-reason"
              value={reason}
              maxLength={200}
              autoComplete="off"
              className="bg-surface"
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <Button size="md" needsInternet disabled={busy} onClick={() => void ask()}>
            {busy ? 'Sending…' : `Ask the Owner for ${formatPeso(amount)}`}
          </Button>
        </div>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      {adding && (
        <CustomerSheet
          onOpenChange={setAdding}
          onSaved={(id) => {
            setAdding(false);
            void reload().then(() => onCustomer(id));
          }}
        />
      )}
    </div>
  );
}
