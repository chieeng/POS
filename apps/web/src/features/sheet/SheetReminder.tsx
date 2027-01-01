import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { NEEDS_ROW } from '@/features/home/needsRow';
import { useSheetStatus } from './data';

/**
 * SYS-05: a calm row on the Admin's home when the Google Sheet copy stopped, or has no files for
 * the new year. It opens Settings, which says since when. Asked once, when the home opens.
 */
export function SheetReminder() {
  const sheet = useSheetStatus(true);
  if (!sheet || (!sheet.stopped && sheet.missing === null)) return null;

  return (
    <Link to="/settings" className={NEEDS_ROW}>
      <span className="flex-1">
        {sheet.stopped ? 'Google Sheet stopped' : `Google Sheet needs its ${sheet.missing} files`}
      </span>
      <RowArrow />
    </Link>
  );
}
