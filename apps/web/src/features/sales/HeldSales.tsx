import { PauseCircle, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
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

/** "Hold this sale", under Pay in the cart (POS-05). */
export function HoldButton({ full, onHold }: { full: boolean; onHold: () => void }) {
  return (
    <div className="flex flex-col items-center gap-[2px]">
      <Button
        variant="ghost"
        size="md"
        className="underline underline-offset-[3px]"
        disabled={full}
        onClick={onHold}
      >
        Hold this sale
      </Button>
      {full && (
        <p className="m-0 text-[13px] text-neutral-700">
          {MAX_HELD} sales are held. Finish or delete one first.
        </p>
      )}
    </div>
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
        {held.length}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <SheetTitle className="flex items-center gap-[8px]">
            Held sales
            <InfoTip label="About held sales">
              Kept on this phone only, and deleted when you sign out. Stock is not set aside.
              Today’s prices and deals apply when you resume.
            </InfoTip>
          </SheetTitle>
          {!ready && (
            <p role="status" className="m-0 text-[13px] text-neutral-700">
              You can resume once the products have loaded.
            </p>
          )}
          <ul aria-label="Held sales" className="flex flex-col">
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
                  className="flex flex-col gap-[8px] border-b border-divider py-[12px] last:border-b-0"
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
                  <div className="flex items-center gap-[8px]">
                    <Button
                      variant="secondary"
                      size="md"
                      className="flex-1"
                      disabled={!ready}
                      aria-label={`Resume the sale held ${when}`}
                      onClick={() => {
                        setOpen(false);
                        onResume(sale);
                      }}
                    >
                      Resume
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-neutral-700"
                      aria-label={`Delete the sale held ${when}`}
                      onClick={() => setDeleting(sale)}
                    >
                      <Trash2 size={18} strokeWidth={ICON_STROKE} aria-hidden />
                    </Button>
                  </div>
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
            Nothing was sold, so stock and cash don’t change.
          </DialogDescription>
          <div className="flex gap-[10px]">
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              onClick={() => setDeleting(null)}
            >
              Keep it
            </Button>
            <Button
              variant="danger"
              size="md"
              className="flex-1"
              onClick={() => {
                if (deleting) onDelete(deleting.id);
                setDeleting(null);
              }}
            >
              Delete
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
