import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Whole } from '@/components/ui/whole';
import { refusalText } from '@/features/attendance/clock';
import { formatPeso } from '@/lib/money';
import { retryRefused, watchRefused, type OutboxItem } from '@/lib/outbox';
import { useSession } from '@/stores/session';

const when = (at: Date) =>
  at.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** "No. ZNGX-3": lists show the last two parts of a receipt number (SRS 7.2). */
const shortNo = (receiptNo: string) => `No. ${receiptNo.split('-').slice(-2).join('-')}`;

function title(item: OutboxItem): string {
  if (item.kind === 'clock_in') return 'Clock in';
  if (item.kind === 'clock_out') return 'Clock out';
  return `Sale · ${formatPeso(Number(item.payload.total ?? 0))}`;
}

/**
 * What the store refused and this phone still holds (NFR-02; the review of Dec 19, 2026, A4):
 * the person who made it can try it again. The Owner ends it in the Audit log, with a reason.
 */
export function RefusedSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const uid = useSession((s) => s.user?.uid);
  const [items, setItems] = useState<OutboxItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => (open ? watchRefused(setItems) : undefined), [open]);

  const retry = async (item: OutboxItem) => {
    setBusy(item.id);
    await retryRefused(item).catch(() => undefined);
    setBusy(null);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetTitle>Not saved</SheetTitle>
        {items.length === 0 ? (
          <SheetDescription role="status">Nothing left here.</SheetDescription>
        ) : (
          <>
            <SheetDescription>Try again, or tell the Admin.</SheetDescription>
            <ul className="flex flex-col rounded-[16px] bg-surface px-[16px]">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center gap-[12px] border-b border-divider py-[10px] last:border-b-0"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-[2px]">
                    <span className="text-[16px] font-bold">{title(item)}</span>
                    <span className="text-[13.5px] break-words text-neutral-700">
                      {when(new Date(item.madeAt))}
                      {typeof item.payload.receipt_no === 'string' && (
                        <Whole>{` · ${shortNo(item.payload.receipt_no)}`}</Whole>
                      )}
                    </span>
                    <span className="text-[13.5px] text-danger-fg">
                      {refusalText(item.error ?? 'Refused.')}
                    </span>
                    {item.uid !== uid && (
                      <span className="text-[13.5px] text-neutral-700">
                        Someone else&apos;s. They sign in here to try again.
                      </span>
                    )}
                  </div>
                  {item.uid === uid && (
                    <Button
                      variant="secondary"
                      size="md"
                      disabled={busy !== null}
                      onClick={() => void retry(item)}
                    >
                      {busy === item.id ? 'Trying…' : 'Try again'}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
