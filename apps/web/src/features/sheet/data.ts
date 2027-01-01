import { useEffect, useState } from 'react';
import { shortDate } from '@/lib/short-date';
import { supabase } from '@/lib/supabase';

/** The Google Sheet copy, as far as the Admin needs to know (SYS-05). */
export interface SheetStatus {
  /** The Google folder with the files; null until its link is saved. */
  folderUrl: string | null;
  /** The last time everything was in order; null for never. */
  goodAt: Date | null;
  /** No good update for an hour: the server decides. */
  stopped: boolean;
  /** The new year whose two files are not there yet. */
  missing: number | null;
}

/**
 * Asked again each time `active` turns on. Null while loading, offline, on an error or when no
 * sheet is connected: Settings then simply has no row for it.
 */
export function useSheetStatus(active: boolean): SheetStatus | null {
  const [status, setStatus] = useState<SheetStatus | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    supabase.rpc('sheet_status').then(
      ({ data, error }) => {
        if (cancelled || error) return;
        setStatus(
          data?.connected
            ? {
                folderUrl: data.folder
                  ? `https://drive.google.com/drive/folders/${encodeURIComponent(data.folder)}`
                  : null,
                goodAt: data.goodAt ? new Date(data.goodAt) : null,
                stopped: data.stopped === true,
                missing: data.missing ?? null,
              }
            : null,
        );
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [active]);
  return status;
}

const MANILA = { timeZone: 'Asia/Manila' } as const;

/** "Last updated 2:45 PM", with the date when it was not today. */
export function lastUpdated(at: Date | null, now = new Date()): string {
  if (!at) return 'Not updated yet';
  const day = at.toLocaleDateString('en-CA', MANILA);
  const time = at.toLocaleTimeString('en-US', { ...MANILA, hour: 'numeric', minute: '2-digit' });
  const today = day === now.toLocaleDateString('en-CA', MANILA);
  return `Last updated ${today ? '' : `${shortDate(day, now)}, `}${time.replace(/\s/g, ' ')}`;
}
