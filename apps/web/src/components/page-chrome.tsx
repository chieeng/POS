import { ChevronLeft, X } from 'lucide-react';
import { useContext, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { cn, ICON_STROKE } from '@/lib/utils';
import { PageChromeContext } from './page-chrome-context';
import { Alert, AlertAction, NoticeLine, type AlertProps } from './ui/alert';

interface PageTitleProps {
  children: ReactNode;
  /** A small grey word or two after the name, such as today's date or "3 waiting". */
  detail?: ReactNode;
  /** Sub-pages: the back arrow before the name goes here. */
  backTo?: string;
  backLabel?: string;
}

/**
 * What fits beside the connection pill and the avatar on a 375 px phone: 13 letters after a
 * back arrow, 16 without one. Longer page names step down, and a person's or product's full
 * name steps down once more.
 */
function titleSize(title: ReactNode, back: boolean) {
  const length = typeof title === 'string' ? title.length : 0;
  if (length <= (back ? 13 : 16)) return 'font-heading text-[20px]';
  if (length <= 24) return 'font-heading text-[16px]';
  return 'font-heading text-[14px]';
}

/**
 * The page's name, in the top bar (the owner, Dec 6, 2026): no big heading on the page. A
 * sub-page shows a back arrow before it ("‹ Chips Classic"). Names are never cut (the owner,
 * Dec 19, 2026): one that is too long for the bar is smaller and takes two lines.
 */
export function PageTitle({ children, detail, backTo, backLabel }: PageTitleProps) {
  const { title: slot } = useContext(PageChromeContext);
  const inBar = slot !== null;
  const content = (
    <>
      {backTo && (
        <Link
          to={backTo}
          aria-label={backLabel ?? 'Back'}
          // The arrow's own drawing starts on the page's left edge; the 44 px touch area is
          // around it (the owner, Dec 24, 2026: nothing offset).
          className="-mr-[8px] -ml-[16px] flex size-[44px] flex-none items-center rounded-full pl-[9px] text-text no-underline hover:bg-text/7"
        >
          <ChevronLeft size={22} strokeWidth={ICON_STROKE} aria-hidden />
        </Link>
      )}
      <h1
        className={cn(
          'min-w-0 leading-[1.2] [overflow-wrap:anywhere]',
          inBar ? titleSize(children, Boolean(backTo)) : 'flex-1 text-[24px]',
        )}
      >
        {children}
      </h1>
      {detail && (
        <span className="ml-[2px] flex-none text-[13px] whitespace-nowrap text-neutral-700">
          {detail}
        </span>
      )}
    </>
  );
  if (inBar) return createPortal(content, slot);
  return <div className="flex min-w-0 items-center gap-[8px]">{content}</div>;
}

/**
 * A notice about the whole page (offline, couldn't load, low stock, drawer not open). Inside
 * the shell it joins the one notice area under the top bar, so every page shows its notices in
 * the same place and style (the owner, Dec 6, 2026).
 */
export function PageNotice(props: AlertProps) {
  return <Alert {...props} />;
}

/** "Couldn't load the products", with Reload at its right end. */
export function ReloadNotice({ children }: { children: ReactNode }) {
  return (
    <PageNotice
      variant="danger"
      action={<AlertAction onClick={() => window.location.reload()}>Reload</AlertAction>}
    >
      {children}
    </PageNotice>
  );
}

/** How long the green "done" line stays, unless it is closed or the page is left first. */
const DONE_MS = 6000;

/**
 * A result, such as "Stock adjusted: +20 pack." or "Request sent.", as one green line at the
 * top (the owner, Dec 20, 2026: green done, amber warning, red error, grey information).
 * Inside the shell it floats at the top of the screen, over the page, so it is seen even after
 * saving far down, and nothing on the page moves. It goes away after a few seconds, when it is
 * closed, or when the page is left. Errors about one field stay by the field, and sheets keep
 * their own messages inside.
 */
export function DoneNotice({
  children,
  onGone,
  action,
  ms = DONE_MS,
}: {
  children: ReactNode;
  /** One thing to open from the line, before Close (the slip of a sale). */
  action?: ReactNode;
  /** Clears the page's message, so the line goes away. */
  onGone: () => void;
  ms?: number;
}) {
  const { done: slot } = useContext(PageChromeContext);
  const gone = useRef(onGone);
  useEffect(() => {
    gone.current = onGone;
  });
  // A new message starts the time again.
  useEffect(() => {
    const timer = window.setTimeout(() => gone.current(), ms);
    return () => window.clearTimeout(timer);
  }, [children, ms]);
  const notice = (
    <NoticeLine
      variant="done"
      className={slot ? 'shadow-[0_6px_18px_rgb(0_0_0/0.14)] ring-1 ring-accent-2-200' : undefined}
      action={
        <>
          {action}
          <button
            type="button"
            aria-label="Close"
            onClick={() => gone.current()}
            className="-mr-[10px] grid size-[44px] place-items-center rounded-[8px] text-current hover:bg-text/7"
          >
            <X size={17} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
        </>
      }
    >
      {children}
    </NoticeLine>
  );
  return slot ? createPortal(notice, slot) : notice;
}
