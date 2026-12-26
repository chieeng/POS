import { ADJUSTMENT_LABELS, type AdjustmentType } from '@/features/stock/data';
import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import type { RequestContext } from './context';
import { requestAmount, type ApprovalRequest } from './data';
import { RequestDetails } from './RequestDetails';
import { StatusTag } from './StatusTag';

/**
 * One request on My requests and Approvals (the owner, Dec 6, 2026). Waiting: a raised card,
 * its title and status on one line, who and when small under it, then the aligned grid with
 * the money as the one big number. Answered: one short row with the answer and the Owner's
 * note; the grid opens with "Details" (Dec 24, 2026: the list was a wall of old details).
 */
export function RequestCard({
  request,
  context,
  outdated,
  waiting,
  top,
  sub,
  answered,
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
  /** Answered: who answered and when, first in the details. */
  answered?: string;
  /** The outdated warning, when there is one. */
  notice?: ReactNode;
  /** Withdraw, or Approve and Reject. */
  footer?: ReactNode;
}) {
  // A corrected sale is all money, so it is never folded.
  const [open, setOpen] = useState(request.type === 'sale_correction');
  const amount = requestAmount(request);
  const detailsId = useId();
  const title = context.title(request);
  // "Return · TT-…" shows as "Return", with the receipt on the small line under it.
  const [head, ...rest] = title.label.split(' · ');
  // "Jun Reyes, Dec 24" is only "Dec 24" on Jun's own request: the card already says who asked.
  const asker = `${(top ?? sub).split(' · ')[0]}, `;
  const about = rest.join(' · ');
  // My requests has no `top`: every one is mine, so my own name is left out.
  const own = !top && request.type === 'attendance_fix' ? about.replace(/^[^,]+, /, '') : about;
  const subLine = [own.startsWith(asker) ? own.slice(asker.length) : own, sub]
    .filter(Boolean)
    .join(' · ');
  return (
    <li
      className={
        waiting
          ? 'flex flex-col gap-[4px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]'
          : 'flex flex-col gap-[3px] border-b border-divider py-[12px] last:border-b-0'
      }
    >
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
        {/* The Owner's waiting list says "3 waiting" once, at the top; each card repeats nothing. */}
        {top && (
          <span className="flex-none pt-[3px] text-[12.5px] text-neutral-700">
            {top.split(' · ').at(-1)}
          </span>
        )}
        {!(top && !outdated) && <StatusTag status={request.status} outdated={outdated} />}
      </div>
      {waiting ? (
        (top || subLine) && (
          <SubLine>
            {[top && `By ${top.split(' · ')[0]}`, subLine].filter(Boolean).join(' · ')}
          </SubLine>
        )
      ) : (
        <div className="flex items-center gap-[10px]">
          <span className="min-w-0 flex-1">
            {amount !== null && (
              <span className="block text-[14px] font-semibold tabular-nums">
                {formatPeso(amount)}
              </span>
            )}
            <SubLine>{subLine}</SubLine>
          </span>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailsId}
            aria-label={`Details: ${title.label}`}
            onClick={() => setOpen((value) => !value)}
            className="-my-[8px] flex min-h-[44px] flex-none items-center gap-[4px] text-[13px] font-semibold text-neutral-800 hover:text-text"
          >
            Details
            <ChevronDown
              size={15}
              strokeWidth={ICON_STROKE}
              className={cn('-mr-[3px] transition-transform', open && 'rotate-180')}
              aria-hidden
            />
          </button>
        </div>
      )}
      {notice && <div className="mt-[6px]">{notice}</div>}
      {!waiting && request.ownerNote && (
        <span className="text-[13.5px] [overflow-wrap:anywhere]">Owner: {request.ownerNote}</span>
      )}
      {(waiting || open) && (
        <InfoList
          id={detailsId}
          compact={!waiting}
          className={waiting ? 'mt-[8px] border-t border-divider pt-[12px]' : 'mt-[6px]'}
        >
          <RequestDetails request={request} context={context} outdated={outdated} />
          {/* An adjustment without a note has its type as the reason, said right above. */}
          {!(
            request.type === 'stock_adjustment' &&
            request.reason === ADJUSTMENT_LABELS[request.after.type as AdjustmentType]
          ) && <InfoRow label="Reason">{request.reason}</InfoRow>}
          {waiting && request.ownerNote && <InfoRow label="Owner">{request.ownerNote}</InfoRow>}
          {answered && <InfoRow label="Answered">{answered}</InfoRow>}
        </InfoList>
      )}
      {footer && (
        <div className={waiting ? 'mt-[10px] border-t border-divider pt-[6px]' : ''}>{footer}</div>
      )}
    </li>
  );
}

function SubLine({ children }: { children: ReactNode }) {
  return (
    <span className="text-[12.5px] [overflow-wrap:anywhere] text-neutral-700">{children}</span>
  );
}
