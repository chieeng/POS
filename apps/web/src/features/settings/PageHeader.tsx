import type { ReactNode } from 'react';
import { PageTitle } from '@/components/page-chrome';

interface PageHeaderProps {
  title: ReactNode;
  /** A small grey word or two after the name in the top bar. */
  detail?: ReactNode;
  /** Where the back arrow in the top bar goes. */
  backTo: string;
  backLabel: string;
  /** Kept for the callers; on the phone layout the back arrow always shows. */
  alwaysBack?: boolean;
  /** Tags and buttons that went beside the old heading: a row at the top of the page. */
  children?: ReactNode;
}

/** A sub-page's name and back arrow, in the top bar (the owner, Dec 6, 2026). */
export function PageHeader({ title, detail, backTo, backLabel, children }: PageHeaderProps) {
  return (
    <>
      <PageTitle backTo={backTo} backLabel={backLabel} detail={detail}>
        {title}
      </PageTitle>
      {children && <div className="flex flex-wrap items-center gap-[10px]">{children}</div>}
    </>
  );
}
