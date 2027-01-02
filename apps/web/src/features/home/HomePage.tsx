import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { useApprovalRequests } from '@/features/approvals/data';
import { BackupReminder } from '@/features/backups/BackupReminder';
import { OwedCard } from '@/features/credit/OwedCard';
import { NeedsALookCard } from '@/features/needsLook/NeedsALookCard';
import { SalesTodayCard, TopItemsCard } from '@/features/reports/TopItemsCard';
import { SheetReminder } from '@/features/sheet/SheetReminder';
import { LowStockCard } from '@/features/stock/LowStockCard';
import { useFeature } from '@/features/switches/data';
import { useSession } from '@/stores/session';
import { NEEDS_COUNT, NEEDS_ROW } from './needsRow';
import { useOnline } from '@/hooks/useOnline';
import { PageNotice, PageTitle } from '@/components/page-chrome';

const today = () =>
  new Date().toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Manila',
  });

/**
 * The Owner's home (Round 3, the dashboard board): "Today", today's sales as the one raised card,
 * what needs the Owner (requests waiting, an overdue backup, a stopped Google Sheet, what
 * needs a look: SEC-14), then what
 * may need doing (low stock, utang) and last what is only to read (top items). Every part is a card, so all the text starts on one line (the owner,
 * Dec 30, 2026). Staff start on Sell instead.
 */
export function HomePage() {
  const user = useSession((s) => s.user);
  // The same live list the menu's Approvals count uses.
  const requests = useApprovalRequests();
  const online = useOnline();
  const reports = useFeature('reports');
  if (!user) return null;
  const waiting = requests.data.filter((request) => request.status === 'pending').length;

  const known = online && !requests.loading;

  return (
    <div className="flex w-full flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle detail={today()}>Today</PageTitle>
      {!online && reports && (
        <PageNotice variant="offline">Connect to see today’s sales</PageNotice>
      )}
      <SalesTodayCard />

      {/* Offline nothing here can be known, so it never says that nothing needs the Admin. */}
      {known && (
        <section
          aria-labelledby="needs-you"
          className="flex flex-col gap-[2px] rounded-[16px] bg-surface px-[16px] pt-[14px] pb-[4px]"
        >
          <h2 id="needs-you" className="font-body text-[16px] font-bold">
            Needs you
          </h2>
          <div className="flex flex-col">
            {requests.error && (
              <p role="alert" className="m-0 py-[12px] text-[14px] text-danger-fg">
                Couldn’t load the requests.
              </p>
            )}
            {waiting > 0 && (
              <Link to="/approvals" className={NEEDS_ROW}>
                <span className="flex-1">Requests</span>
                <span className={NEEDS_COUNT}>{waiting}</span>
                <RowArrow />
              </Link>
            )}
            <BackupReminder />
            <SheetReminder />
            <NeedsALookCard />
            {/* Shows only when none of the above has anything to say. */}
            <p className="m-0 hidden py-[12px] text-[14px] text-neutral-700 only:block">
              Nothing right now.
            </p>
          </div>
        </section>
      )}

      <LowStockCard />
      <OwedCard />
      <TopItemsCard />
    </div>
  );
}
