import { CircleCheck } from 'lucide-react';
import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { parsePeso } from '@/features/drawer/data';
import { PesoInput } from '@/features/drawer/PesoInput';
import { AccountPicker, ReferenceField } from '@/features/sales/PaymentSheet';
import { useCheckoutSettings } from '@/features/sales/useCheckoutSettings';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import {
  balanceWords,
  describeCreditError,
  fullPayment,
  recordPayment,
  type CreditMethod,
  type CreditPayment,
  type Customer,
} from './data';

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'gcash', label: 'GCash' },
  { value: 'maya', label: 'Maya' },
] as const;

const tidy = (reference: string) => reference.replace(/\s/g, '').toUpperCase();

/**
 * CRED-03: a payment on a customer's utang, then the acknowledgment to show them. Not drawn on
 * the canvas: it follows the drawn payment sheet and slip.
 */
export function PaySheet({
  customer,
  onOpenChange,
  onPaid,
}: {
  customer: Customer;
  onOpenChange: (open: boolean) => void;
  onPaid: () => void;
}) {
  const settings = useCheckoutSettings();
  const [method, setMethod] = useState<CreditMethod>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<CreditPayment | null>(null);
  // Kept while the sheet is open: pressing again after a lost answer takes the payment once.
  const attempt = useRef<{ id: string; key: string } | null>(null);

  const accounts = settings.accounts.filter((account) => account.provider === method);
  const full = fullPayment(customer.balance, method);

  const save = async () => {
    const pesos = parsePeso(amount);
    if (pesos === null || pesos <= 0) {
      setError('Enter the amount the customer pays.');
      return;
    }
    if (pesos > Math.max(full, customer.balance)) {
      setError(`That is more than the customer owes (${formatPeso(customer.balance)}).`);
      return;
    }
    if (method === 'cash' && !Number.isInteger(pesos)) {
      setError(describeCreditError({ message: 'whole_pesos' }));
      return;
    }
    if (method !== 'cash' && tidy(reference) === '') {
      setError('Enter the reference number from the customer’s screen.');
      return;
    }
    const account = accountId ?? (accounts.length === 1 ? (accounts[0]?.id ?? null) : null);
    if (method !== 'cash' && accounts.length > 1 && !account) {
      setError('Choose which account the customer paid.');
      return;
    }
    setError(null);
    setBusy(true);
    const key = [method, pesos, tidy(reference), account].join('|');
    if (attempt.current?.key !== key) attempt.current = { id: crypto.randomUUID(), key };
    try {
      const payment = await recordPayment({
        id: attempt.current.id,
        customerId: customer.id,
        method,
        amount: pesos,
        reference,
        accountId: account,
      });
      setDone(payment);
      onPaid();
    } catch (caught) {
      setError(describeCreditError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !busy && onOpenChange(open)}>
      <SheetContent aria-describedby={undefined}>
        {done ? (
          <Acknowledgment payment={done} onClose={() => onOpenChange(false)} />
        ) : (
          <form
            noValidate
            className="flex flex-col gap-[14px]"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <SheetTitle>Payment from {customer.name}</SheetTitle>
            <p className="m-0 text-[13.5px] text-neutral-700">{balanceWords(customer.balance)}</p>
            <Segmented
              label="Payment method"
              options={METHODS}
              value={method}
              onChange={(next) => {
                setMethod(next);
                setAccountId(null);
                setError(null);
              }}
            />
            <div className="flex flex-col gap-[6px]">
              <Label htmlFor="credit-amount" className="text-[13px]">
                Amount
              </Label>
              <PesoInput
                id="credit-amount"
                size="md"
                placeholder="0.00"
                value={amount}
                onChange={(event) => {
                  setAmount(event.target.value);
                  setError(null);
                }}
              />
            </div>
            {full > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="md"
                className="self-start"
                onClick={() => {
                  setAmount(full.toFixed(2));
                  setError(null);
                }}
              >
                All of it · {formatPeso(full)}
              </Button>
            )}
            {method !== 'cash' && (
              <>
                <AccountPicker
                  provider={method}
                  accounts={accounts}
                  value={accountId}
                  onChange={setAccountId}
                />
                <ReferenceField
                  id="credit-reference"
                  provider={method}
                  value={reference}
                  problem={null}
                  onChange={setReference}
                />
              </>
            )}
            <p className="m-0 text-[13px] text-neutral-700">
              {method === 'cash' ? 'Goes into today’s drawer.' : 'Not in the drawer.'}
            </p>
            {error && <Alert variant="danger">{error}</Alert>}
            <Button
              type="submit"
              variant="money"
              needsInternet
              disabled={busy}
              className="min-h-[58px] w-full text-[18px]"
            >
              {busy ? 'Saving…' : 'Record payment'}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The on-screen acknowledgment; the store prints nothing (SRS 2). */
function Acknowledgment({ payment, onClose }: { payment: CreditPayment; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-[14px]">
      <SheetTitle className="flex items-center gap-[8px]">
        <CircleCheck size={22} strokeWidth={ICON_STROKE} aria-hidden />
        Payment received
      </SheetTitle>
      <InfoList>
        <InfoRow
          label="Paid"
          big
          note={
            payment.method === 'cash'
              ? 'cash'
              : `${payment.method === 'gcash' ? 'GCash' : 'Maya'}, ref ${payment.reference ?? ''}`
          }
        >
          {formatPeso(payment.cash ?? payment.paid)}
        </InfoRow>
        <InfoRow label="Customer">{payment.customer}</InfoRow>
        <InfoRow label="Before">{balanceWords(payment.before)}</InfoRow>
        <InfoRow label="Now">
          <b>{balanceWords(payment.after)}</b>
        </InfoRow>
        <InfoRow
          label="Taken by"
          note={payment.at.toLocaleString('en-PH', {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            timeZone: 'Asia/Manila',
          })}
        >
          {payment.by}
        </InfoRow>
      </InfoList>
      <p className="m-0 text-center text-[12px] font-bold tracking-[0.04em] text-neutral-700 uppercase">
        This is not an official receipt
      </p>
      <Button size="lg" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}
