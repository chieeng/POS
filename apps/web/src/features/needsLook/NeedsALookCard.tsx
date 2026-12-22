import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { NEEDS_ROW } from '@/features/home/needsRow';
import { ICON_STROKE } from '@/lib/utils';
import { needsALookText, useNeedsALook, whenText } from './data';

/**
 * SEC-14 (the owner's decision of Nov 29, 2026): on the Owner's home, what needs a look from
 * the last 7 days: a role change, an Owner's new device, or 3 or more void or return requests
 * by one person in a day. One row, "N security alerts ›", opens the list (the owner, Dec 6,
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
        <ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent aria-describedby={undefined}>
          <section aria-labelledby="needs-a-look" className="flex flex-col">
            <SheetTitle id="needs-a-look" className="font-body text-[17px] font-bold">
              Needs a look · {count}
            </SheetTitle>
            <ul className="mt-[6px] flex flex-col">
              {items.data.map((item, index) => (
                <li
                  key={`${item.kind}-${item.at}-${index}`}
                  className="flex flex-col gap-[2px] border-b border-divider py-[10px] text-[14.5px]"
                >
                  <span>{needsALookText(item)}</span>
                  <span className="text-[12.5px] text-neutral-700">{whenText(item.at)}</span>
                </li>
              ))}
            </ul>
            <Link to="/settings/audit-log" className={NEEDS_ROW}>
              <span className="flex-1">Open the audit log</span>
              <ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden />
            </Link>
            {requests && (
              <Link to="/approvals" className={NEEDS_ROW}>
                <span className="flex-1">Open Approvals</span>
                <ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden />
              </Link>
            )}
          </section>
        </SheetContent>
      </Sheet>
    </>
  );
}
