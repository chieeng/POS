import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { RowArrow } from '@/components/ui/row-arrow';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { NEEDS_COUNT, NEEDS_ROW } from '@/features/home/needsRow';
import { needsALookText, useNeedsALook, type NeedsALook } from './data';

/** POS-14: the sale itself, or that person's sales of the day. */
const salesLink = (item: Extract<NeedsALook, { kind: 'salePrice' }>) =>
  item.saleId ? `/sales/${item.saleId}` : `/sales?day=${item.day}&by=${item.userId}`;

/** New devices of one person are one line, newest first. */
function grouped(items: NeedsALook[]): { item: NeedsALook; times: number }[] {
  const out: { item: NeedsALook; times: number }[] = [];
  for (const item of items) {
    const same =
      item.kind === 'newDevice' &&
      out.find((each) => each.item.kind === 'newDevice' && each.item.name === item.name);
    if (same) same.times += 1;
    else out.push({ item, times: 1 });
  }
  return out;
}

const ALERT =
  'flex min-h-[60px] items-center gap-[10px] py-[10px] text-[14.5px] text-text no-underline';

/** Who and what on one line; how and when, small, under it. */
function AlertText({ item, times }: { item: NeedsALook; times: number }) {
  const { what, detail } = needsALookText(item, times);
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
      <span>
        <b>{item.name}</b> · {what}
      </span>
      <span className="text-[12.5px] text-neutral-700">{detail}</span>
    </span>
  );
}

/**
 * SEC-14 (the owner's decision of Nov 29, 2026): on the Owner's home, what needs a look from
 * the last 7 days: a role change, an Owner's new device, 3 or more void or return requests by
 * one person in a day, or offline sales at another price than the store's (POS-14). One row with
 * the count opens the list (the owner, Dec 6, 2026). Shows nothing when there is nothing, while loading, or offline.
 */
export function NeedsALookCard() {
  const items = useNeedsALook();
  const [open, setOpen] = useState(false);
  if (items.loading || items.error || items.data.length === 0) return null;
  const count = items.data.length;
  const requests = items.data.some((item) => item.kind === 'manyRequests');

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={NEEDS_ROW}
      >
        <span className="flex-1">Security alerts</span>
        <span className={NEEDS_COUNT}>{count}</span>
        <RowArrow />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <section aria-labelledby="needs-a-look" className="flex flex-col gap-[12px]">
            <SheetTitle id="needs-a-look" className="font-body text-[17px] font-bold">
              Security alerts
            </SheetTitle>
            <ul className="flex flex-col rounded-[16px] bg-surface px-[16px]">
              {grouped(items.data).map(({ item, times }) => (
                <li
                  key={`${item.kind}-${item.name}-${item.at}`}
                  className="border-b border-divider last:border-b-0"
                >
                  {item.kind === 'salePrice' ? (
                    <Link to={salesLink(item)} className={ALERT}>
                      <AlertText item={item} times={times} />
                      <RowArrow />
                    </Link>
                  ) : (
                    <div className={ALERT}>
                      <AlertText item={item} times={times} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <div className="flex gap-[8px] [&>*]:min-h-[48px] [&>*]:flex-1">
              <Button asChild variant="secondary">
                <Link to="/settings/audit-log">Audit log</Link>
              </Button>
              {requests && (
                <Button asChild variant="secondary">
                  <Link to="/approvals">Approvals</Link>
                </Button>
              )}
            </div>
          </section>
        </SheetContent>
      </Sheet>
    </>
  );
}
