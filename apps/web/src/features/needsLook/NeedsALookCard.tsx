import { useState } from 'react';
import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { NEEDS_ROW } from '@/features/home/needsRow';
import { formatPeso } from '@/lib/money';
import { needsALookText, useNeedsALook, whenText, type NeedsALook } from './data';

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

/**
 * SEC-14 (the owner's decision of Nov 29, 2026): on the Owner's home, what needs a look from
 * the last 7 days: a role change, an Owner's new device, 3 or more void or return requests by
 * one person in a day, or offline sales at another price than the store's (POS-14). One row, "N security alerts ›", opens the list (the owner, Dec 6,
 * 2026). Shows nothing when there is nothing, while loading, or offline.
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
        <span className="flex-1">
          {count} security {count === 1 ? 'alert' : 'alerts'}
        </span>
        <RowArrow />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <section aria-labelledby="needs-a-look" className="flex flex-col">
            <SheetTitle id="needs-a-look" className="font-body text-[17px] font-bold">
              Needs a look · {count}
            </SheetTitle>
            <ul className="mt-[6px] flex flex-col">
              {grouped(items.data).map(({ item, times }) => (
                <li
                  key={`${item.kind}-${item.name}-${item.at}`}
                  className="flex flex-col gap-[2px] border-b border-divider py-[10px] text-[14.5px]"
                >
                  {item.kind === 'salePrice' ? (
                    <Link
                      to={salesLink(item)}
                      className="flex min-h-[44px] items-center gap-[10px] text-text no-underline"
                    >
                      <span className="flex flex-1 flex-col gap-[2px]">
                        <span>{needsALookText(item)}</span>
                        <span className="text-[12.5px] text-neutral-700">
                          {item.less > 0 && `${formatPeso(item.less)} less · `}
                          {whenText(item.at)}
                        </span>
                      </span>
                      <RowArrow />
                    </Link>
                  ) : (
                    <>
                      <span>
                        {times > 1 ? (
                          <>
                            <b>{item.name}</b> signed in on {times} new devices
                          </>
                        ) : (
                          needsALookText(item)
                        )}
                      </span>
                      <span className="text-[12.5px] text-neutral-700">
                        {times > 1 && 'Last: '}
                        {whenText(item.at)}
                      </span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <Link to="/settings/audit-log" className={NEEDS_ROW}>
              <span className="flex-1">Open the audit log</span>
              <RowArrow />
            </Link>
            {requests && (
              <Link to="/approvals" className={NEEDS_ROW}>
                <span className="flex-1">Open Approvals</span>
                <RowArrow />
              </Link>
            )}
          </section>
        </SheetContent>
      </Sheet>
    </>
  );
}
