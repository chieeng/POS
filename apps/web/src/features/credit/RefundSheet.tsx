import { SheetActions } from '@/components/ui/sheet';
import { CircleCheck } from 'lucide-react';
import { useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { ReferenceField } from '@/features/sales/PaymentSheet';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import {
  balanceWords,
  describeCreditError,
  fullPayment,
  giveRefund,
  requestRefund,
  type CreditMethod,
  type CreditRefund,
  type Customer,
} from './data';

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'gcash', label: 'GCash' },
  { value: 'maya', label: 'Maya' },
] as const;

const tidy = (reference: string) => reference.replace(/\s/g, '').toUpperCase();

const describeError = (error: unknown) =>
  (error as { message?: unknown } | null)?.message === 'drawer_not_open'
    ? 'Open the drawer, or use GCash or Maya.'
    : describeCreditError(error);

/**
 * Utang money given back (CRED-03; Ritchie's decision of Dec 23, 2026): everything the store owes
 * the customer. The Owner gives it back now; staff ask the Owner. Not drawn on the canvas: it
 * follows the payment sheet.
 */
export function RefundSheet({
  customer,
  isOwner,
  onOpenChange,
  onGiven,
  onAsked,
}: {
  customer: Customer;
  isOwner: boolean;
  onOpenChange: (open: boolean) => void;
  onGiven: () => void;
  onAsked: () => void;
}) {
  const [method, setMethod] = useState<CreditMethod>('cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<CreditRefund | null>(null);
  // Kept while the sheet is open: pressing again after a lost answer gives it back once.
  const attempt = useRef<{ id: string; key: string } | null>(null);

  const owed = -customer.balance;
  const handed = fullPayment(owed, method);

  const save = async () => {
    if (isOwner && method !== 'cash' && tidy(reference) === '') {
      setError('Enter the reference of the money you sent.');
      return;
    }
    if (!isOwner && reason.trim() === '') {
      setError('Enter the reason.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      if (isOwner) {
        const key = [method, owed, tidy(reference)].join('|');
        if (attempt.current?.key !== key) attempt.current = { id: crypto.randomUUID(), key };
        setDone(
          await giveRefund({
            id: attempt.current.id,
            customerId: customer.id,
            method,
            amount: owed,
            reference,
          }),
        );
        onGiven();
      } else {
        await requestRefund(customer.id, method, reason);
        onAsked();
      }
    } catch (caught) {
      setError(describeError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !busy && onOpenChange(open)}>
      <SheetContent aria-describedby={undefined}>
        {done ? (
          <Acknowledgment refund={done} onClose={() => onOpenChange(false)} />
        ) : (
          <form
            noValidate
            className="flex flex-col gap-[14px]"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <SheetTitle>Give money back to {customer.name}</SheetTitle>
            <p className="m-0 text-[13.5px] text-neutral-700">
              {balanceWords(customer.balance)}.{' '}
              {isOwner ? 'All of it is given back now.' : 'The Owner approves it first.'}
            </p>
            <Segmented
              label="Give it back by"
              options={METHODS}
              value={method}
              onChange={(next) => {
                setMethod(next);
                setError(null);
              }}
            />
            <p className="m-0 text-[13px] text-neutral-700">
              {method === 'cash'
                ? `Hand over ${formatPeso(handed)} from today’s drawer.`
                : `Send ${formatPeso(owed)} by ${method === 'gcash' ? 'GCash' : 'Maya'}; not from the drawer.`}
            </p>
            {isOwner && method !== 'cash' && (
              <ReferenceField
                id="refund-reference"
                provider={method}
                value={reference}
                problem={null}
                onChange={setReference}
              />
            )}
            {!isOwner && (
              <div className="flex flex-col gap-[6px]">
                <Label htmlFor="refund-reason" className="text-[13px]">
                  Reason
                </Label>
                <Input
                  id="refund-reason"
                  value={reason}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => {
                    setReason(event.target.value);
                    setError(null);
                  }}
                />
              </div>
            )}
            {error && <Alert variant="danger">{error}</Alert>}
            <SheetActions>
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
              <Button
                type="submit"
                variant={isOwner ? 'money' : 'primary'}
                needsInternet
                disabled={busy}
                size="lg"
                className="w-full"
              >
                {busy ? 'Saving…' : isOwner ? 'Give money back' : 'Ask the Owner'}
              </Button>
            </SheetActions>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** The on-screen note; the store prints nothing (SRS 2). */
function Acknowledgment({ refund, onClose }: { refund: CreditRefund; onClose: () => void }) {
  return (
    <div className="flex flex-col gap-[14px]">
      <SheetTitle className="flex items-center gap-[8px]">
        <CircleCheck size={22} strokeWidth={ICON_STROKE} aria-hidden />
        Money given back
      </SheetTitle>
      <InfoList>
        <InfoRow
          label="Given back"
          big
          note={
            refund.method === 'cash'
              ? 'cash, from today’s drawer'
              : `${refund.method === 'gcash' ? 'GCash' : 'Maya'}, ref ${refund.reference ?? ''}`
          }
        >
          {formatPeso(refund.cash ?? refund.amount)}
        </InfoRow>
        <InfoRow label="Customer">{refund.customer}</InfoRow>
        <InfoRow label="Before">{balanceWords(refund.before)}</InfoRow>
        <InfoRow label="Now">
          <b>{balanceWords(refund.after)}</b>
        </InfoRow>
        <InfoRow
          label="Approved by"
          note={refund.at.toLocaleString('en-PH', {
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            timeZone: 'Asia/Manila',
          })}
        >
          {refund.by}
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
