import { PageHeader } from '@/features/settings/PageHeader';
import { isStaging } from './staging';
import { backupStatus, describeDaysAgo, formatBackupTime, useBackups } from './data';
import { PageNotice, ReloadNotice } from '@/components/page-chrome';

/**
 * Settings > Backups (SYS-04), read-only. Backups are made and kept by the developer who
 * maintains the system, on GitHub; the store's Owner has no GitHub access. This page only
 * shows the Owner when the last ones were made.
 */
export function BackupsPage() {
  const backups = useBackups();
  const status = backupStatus(backups.data);

  return (
    <div className="flex flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pr-[32px] xl:pl-[16px]">
      <PageHeader title="Backups" backTo="/settings" backLabel="Back to settings" />

      {backups.error && <ReloadNotice>Couldn&apos;t load the backups</ReloadNotice>}

      {backups.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        !backups.error && (
          <>
            {status.overdue && (
              <>
                <PageNotice variant="warn">Data backup is overdue.</PageNotice>
                {!isStaging() && (
                  <p className="m-0 text-[14px] text-neutral-700">
                    Your system administrator has been notified.
                  </p>
                )}
              </>
            )}
            {/* Round 3: how long ago is the big figure, at the right; the date at the left. */}
            <section
              aria-label="Last backup"
              className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
            >
              {/* The label stays whole; when the figure has no room beside it, it moves under (QA row 37). */}
              <div className="flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[4px]">
                <div className="flex flex-col gap-[2px]">
                  <h2 className="font-body text-[15px] font-semibold whitespace-nowrap">
                    Last backup
                  </h2>
                  {status.lastManual && (
                    <span className="text-[13px] text-neutral-700">
                      {formatBackupTime(status.lastManual.createdAt)}
                    </span>
                  )}
                </div>
                <span className="inline-block font-heading text-[24px] leading-[1.15] whitespace-nowrap first-letter:uppercase">
                  {status.lastManual ? describeDaysAgo(status.manualDaysAgo ?? 0) : 'No backup yet'}
                </span>
              </div>
              {status.lastNightly && (
                <p className="border-t border-divider pt-[8px] text-[13px] text-neutral-700">
                  Last automatic nightly copy: {formatBackupTime(status.lastNightly.createdAt)}.
                </p>
              )}
            </section>
          </>
        )
      )}

      <p className="text-[13px] leading-[1.5] text-neutral-700">
        Backups of all the store&apos;s data are made and kept safe by your system administrator.
        There is nothing you need to do here.
      </p>
    </div>
  );
}
