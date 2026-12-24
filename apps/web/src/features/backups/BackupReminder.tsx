import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { NEEDS_ROW } from '@/features/home/needsRow';
import { backupStatus, useBackups } from './data';

/**
 * SYS-04: a calm note on the Owner's home when the last manual backup is more than 7 days
 * old. Backups are made by the developer who maintains the system, and heartbeat.yml has
 * already emailed them. One short row; it opens Settings > Backups (the owner, Dec 6, 2026).
 * Silent while loading or on an error.
 */
export function BackupReminder() {
  const backups = useBackups(10);
  if (backups.loading || backups.error) return null;
  if (!backupStatus(backups.data).overdue) return null;

  return (
    <Link to="/settings/backups" className={NEEDS_ROW}>
      <span className="flex-1">Backup overdue</span>
      <RowArrow />
    </Link>
  );
}
