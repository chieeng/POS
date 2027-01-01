import { PauseCircle } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { InfoTip } from '@/components/ui/info-tip';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Whole } from '@/components/ui/whole';
import type { Product } from '@/features/catalog/data';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import { formatPeso } from '@/lib/money';
import { formatQty, isSoldByMeasure, qtyWithUnit } from '@/lib/quantity';
import { ICON_STROKE } from '@/lib/utils';
import { MAX_HELD, resumeLines, type HeldLine, type HeldSale } from './held';
import { priceCart } from './pricing';

const heldTime = (iso: string) =>
  new Date(iso).toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

const lineText = (line: HeldLine, byId: Map<string, Product>) => {
  const unit = byId.get(line.productId)?.unit;
  return unit && isSoldByMeasure(unit)
    ? `${qtyWithUnit(line.qty, unit)} ${line.name}`
    : `${formatQty(line.qty)} ${line.name}`;
};

/** "Hold", beside Pay in the cart (POS-05). With no room left, a tap says so at the top. */
export function HoldButton({ full, onHold }: { full: boolean; onHold: () => void }) {
  const [refused, setRefused] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        className="min-h-[56px] flex-[2] text-[16px]"
        aria-label="Hold this sale"
        onClick={() => (full ? setRefused(true) : onHold())}
      >
        Hold
      </Button>
      {full && refused && (
        <Alert variant="warn">{MAX_HELD} sales are held. Finish or delete one.</Alert>
      )}
    </>
  );
}

/** The held sales of this phone: today's total, what it was when held, Resume and delete. */
export function HeldSales({
  held,
  byId,
  ready,
  discounts,
  deals,
  onResume,
  onDelete,
}: {
  held: HeldSale[];
  byId: Map<string, Product>;
  /** The products are here. Without them a sale can't be priced or put back in the cart. */
  ready: boolean;
  discounts: DiscountRule[];
  deals: DealRule[];
  onResume: (sale: HeldSale) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<HeldSale | null>(null);
  if (held.length === 0) return null;
  return (
    <>
      {/* Beside the search, so the list below never moves when it comes or goes (QA row 17). */}
      <Button
        variant="secondary"
        className="min-h-[48px] flex-none gap-[6px] px-[12px] tabular-nums"
        aria-label={`Held sales · ${held.length}`}
        onClick={() => setOpen(true)}
      >
        <PauseCircle size={19} strokeWidth={ICON_STROKE} aria-hidden />
        Held {held.length}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle className="flex items-center gap-[8px]">
            Held sales
            <InfoTip label="About held sales">
              On this phone only, and deleted when you sign out. Stock is not set aside. Today’s
              prices and deals apply.
            </InfoTip>
          </SheetTitle>
          {!ready && (
            <p role="status" className="m-0 text-[13px] text-neutral-700">
              Loading products…
            </p>
          )}
          <ul aria-label="Held sales" className="flex flex-col gap-[16px]">
            {held.map((sale) => {
              const { lines } = resumeLines(sale, byId);
              const pricing = priceCart(lines, byId, discounts, deals);
              const now = ready
                ? (pricing.subtotalCents - pricing.discountCents) / 100
                : sale.total;
              const when = heldTime(sale.heldAt);
              return (
                <li
                  key={sale.id}
                  className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-sm)]"
                >
                  <div className="flex items-start gap-[10px]">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] text-neutral-700">{when}</div>
                      <div className="text-[15px] leading-[1.35] font-semibold">
                        <Whole>{sale.lines.map((line) => lineText(line, byId)).join(', ')}</Whole>
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-heading text-[18px] whitespace-nowrap">
                        {formatPeso(now)}
                      </div>
                      {now !== sale.total && (
                        <div className="text-[13px] font-semibold whitespace-nowrap text-warn-fg">
                          was {formatPeso(sale.total)}
                        </div>
                      )}
                    </div>
                  </div>
                  <DialogActions className="mt-0 [&>*]:min-h-[48px]">
                    <Button
                      variant="danger"
                      aria-label={`Delete the sale held ${when}`}
                      onClick={() => setDeleting(sale)}
                    >
                      Delete
                    </Button>
                    <Button
                      disabled={!ready}
                      aria-label={`Resume the sale held ${when}`}
                      onClick={() => {
                        setOpen(false);
                        onResume(sale);
                      }}
                    >
                      Resume
                    </Button>
                  </DialogActions>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
      <Dialog open={deleting !== null} onOpenChange={(next) => !next && setDeleting(null)}>
        <DialogContent>
          <DialogTitle>Delete this held sale?</DialogTitle>
          <DialogDescription>
            <Whole>{deleting?.lines.map((line) => lineText(line, byId)).join(', ') ?? ''}</Whole>.
            Stock and cash don’t change.
          </DialogDescription>
          <DialogActions>
            <Button variant="secondary" onClick={() => setDeleting(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting) onDelete(deleting.id);
                setDeleting(null);
              }}
            >
              Delete
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </>
  );
}
