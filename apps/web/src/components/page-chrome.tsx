import { ChevronLeft } from 'lucide-react';
import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { cn, ICON_STROKE } from '@/lib/utils';
import { PageChromeContext } from './page-chrome-context';
import { Alert, type AlertProps } from './ui/alert';

interface PageTitleProps {
  children: ReactNode;
  /** A small grey word or two after the name, such as today's date or "3 waiting". */
  detail?: ReactNode;
  /** Sub-pages: the back arrow before the name goes here. */
  backTo?: string;
  backLabel?: string;
}

/**
 * The page's name, in the top bar (the owner, Dec 6, 2026): no big heading on the page. A
 * sub-page shows a back arrow before it ("‹ Chips Classic"). One line; long names end in "…".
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
          className="-ml-[10px] grid size-[44px] flex-none place-items-center rounded-full text-text no-underline hover:bg-text/7"
        >
          <ChevronLeft size={22} strokeWidth={ICON_STROKE} aria-hidden />
        </Link>
      )}
      <h1
        className={cn(
          'min-w-0 truncate leading-[1.2]',
          inBar ? 'font-heading text-[20px]' : 'flex-1 text-[24px]',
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
 * the same place and style (the owner, Dec 6, 2026). Form errors stay by their form.
 */
export function PageNotice(props: AlertProps) {
  const { notices: slot } = useContext(PageChromeContext);
  const notice = <Alert {...props} />;
  return slot ? createPortal(notice, slot) : notice;
}
