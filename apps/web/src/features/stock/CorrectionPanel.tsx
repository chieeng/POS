import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { OpenMore } from '@/components/ui/open-more';
import { Sheet, SheetActions, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { DoneNotice } from '@/components/page-chrome';
import { useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { describeApprovalError, useApprovalRequests } from '@/features/approvals/data';
import type { Product, Supplier } from '@/features/catalog/data';
import { selectClass } from '@/features/catalog/helpers';
import { formatQty, MAX_QTY, parseQty, qtyInputMode, qtyRule, qtyWithUnit } from '@/lib/quantity';
import {
  correctStockIn,
  describeStockError,
  requestStockInCorrection,
  type StockReceipt,
} from './data';
import { COST } from './lines';
import { WaitingRequest } from './WaitingRequest';

interface LineDraft {
  productId: string;
  qty: string;
  cost: string;
}

/**
 * INV-04 on a stock-in's page: the Owner corrects or deletes it; Special Sales asks the Owner
 * (for their own stock-ins, which are the only ones they see). The original is kept; the
 * correction is a new, linked stock-in.
 */
export function CorrectionPanel({
  receipt,
  products,
  suppliers,
  isOwner,
}: {
  receipt: StockReceipt;
  products: Map<string, Product>;
  suppliers: Supplier[];
  isOwner: boolean;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const requests = useApprovalRequests(20);
  const pending = isOwner
    ? undefined
    : requests.data.find(
        (request) =>
          request.type === 'stock_in_correction' &&
          request.targetId === receipt.id &&
          request.status === 'pending',
      );

  const [open, setOpen] = useState(false);
  const [supplierId, setSupplierId] = useState(receipt.supplierId ?? '');
  const [reference, setReference] = useState(receipt.reference ?? '');
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const start = (toDelete: boolean) => {
    setSupplierId(receipt.supplierId ?? '');
    setReference(receipt.reference ?? '');
    setLines(
      receipt.lines.map((line) => ({
        productId: line.productId,
        qty: formatQty(line.qty),
        cost: line.unitCost.toFixed(2),
      })),
    );
    setDeleting(toDelete);
    setReason('');
    setError(null);
    setNotice(null);
    setOpen(true);
    // The page's "Stock-in saved" line belongs to the save that brought us here; drop it so it
    // does not sit next to this panel's own message, or come back on a reload.
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  };

  // Suppliers that can be chosen: the active ones, plus the one already on it.
  const choices = suppliers
    .filter((supplier) => supplier.active || supplier.id === receipt.supplierId)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
  const nameOf = (id: string) => products.get(id)?.name ?? 'A product';
  // Unknown products keep to whole numbers; the server checks the real unit anyway.
  const unitOf = (id: string) => products.get(id)?.unit ?? 'pc';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!deleting) {
      for (const line of lines) {
        const unit = unitOf(line.productId);
        const qty = parseQty(line.qty, unit);
        if (qty === null || qty > MAX_QTY) {
          setError(`${nameOf(line.productId)}: ${qtyRule(unit, { zeroAllowed: true })}`);
          return;
        }
        if (!COST.test(line.cost.trim()) || Number(line.cost) < 0.01) {
          setError(`${nameOf(line.productId)}: enter a cost of ₱0.01 or more.`);
          return;
        }
      }
    }
    if (!isOwner && !reason.trim()) {
      setError('Give a reason for the Admin.');
      return;
    }
    const correction = {
      supplierId: supplierId || null,
      reference,
      lines: lines.map((line) => ({
        product_id: line.productId,
        qty: parseQty(line.qty, unitOf(line.productId)) ?? 0,
        unit_cost: Number(line.cost),
      })),
      delete: deleting,
      reason,
    };
    setBusy(true);
    try {
      if (isOwner) {
        const id = await correctStockIn(receipt.id, correction);
        navigate(`/stock-in/${id}`, { state: { corrected: true } });
      } else {
        await requestStockInCorrection(receipt.id, correction);
        setOpen(false);
        setNotice('Request sent. The Admin will decide.');
      }
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message === 'request_pending' || message === 'request_outdated'
          ? describeApprovalError(caught)
          : describeStockError(caught, nameOf),
      );
    } finally {
      setBusy(false);
    }
  };

  // Stays its full time when the waiting request takes the buttons' place.
  const doneLine = notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>;

  if (pending) {
    return (
      <>
        {doneLine}
        <WaitingRequest
          label="Your correction request"
          title={pending.after.delete === true ? 'Deletion asked' : 'Correction asked'}
          requestId={pending.id}
        />
      </>
    );
  }

  const title = deleting
    ? isOwner
      ? 'Delete this stock-in?'
      : 'Ask to delete'
    : isOwner
      ? 'Correct stock-in'
      : 'Ask to correct';

  return (
    <>
      {doneLine}
      <div className="grid grid-cols-2 gap-[10px]">
        <Button
          needsInternet
          variant="secondary"
          className="min-h-[48px]"
          aria-label={isOwner ? 'Correct this stock-in' : 'Ask to correct this stock-in'}
          onClick={() => start(false)}
        >
          {isOwner ? 'Correct' : 'Ask to correct'}
        </Button>
        <Button
          needsInternet
          variant="danger"
          className="min-h-[48px]"
          aria-label={isOwner ? 'Delete this stock-in' : 'Ask to delete this stock-in'}
          onClick={() => start(true)}
        >
          {isOwner ? 'Delete' : 'Ask to delete'}
        </Button>
      </div>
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
              <div className="flex flex-col gap-[4px]">
                <SheetTitle>{title}</SheetTitle>
                <p className="text-[13.5px] text-neutral-700">
                  {isOwner
                    ? deleting
                      ? 'This comes back out of stock:'
                      : 'Stock and cost change with it.'
                    : deleting
                      ? 'Leaves the stock once the Admin approves:'
                      : 'Nothing changes until the Admin approves.'}
                </p>
              </div>
              {deleting ? (
                <Card asChild size="panel" className="gap-0 py-[4px]">
                  <ul aria-label="Comes back out of stock">
                    {receipt.lines.map((line) => (
                      <li
                        key={line.lineNo}
                        className="flex min-h-[44px] items-center gap-[12px] border-b border-divider py-[8px] text-[15px] last:border-b-0"
                      >
                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                          {nameOf(line.productId)}
                        </span>
                        <span className="flex-none font-semibold tabular-nums">
                          −{qtyWithUnit(line.qty, unitOf(line.productId))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Card>
              ) : (
                <>
                  <Card asChild size="panel" className="gap-0 py-0">
                    <ol>
                      {lines.map((line, index) => {
                        const name = nameOf(line.productId);
                        return (
                          <li
                            key={line.productId}
                            className="grid grid-cols-2 gap-x-[10px] gap-y-[8px] border-b border-divider py-[14px] last:border-b-0"
                          >
                            <span className="col-span-2 text-[15px] font-semibold [overflow-wrap:anywhere]">
                              {name}
                            </span>
                            <div>
                              <Label htmlFor={`correct-qty-${index}`}>
                                Qty ({unitOf(line.productId)})
                              </Label>
                              <Input
                                id={`correct-qty-${index}`}
                                aria-label={`Quantity of ${name}`}
                                inputMode={qtyInputMode(unitOf(line.productId))}
                                value={line.qty}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, i) =>
                                      i === index ? { ...row, qty: event.target.value } : row,
                                    ),
                                  )
                                }
                              />
                            </div>
                            <div>
                              <Label htmlFor={`correct-cost-${index}`}>Unit cost ₱</Label>
                              <Input
                                id={`correct-cost-${index}`}
                                aria-label={`Unit cost of ${name}`}
                                inputMode="decimal"
                                value={line.cost}
                                onChange={(event) =>
                                  setLines((current) =>
                                    current.map((row, i) =>
                                      i === index ? { ...row, cost: event.target.value } : row,
                                    ),
                                  )
                                }
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </Card>
                  <p className="-mt-[6px] text-[13px] text-neutral-700">
                    Type 0 to take a product off.
                  </p>
                  <OpenMore title="Supplier and DR number" className="border-t">
                    <div>
                      <Label htmlFor="correct-supplier">Supplier</Label>
                      <select
                        id="correct-supplier"
                        className={selectClass}
                        value={supplierId}
                        onChange={(event) => setSupplierId(event.target.value)}
                      >
                        <option value="">No supplier</option>
                        {choices.map((supplier) => (
                          <option key={supplier.id} value={supplier.id}>
                            {supplier.name}
                            {supplier.active ? '' : ' (inactive)'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <Label htmlFor="correct-reference">DR / invoice number</Label>
                      <Input
                        id="correct-reference"
                        value={reference}
                        maxLength={60}
                        autoComplete="off"
                        onChange={(event) => setReference(event.target.value)}
                      />
                    </div>
                  </OpenMore>
                </>
              )}
              <ReasonField
                id="correct-reason"
                label={`Reason${isOwner ? ' (optional)' : ''}`}
                options={USUAL.stockInCorrection}
                value={reason}
                onChange={setReason}
              />
              {error && <Alert variant="danger">{error}</Alert>}
              <SheetActions>
                <Button
                  type="button"
                  variant="secondary"
                  size="lg"
                  disabled={busy}
                  onClick={() => setOpen(false)}
                >
                  Cancel
                </Button>
                <Button needsInternet type="submit" size="lg" disabled={busy}>
                  {busy
                    ? 'Saving…'
                    : isOwner
                      ? deleting
                        ? 'Delete stock-in'
                        : 'Save correction'
                      : 'Send request'}
                </Button>
              </SheetActions>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
