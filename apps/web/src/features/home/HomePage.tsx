import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApprovalRequests } from '@/features/approvals/data';
import { BackupReminder } from '@/features/backups/BackupReminder';
import { NeedsALookCard } from '@/features/needsLook/NeedsALookCard';
import { TopItemsCard } from '@/features/reports/TopItemsCard';
import { LowStockCard } from '@/features/stock/LowStockCard';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';

const today = () =>
  new Date().toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Manila',
  });

/**
 * The Owner's home (Round 3, the dashboard board): "Today", then ONE raised card with what needs
 * the Owner (requests waiting, an overdue backup, what needs a look: SEC-14), then low stock and
 * today's top items as flat lists. The full dashboard and reports are build step 13. Staff
 * start on Sell instead.
 */
export function HomePage() {
  const user = useSession((s) => s.user);
  // The same live list the menu's Approvals count uses.
  const requests = useApprovalRequests();
  if (!user) return null;
  const waiting = requests.data.filter((request) => request.status === 'pending').length;

  return (
    <main className="flex w-full flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <header className="flex min-h-[56px] items-baseline gap-[10px]">
        <h1 className="flex-1 pt-[12px] text-[24px]">Today</h1>
        <span className="text-[14px] text-neutral-700">{today()}</span>
      </header>

      <section
        aria-labelledby="needs-you"
        className="flex flex-col gap-[4px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
      >
        <h2 id="needs-you" className="font-body text-[16px] font-bold">
          Needs you
        </h2>
        <div className="flex flex-col">
          {waiting > 0 && (
            <Link
              to="/approvals"
              className="flex min-h-[56px] items-center gap-[10px] border-b border-divider text-text no-underline last:border-b-0"
            >
              <span className="flex-1 text-[15px] font-bold">
                {waiting} {waiting === 1 ? 'request' : 'requests'} waiting
              </span>
              <span className="text-[14px] font-bold underline underline-offset-[3px]">Review</span>
              <ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden />
            </Link>
          )}
          <BackupReminder />
          <NeedsALookCard />
          {/* Shows only when none of the above has anything to say. */}
          <p className="m-0 hidden py-[8px] text-[14px] text-neutral-700 only:block">
            Nothing needs you right now.
          </p>
        </div>
      </section>

      <LowStockCard />
      <TopItemsCard />
    </main>
  );
}
