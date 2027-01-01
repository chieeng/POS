import { InfoTip } from '@/components/ui/info-tip';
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
            {status.overdue && <PageNotice variant="warn">Data backup is overdue.</PageNotice>}
            {/* How long ago is the page's one big thing; the dates are small, under it. */}
            <section
              aria-label="Last backup"
              className="flex flex-col gap-[2px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
            >
              <h2 className="font-body text-[14px] font-normal text-neutral-700">
                Last backup{' '}
                <InfoTip label="About backups">
                  Your system administrator makes the backups.
                </InfoTip>
              </h2>
              <span className="block font-heading text-[30px] leading-[1.15] first-letter:uppercase">
                {status.lastManual ? describeDaysAgo(status.manualDaysAgo ?? 0) : 'No backup yet'}
              </span>
              <dl className="mt-[12px] mb-0 flex flex-col text-[14px]">
                {status.lastManual && (
                  <BackupRow label="Made" value={formatBackupTime(status.lastManual.createdAt)} />
                )}
                {status.lastNightly && (
                  <BackupRow
                    label="Nightly copy"
                    value={formatBackupTime(status.lastNightly.createdAt)}
                  />
                )}
              </dl>
            </section>
            {status.overdue && !isStaging() && (
              <p className="m-0 text-[13.5px] text-neutral-700">
                Your system administrator has been notified.
              </p>
            )}
          </>
        )
      )}
    </div>
  );
}

function BackupRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-[12px] border-t border-divider py-[10px] last:pb-0">
      <dt className="text-neutral-700">{label}</dt>
      <dd className="m-0 text-right tabular-nums">{value}</dd>
    </div>
  );
}
