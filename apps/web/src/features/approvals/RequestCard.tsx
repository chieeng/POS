import { ADJUSTMENT_LABELS, type AdjustmentType } from '@/features/stock/data';
import { ChevronDown } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { RowArrow } from '@/components/ui/row-arrow';
import { Whole } from '@/components/ui/whole';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import type { RequestContext } from './context';
import { formatDay, formatWhen, requestAmount, type ApprovalRequest } from './data';
import { RequestDetails } from './RequestDetails';
import { StatusTag } from './StatusTag';

interface RequestProps {
  request: ApprovalRequest;
  context: RequestContext;
  /** Who asked, on Approvals; on My requests every one is mine. */
  asker?: string;
}

/** ATT-17: a fix from the second store says which; the main store says nothing. */
const storeOf = (request: ApprovalRequest) =>
  typeof request.after.store === 'string' ? request.after.store : null;

/** What it is ("Return") and what it is about: the receipt, product, customer or day. */
function useWords({ request, context, asker }: RequestProps) {
  const { label, to } = context.title(request);
  const [head = '', ...rest] = label.split(' · ');
  let about = rest.join(' · ');
  if (request.type === 'attendance_fix') {
    // "Jun Reyes, Dec 24" is only "Dec 24" on Jun's own request: the card already says who asked.
    about = asker
      ? about.startsWith(`${asker}, `)
        ? about.slice(asker.length + 2)
        : about
      : about.replace(/^[^,]+, /, '');
  }
  return { label, to, head, about };
}

const OPEN_WORDS: Partial<Record<ApprovalRequest['type'], string>> = {
  stock_count: 'See the counts',
  stock_in_correction: 'See the stock-in',
};

/** The row that opens the sale, product, customer or day: full width, with an arrow. */
function AboutRow(props: RequestProps) {
  const { label, to, about } = useWords(props);
  return (
    <Link
      to={to}
      aria-label={label}
      className="flex min-h-[48px] items-center gap-[10px] border-y border-divider text-[14.5px] font-semibold text-text no-underline"
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <Whole>{about || (OPEN_WORDS[props.request.type] ?? 'Open')}</Whole>
      </span>
      <RowArrow />
    </Link>
  );
}

/** An adjustment without a note has its type as the reason, said right above. */
const saysReason = (request: ApprovalRequest) =>
  !(
    request.type === 'stock_adjustment' &&
    request.reason === ADJUSTMENT_LABELS[request.after.type as AdjustmentType]
  );

/**
 * A waiting request, on Approvals and My requests: what it is, who and when; the row that opens
 * what it is about; the money or the change; the reason; then its buttons.
 */
export function WaitingCard({
  outdated,
  footer,
  ...props
}: RequestProps & { outdated: boolean; footer: ReactNode }) {
  const { request, context, asker } = props;
  const { head } = useWords(props);
  return (
    <li className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]">
      <div className="flex items-start justify-between gap-[10px]">
        <div className="min-w-0">
          <h3 className="font-body text-[17px] leading-[1.3] font-bold">{head}</h3>
          <Small>
            {[asker, storeOf(request), formatWhen(request.createdAt)].filter(Boolean).join(' · ')}
          </Small>
        </div>
        {outdated && <StatusTag status={request.status} outdated />}
      </div>
      <AboutRow {...props} />
      <InfoList>
        <RequestDetails request={request} context={context} outdated={outdated} />
        {saysReason(request) && <InfoRow label="Reason">{request.reason}</InfoRow>}
      </InfoList>
      {footer}
    </li>
  );
}

/**
 * An answered request: one row with the amount, the answer and the Admin's note. The whole row
 * opens the rest (Dec 24, 2026: the list was a wall of old details).
 */
export function AnsweredRow({ answered, ...props }: RequestProps & { answered?: string }) {
  const { request, context, asker } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const { head, about } = useWords(props);
  const amount = requestAmount(request);
  // A corrected sale is all money (Dec 24, 2026), so its row says the total before and after.
  const money =
    request.type === 'sale_correction'
      ? `${formatPeso(Number(request.before.total ?? 0))} → ${formatPeso(Number(request.after.total ?? 0))}`
      : amount === null
        ? null
        : formatPeso(amount);
  // A receipt number is long and says little here: it is in the details.
  const subject = 'receiptNo' in request.after ? '' : about;
  return (
    <li className="border-b border-divider last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => setOpen((value) => !value)}
        className="flex min-h-[60px] w-full items-center gap-[10px] py-[10px] text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[14.5px] font-semibold">{head}</span>
          <Small>
            {[subject, asker, storeOf(request)].filter(Boolean).map((part) => `${part} · `)}
            <span className="whitespace-nowrap">{formatDay(request.createdAt)}</span>
          </Small>
          {request.ownerNote && (
            <span className="text-[13.5px] [overflow-wrap:anywhere]">
              Admin: {request.ownerNote}
            </span>
          )}
        </span>
        <span className="flex flex-none flex-col items-end gap-[2px]">
          {money && <span className="text-[14.5px] font-semibold tabular-nums">{money}</span>}
          <StatusTag status={request.status} small />
        </span>
        <ChevronDown
          size={18}
          strokeWidth={ICON_STROKE}
          className={cn(
            '-mr-[3.5px] flex-none text-neutral-700 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {open && (
        <div id={detailsId} className="flex flex-col gap-[12px] pb-[14px]">
          <AboutRow {...props} />
          <InfoList compact>
            <RequestDetails request={request} context={context} outdated={false} />
            {saysReason(request) && <InfoRow label="Reason">{request.reason}</InfoRow>}
            <InfoRow label="Asked on">{formatWhen(request.createdAt)}</InfoRow>
            {answered && <InfoRow label="Answered">{answered}</InfoRow>}
          </InfoList>
        </div>
      )}
    </li>
  );
}

function Small({ children }: { children: ReactNode }) {
  return (
    <span className="block text-[13px] leading-[1.4] [overflow-wrap:anywhere] text-neutral-700">
      {children}
    </span>
  );
}

const SHOWN = 5;

/** The answered requests in one card, the newest few first; the rest are one tap away. */
export function AnsweredList({
  title,
  requests,
  children,
}: {
  title: string;
  requests: ApprovalRequest[];
  children: (request: ApprovalRequest) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const id = useId();
  if (requests.length === 0) return null;
  return (
    <section aria-labelledby={id} className="rounded-[16px] bg-surface px-[16px] pt-[14px]">
      <h2 id={id} className="font-body text-[16px] font-bold">
        {title}
      </h2>
      <ul className="m-0 flex list-none flex-col p-0">
        {(all ? requests : requests.slice(0, SHOWN)).map(children)}
      </ul>
      {!all && requests.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="flex min-h-[52px] w-full items-center gap-[10px] border-t border-divider text-left text-[14.5px] font-semibold"
        >
          <span className="flex-1">Show all {requests.length}</span>
          <ChevronDown
            size={18}
            strokeWidth={ICON_STROKE}
            className="-mr-[3.5px] flex-none text-neutral-700"
            aria-hidden
          />
        </button>
      )}
    </section>
  );
}
