import { useMemo, useState, type ReactNode } from 'react';
import { PageChromeContext } from '@/components/page-chrome-context';
import { env } from '@/lib/supabase';

interface AuthLayoutProps {
  children: ReactNode;
  /** Phone only: show the big POS wordmark above the form (sign-in), or not (code steps). */
  phoneBrand?: boolean;
}

/**
 * The notice line of the signed-out screens and the lock: the top of the screen, as everywhere
 * in the app (the owner, Dec 24, 2026). Its room is always kept, so nothing moves when a notice
 * comes, and the form sits right under it, so it is seen by someone who can't get in.
 */
export function AuthNotices({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const slots = useMemo(() => ({ title: null, notices: slot, done: slot }), [slot]);
  return (
    <>
      <div className="sticky top-0 z-10 min-h-[60px] w-full flex-none bg-bg py-[8px]">
        <div
          ref={setSlot}
          role="region"
          aria-label="Notices"
          className="flex flex-col gap-[6px] empty:hidden"
        />
      </div>
      <PageChromeContext.Provider value={slots}>{children}</PageChromeContext.Provider>
    </>
  );
}

/**
 * Sign-in frame: on phones a single column with the notice line, the wordmark and the form right
 * under it; from tablet width up, a brand panel on the left and the form on the right.
 */
export function AuthLayout({ children, phoneBrand = false }: AuthLayoutProps) {
  // Signed out, the store's real name is not known yet; a build-time name that only says
  // "POS" again is left out rather than shown under the POS wordmark.
  const storeName = env.storeName?.trim().toUpperCase() === 'POS' ? undefined : env.storeName;
  const storeAddress = env.storeAddress;

  return (
    <div className="min-h-dvh bg-bg md:grid md:grid-cols-2">
      {/* Tablet and laptop: brand panel */}
      <aside className="relative hidden flex-col justify-end overflow-hidden bg-surface p-[48px] md:flex">
        <div
          aria-hidden
          className="absolute top-[-80px] left-[-80px] size-[360px] rounded-full bg-accent-200"
        />
        <div
          aria-hidden
          className="absolute top-[200px] right-[60px] size-[140px] rounded-full bg-accent-2-200"
        />
        <div className="relative font-heading text-[88px] leading-none">POS</div>
        {(storeName || storeAddress) && (
          <div className="relative mt-[8px] text-[17px] text-neutral-800">
            {storeName}
            {storeName && storeAddress && <br />}
            {storeAddress}
          </div>
        )}
      </aside>

      <main className="flex min-h-dvh flex-col px-[16px] pb-[28px] md:justify-center md:px-[64px] md:py-[48px]">
        <AuthNotices>
          {phoneBrand && (
            <div className="pt-[20px] pb-[20px] md:hidden">
              <div className="font-heading text-[48px] leading-none">POS</div>
              {storeName && (
                <div className="mt-[4px] text-[15px] text-neutral-700">{storeName}</div>
              )}
            </div>
          )}
          <div className="flex w-full flex-col md:mx-auto md:max-w-[480px]">{children}</div>
        </AuthNotices>
      </main>
    </div>
  );
}
