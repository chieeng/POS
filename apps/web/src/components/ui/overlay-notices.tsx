import * as React from 'react';
import { PageChromeContext } from '@/components/page-chrome-context';

/**
 * The notice area of a sheet or pop-up: its warnings and errors sit at its top, one line each,
 * and stay there while it scrolls (the owner, Dec 24, 2026).
 */
export function OverlayNotices({ children }: { children: React.ReactNode }) {
  const [slot, setSlot] = React.useState<HTMLElement | null>(null);
  const slots = React.useMemo(() => ({ title: null, notices: slot, done: slot }), [slot]);
  return (
    <>
      <div
        ref={setSlot}
        className="sticky top-0 z-10 -my-[4px] flex flex-none flex-col gap-[6px] bg-bg py-[4px] empty:hidden"
      />
      <PageChromeContext.Provider value={slots}>{children}</PageChromeContext.Provider>
    </>
  );
}
