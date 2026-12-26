import { SheetActions } from '@/components/ui/sheet';
import { DoneNotice } from '@/components/page-chrome';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
  describeApprovalError,
  useApprovalRequests,
  withdrawRequest,
} from '@/features/approvals/data';
import type { Product } from '@/features/catalog/data';
import { selectClass } from '@/features/catalog/helpers';
import {
  MAX_QTY,
  minQty,
  parseQty,
  qtyInputMode,
  qtyRule,
  qtyWithUnit,
  signedQty,
} from '@/lib/quantity';
import {
  ADJUSTMENT_LABELS,
  adjustStock,
  adjustmentFits,
  ADJUSTMENTS_BY_DIRECTION,
  describeStockError,
  requestStockAdjustment,
  type AdjustmentType,
  type Direction,
} from './data';

/**
 * INV-04 on a product's page: the Owner adjusts stock directly; Special Sales asks the Owner.
 * First the direction, then why: adding is Found or Other; taking out is Damage, Loss, Expiry,
 * Store use (items taken for the store's or owner's own use) or Other. With a quantity (whole, or up to 3 decimals in kg or L) and a reason. Stock never
 * goes below zero.
 */
export function AdjustStockPanel({ product, isOwner }: { product: Product; isOwner: boolean }) {
  const requests = useApprovalRequests(20);
  const pending = isOwner
    ? undefined
    : requests.data.find(
        (request) =>
          request.type === 'stock_adjustment' &&
          request.productId === product.id &&
          request.status === 'pending',
      );

  const [open, setOpen] = useState(false);
  // The owner's decision of Dec 20, 2026: the direction first, then only the reasons that fit,
  // and no reason chosen in advance, so "Damage" is never saved by accident.
  const [type, setType] = useState<AdjustmentType | ''>('');
  const [direction, setDirection] = useState<Direction>('out');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setType('');
    setDirection('out');
    setQty('');
    setReason('');
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const amount = parseQty(qty, product.unit);
    if (amount === null || amount < minQty(product.unit) || amount > MAX_QTY) {
      const rule = qtyRule(product.unit);
      setError(rule.charAt(0).toUpperCase() + rule.slice(1));
      return;
    }
    if (!type) {
      setError('Choose why.');
      return;
    }
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    const signed = direction === 'out' ? -amount : amount;
    setBusy(true);
    try {
      if (isOwner) {
        await adjustStock(product.id, type, signed, reason.trim());
        setNotice(`Stock adjusted: ${signedQty(signed)} ${product.unit}.`);
      } else {
        await requestStockAdjustment(product.id, type, signed, reason.trim());
        setNotice('Request sent. The Owner will decide.');
      }
      setOpen(false);
      reset();
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message === 'request_pending'
          ? describeApprovalError(caught)
          : describeStockError(caught, () => product.name),
      );
    } finally {
      setBusy(false);
    }
  };

  // The result line belongs to this panel, not to one of its views: when the request's live row
  // swaps the button for the waiting block, "Request sent" stays its full time (Hand-off's test
  // of #237, Dec 22, 2026).
  const doneLine = notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>;

  if (pending) {
    const signed = Number(pending.after.qty);
    return (
      <>
        {doneLine}
        <section
          aria-label="Your adjustment request"
          className="flex flex-col gap-[8px] rounded-[12px] bg-surface px-[16px] py-[14px] md:px-[22px]"
        >
          <p className="text-[15px]">
            <b>Your adjustment request is waiting for the Owner:</b>{' '}
            {ADJUSTMENT_LABELS[pending.after.type as AdjustmentType] ?? String(pending.after.type)}{' '}
            {signedQty(signed)} {product.unit}.
          </p>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap items-center gap-[12px]">
            <Button
              needsInternet
              variant="secondary"
              className="min-h-[44px] px-[18px]"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await withdrawRequest(pending.id);
                } catch (caught) {
                  setError(describeApprovalError(caught));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Withdraw
            </Button>
            <Link to="/requests" className="text-[14px]">
              All my requests
            </Link>
          </div>
        </section>
      </>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-[6px]">
        {doneLine}
        <Button
          needsInternet
          variant="secondary"
          className="min-h-[46px] w-full px-[14px]"
          onClick={() => {
            setNotice(null);
            reset();
            setOpen(true);
          }}
        >
          {isOwner ? 'Adjust stock' : 'Ask to adjust stock'}
        </Button>
      </div>
      {/* The owner's request of Dec 20, 2026 (point 3): a bottom sheet over the page, which
          keeps its shape; closing returns to the same place. */}
      <Sheet
        open={open}
        onOpenChange={(next) => {
          if (!busy) setOpen(next);
        }}
      >
        <SheetContent aria-describedby={undefined}>
          {open && (
            <form
              onSubmit={(event) => void submit(event)}
              noValidate
              className="flex flex-col gap-[14px]"
            >
              <SheetTitle>{isOwner ? 'Adjust stock' : 'Ask to adjust stock'}</SheetTitle>
              <p className="text-[13.5px] text-neutral-700">
                Now {qtyWithUnit(product.stockQty, product.unit)} in stock.
                {!isOwner && ' Nothing changes until the Owner approves.'}
              </p>
              <Segmented
                label="Direction"
                options={[
                  { value: 'out', label: 'Take out of stock' },
                  { value: 'in', label: 'Add to stock' },
                ]}
                value={direction}
                onChange={(next) => {
                  setDirection(next);
                  if (type && !adjustmentFits(type, next)) setType('');
                }}
              />
              <div className="grid gap-[12px] sm:grid-cols-2">
                <div>
                  <Label htmlFor="adjust-type" className="text-[13px]">
                    Why
                  </Label>
                  <select
                    id="adjust-type"
                    className={selectClass}
                    value={type}
                    onChange={(event) => setType(event.target.value as AdjustmentType | '')}
                  >
                    <option value="">Choose…</option>
                    {ADJUSTMENTS_BY_DIRECTION[direction].map((value) => (
                      <option key={value} value={value}>
                        {ADJUSTMENT_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="adjust-qty" className="text-[13px]">
                    Quantity ({product.unit})
                  </Label>
                  <Input
                    id="adjust-qty"
                    inputMode={qtyInputMode(product.unit)}
                    autoComplete="off"
                    value={qty}
                    onChange={(event) => setQty(event.target.value)}
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="adjust-reason" className="text-[13px]">
                  Reason
                </Label>
                <Input
                  id="adjust-reason"
                  value={reason}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="For example: crushed in delivery"
                  onChange={(event) => setReason(event.target.value)}
                />
              </div>
              {error && <Alert variant="danger">{error}</Alert>}
              <SheetActions>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                <Button needsInternet type="submit" size="lg" className="w-full" disabled={busy}>
                  {busy ? 'Saving…' : isOwner ? 'Save adjustment' : 'Send request'}
                </Button>
              </SheetActions>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
