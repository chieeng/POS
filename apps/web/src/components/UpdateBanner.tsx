import { RefreshCw } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useOutboxCounts } from '@/features/outbox/useOutboxCounts';
import { ICON_STROKE } from '@/lib/utils';
import { useNoticeSlot } from './notice-slot';
import { Alert, AlertAction } from './ui/alert';

// How often an open app looks for a new version, so a phone left on all day still updates.
export const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Registers the service worker that makes the app installable and lets it open offline
 * (NFR-03). When a new version has been deployed it waits, and one small bar at the top says so
 * (the owner's polish list, Nov 29, 2026). Nothing reloads by itself, and while sales or other
 * changes are still waiting on this phone the bar offers no reload at all: they are sent first.
 * Sales the store refused don't hold it back: they stay on the phone through a reload, and the
 * new version may be what they need (the review of Dec 19, 2026, A4).
 */
export function UpdateBanner() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) void registration.update().catch(() => undefined);
      }, UPDATE_CHECK_MS);
    },
  });
  const outbox = useOutboxCounts();
  const unsent = outbox.waiting;
  const slot = useNoticeSlot();

  if (!needRefresh) return null;
  // Signed in: a grey line in the page's notice area, like every other notice (Dec 6, 2026).
  if (slot) {
    return createPortal(
      <Alert
        variant="info"
        icon={RefreshCw}
        action={
          unsent > 0 ? undefined : (
            <AlertAction onClick={() => void updateServiceWorker(true)}>Reload</AlertAction>
          )
        }
      >
        {unsent > 0 ? 'New version ready · after your sales are sent' : 'New version ready'}
      </Alert>,
      slot,
    );
  }
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 mx-auto flex max-w-[480px] px-[8px] pt-[6px]">
      <div
        role="status"
        className="pointer-events-auto flex min-h-[40px] w-full items-center gap-[8px] rounded-[12px] bg-text px-[12px] text-[13.5px] text-bg shadow-[var(--shadow-lg)]"
      >
        <RefreshCw size={15} strokeWidth={ICON_STROKE} aria-hidden className="flex-none" />
        {unsent > 0 ? (
          <span className="min-w-0 flex-1 truncate">
            New version ready · after your sales are sent
          </span>
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate">New version ready</span>
            <button
              type="button"
              onClick={() => void updateServiceWorker(true)}
              className="min-h-[36px] flex-none cursor-pointer rounded-[8px] bg-transparent px-[6px] font-bold text-bg underline underline-offset-[3px]"
            >
              Reload
            </button>
          </>
        )}
      </div>
    </div>
  );
}
