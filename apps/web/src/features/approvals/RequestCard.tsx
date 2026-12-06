import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { cn } from '@/lib/utils';
import type { RequestContext } from './context';
import type { ApprovalRequest } from './data';
import { RequestDetails } from './RequestDetails';
import { StatusTag } from './StatusTag';

/**
 * One request on My requests and Approvals (the owner, Dec 6, 2026). Waiting: a raised card,
 * its title and status on one line, who and when small under it, then the aligned grid with
 * the money as the one big number. Answered: the same grid as a plain row, smaller.
 */
export function RequestCard({
  request,
  context,
  outdated,
  waiting,
  top,
  sub,
  notice,
  footer,
}: {
  request: ApprovalRequest;
  context: RequestContext;
  outdated: boolean;
  waiting: boolean;
  /** A small line above the title, such as "Test Two · Dec 6, 10:18 AM" on Approvals. */
  top?: string;
  /** The small grey line under the title: the receipt or product, and when. */
  sub: string;
  /** The outdated warning, when there is one. */
  notice?: ReactNode;
  /** Withdraw, or Approve and Reject. */
  footer?: ReactNode;
}) {
  const title = context.title(request);
  // "Return · TT-…" shows as "Return", with the receipt on the small line under it.
  const [head, ...rest] = title.label.split(' · ');
  const subLine = [rest.join(' · '), sub].filter(Boolean).join(' · ');
  return (
    <li
      className={
        waiting
          ? 'flex flex-col gap-[4px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]'
          : 'flex flex-col gap-[3px] border-b border-divider py-[12px] last:border-b-0'
      }
    >
      {top && <span className="text-[12.5px] text-neutral-700">{top}</span>}
      <div className="flex items-start gap-[10px]">
        <Link
          to={title.to}
          aria-label={title.label}
          className={cn(
            'min-w-0 flex-1 font-bold text-text underline decoration-1 underline-offset-[3px] [overflow-wrap:anywhere]',
            waiting ? 'text-[16px]' : 'text-[14.5px]',
          )}
        >
          {head}
        </Link>
        <StatusTag status={request.status} outdated={outdated} />
      </div>
      {subLine && (
        <span className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">{subLine}</span>
      )}
      {notice && <div className="mt-[6px]">{notice}</div>}
      <InfoList
        compact={!waiting}
        className={waiting ? 'mt-[8px] border-t border-divider pt-[12px]' : 'mt-[6px]'}
      >
        <RequestDetails request={request} context={context} outdated={outdated} />
        <InfoRow label="Reason">{request.reason}</InfoRow>
        {request.ownerNote && <InfoRow label="Owner">{request.ownerNote}</InfoRow>}
      </InfoList>
      {footer && (
        <div className={waiting ? 'mt-[10px] border-t border-divider pt-[6px]' : ''}>{footer}</div>
      )}
    </li>
  );
}
