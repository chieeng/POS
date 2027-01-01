import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { InfoList } from '@/components/ui/info-list';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toPlan } from '@/features/sales/correction';
import { CorrectionMoney } from '@/features/sales/CorrectionCompare';
import { MONEY_CARD, MoneyLine } from '@/features/sales/MoneyLine';
import { useUsers } from '@/features/users/data';
import { useOnline } from '@/hooks/useOnline';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import {
  cleanUpRequestPhoto,
  decideApproval,
  describeApprovalError,
  formatWhen,
  outdatedNotice,
  useApprovalRequests,
  overLimitRequest,
  refundRequest,
  returnRefund,
  voidRefund,
  type ApprovalRequest,
} from './data';
import { useRequestContext, type RequestContext } from './context';
import { requestMoney } from './money';
import { AnsweredList, AnsweredRow, WaitingCard } from './RequestCard';
import { RequestDetails } from './RequestDetails';
import { DoneNotice, PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';

type Decision = { request: ApprovalRequest; approve: boolean } | null;

const STOCK_TYPES = ['stock_adjustment', 'stock_in_correction', 'stock_count'];

function approveTitle(request: ApprovalRequest): string {
  switch (request.type) {
    case 'sale_void':
      return 'Approve this void?';
    case 'sale_return':
      return 'Approve this return?';
    case 'sale_correction':
      return 'Approve this correction?';
    case 'credit_over_limit':
      return 'Allow this utang?';
    case 'credit_refund':
      return 'Give the money back?';
    case 'stock_count':
      return 'Approve this count?';
    case 'stock_in_correction':
      return request.after.delete === true ? 'Delete this stock-in?' : 'Approve this change?';
    default:
      return 'Approve this change?';
  }
}

/** What happens when it is approved, besides the money or the change shown above it. */
function approveWords(request: ApprovalRequest, asker: string): string {
  switch (request.type) {
    case 'sale_void':
      return 'Its items go back to stock.';
    case 'sale_return':
      return 'The items are taken back now.';
    case 'sale_correction':
      return 'The sale and its stock are corrected now.';
    case 'credit_over_limit':
      return `${asker} can sell up to this amount on utang, once, within 24 hours.`;
    case 'credit_refund':
      return refundRequest(request).method === 'cash'
        ? 'Give the cash now, then approve.'
        : 'Send it first, then type its reference.';
    case 'attendance_fix':
      return 'The day’s times change now.';
    case 'stock_count':
      return 'The stock becomes what was counted.';
    case 'stock_in_correction':
      return request.after.delete === true
        ? 'Its stock comes back out.'
        : 'The stock-in changes as requested.';
    case 'stock_adjustment':
      return 'The stock changes now.';
    default:
      return 'The product changes now.';
  }
}

function rejectWords(type: string): string {
  switch (type) {
    case 'sale_void':
    case 'sale_correction':
      return 'The sale stays as it is.';
    case 'sale_return':
      return 'Nothing is returned.';
    case 'credit_over_limit':
      return 'The sale can’t go on utang. The limit stays the same.';
    case 'credit_refund':
      return 'Nothing is given back; the store still owes it.';
    case 'attendance_fix':
      return 'The day stays as it is.';
    default:
      return STOCK_TYPES.includes(type)
        ? 'The stock stays as it is.'
        : 'The product stays as it is.';
  }
}

/** How much the Admin sends back by GCash or Maya (POS-10): its reference is asked for. */
function ewalletRefund(request: ApprovalRequest): number {
  switch (request.type) {
    case 'sale_void':
      return voidRefund(request).ewallet;
    case 'sale_return': {
      const { method, refund } = returnRefund(request);
      return method === 'gcash' || method === 'maya' ? refund : 0;
    }
    case 'credit_refund': {
      const { method, amount } = refundRequest(request);
      return method === 'cash' ? 0 : amount;
    }
    case 'sale_correction':
      return toPlan(request.after).ewalletBack;
    default:
      return 0;
  }
}

/** The name on the reference box: the one method when it is known. */
function giveBackBy(request: ApprovalRequest): string {
  const method =
    request.type === 'credit_refund'
      ? refundRequest(request).method
      : request.type === 'sale_return'
        ? returnRefund(request).method
        : null;
  return method === 'gcash' ? 'GCash' : method === 'maya' ? 'Maya' : 'GCash/Maya';
}

/** Small enough to show whole in the pop-up. */
const showsChange = ({ type }: ApprovalRequest) =>
  ['product_edit', 'stock_adjustment', 'attendance_fix'].includes(type);

/**
 * The first thing in the Approve pop-up: the money that moves, or for a small change the change
 * itself. A count or a stock-in can be long, and is on the card behind the pop-up.
 */
function WhatChanges({ request, context }: { request: ApprovalRequest; context: RequestContext }) {
  if (request.type === 'credit_over_limit') {
    const { amount, customer } = overLimitRequest(request);
    return (
      <div className={MONEY_CARD}>
        <MoneyLine label="Utang" note={`for ${customer}`} value={formatPeso(amount)} />
      </div>
    );
  }
  const money = requestMoney(request);
  if (money.length > 0 || request.type === 'sale_correction') {
    return (
      <div className={MONEY_CARD}>
        <CorrectionMoney moves={money} />
      </div>
    );
  }
  if (!showsChange(request)) return null;
  return (
    <div className={MONEY_CARD}>
      <p className="m-0 font-semibold [overflow-wrap:anywhere]">
        {context.title(request).label.split(' · ').slice(1).join(' · ')}
      </p>
      <InfoList>
        <RequestDetails request={request} context={context} outdated={false} />
      </InfoList>
    </div>
  );
}

/**
 * Approvals (SRS 3.9, APPR-03, APPR-04), the Owner only: pending requests first, each with what
 * it changes, the reason and who asked; Approve applies it exactly as asked, Reject changes
 * nothing. An outdated request (the product or stock-in changed since, or the sale's drawer
 * closed) can only be rejected; for a void the server says so when Approve is tried.
 */
export function ApprovalsPage() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const requests = useApprovalRequests();
  const online = useOnline();
  const context = useRequestContext();
  const users = useUsers(branchId);

  const [decision, setDecision] = useState<Decision>(null);
  const [note, setNote] = useState('');
  const [noting, setNoting] = useState(false);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const nameOf = (uid: string | null) =>
    (uid && users.data.find((user) => user.uid === uid)?.displayName) || 'Someone';

  const pending = requests.data.filter((request) => request.status === 'pending');
  const decided = requests.data.filter((request) => request.status !== 'pending');

  const open = (request: ApprovalRequest, approve: boolean) => {
    setNote('');
    setNoting(false);
    setReference('');
    setError(null);
    setNotice(null);
    setDecision({ request, approve });
  };

  const confirm = async () => {
    if (!decision) return;
    setBusy(true);
    setError(null);
    try {
      await decideApproval(
        decision.request.id,
        decision.approve,
        note,
        needsReference ? reference : null,
      );
      cleanUpRequestPhoto(decision.request, decision.approve ? 'approved' : 'rejected');
      setNotice(
        `${decision.approve ? 'Approved' : 'Rejected'}: ${context.title(decision.request).label.split(' · ')[0]}.`,
      );
      setDecision(null);
    } catch (caught) {
      setError(describeApprovalError(caught));
    } finally {
      setBusy(false);
    }
  };

  const loading = requests.loading || context.loading;
  // POS-10: approving a void of a sale paid partly by GCash/Maya records the refund's reference.
  const ewalletBack = decision ? ewalletRefund(decision.request) : 0;
  const needsReference = decision !== null && decision.approve && ewalletBack > 0;
  const outdatedNow = outdatedNotice(pending.filter(context.outdated), 'Reject');

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* Round 3: each waiting request is one raised decision card; decided ones are rows. */}
      <PageTitle
        detail={
          !loading && !requests.error && pending.length > 0
            ? `${pending.length} waiting`
            : undefined
        }
      >
        Approvals
      </PageTitle>
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}

      {requests.error ? (
        <ReloadNotice>Couldn&apos;t load the requests</ReloadNotice>
      ) : loading && !online ? (
        <PageNotice variant="offline">Approvals need the internet</PageNotice>
      ) : loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        <>
          {outdatedNow && <PageNotice variant="warn">{outdatedNow}</PageNotice>}
          <h2 className="sr-only">Waiting for you · {pending.length}</h2>
          {pending.length === 0 ? (
            <p className="m-0 flex min-h-[60px] items-center gap-[10px] rounded-[16px] bg-surface px-[16px] text-[15px] font-semibold">
              <Check
                size={18}
                strokeWidth={ICON_STROKE}
                className="flex-none text-accent-2-800"
                aria-hidden
              />
              Nothing to approve
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-[16px] p-0">
              {pending.map((request) => {
                const outdated = context.outdated(request);
                const title = context.title(request);
                return (
                  <WaitingCard
                    key={request.id}
                    request={request}
                    context={context}
                    asker={nameOf(request.requestedBy)}
                    outdated={outdated}
                    footer={
                      <div className="flex gap-[8px] [&>*]:min-h-[52px] [&>*]:flex-1 [&>*]:text-[16px]">
                        {/* An outdated request can only be rejected. */}
                        {!outdated && (
                          <Button
                            needsInternet
                            onClick={() => open(request, true)}
                            aria-label={`Approve: ${title.label}`}
                          >
                            Approve
                          </Button>
                        )}
                        <Button
                          needsInternet
                          variant="secondary"
                          onClick={() => open(request, false)}
                          aria-label={`Reject: ${title.label}`}
                        >
                          Reject
                        </Button>
                      </div>
                    }
                  />
                );
              })}
            </ul>
          )}

          <AnsweredList title="Decided" requests={decided}>
            {(request) => (
              <AnsweredRow
                key={request.id}
                request={request}
                context={context}
                asker={nameOf(request.requestedBy)}
                answered={
                  request.decidedAt
                    ? `${request.status === 'withdrawn' ? 'Withdrawn' : `By ${nameOf(request.decidedBy)}`}, ${formatWhen(request.decidedAt)}`
                    : undefined
                }
              />
            )}
          </AnsweredList>
        </>
      )}

      <Dialog open={decision !== null} onOpenChange={(next) => !next && !busy && setDecision(null)}>
        {decision && (
          <DialogContent>
            <DialogTitle>
              {decision.approve ? approveTitle(decision.request) : 'Reject this request?'}
            </DialogTitle>
            {decision.approve && <WhatChanges request={decision.request} context={context} />}
            {/* The change is in sight above: its words are for screen readers only. */}
            <DialogDescription
              className={decision.approve && showsChange(decision.request) ? 'sr-only' : undefined}
            >
              {decision.approve
                ? approveWords(decision.request, nameOf(decision.request.requestedBy))
                : rejectWords(decision.request.type)}
            </DialogDescription>
            {!decision.approve ? (
              <ReasonField
                id="owner-note"
                label={`Note to ${nameOf(decision.request.requestedBy)} (optional)`}
                options={USUAL.rejected}
                value={note}
                onChange={setNote}
              />
            ) : (
              noting && (
                <div>
                  <Label htmlFor="owner-note">
                    Note to {nameOf(decision.request.requestedBy)} (optional)
                  </Label>
                  <Input
                    id="owner-note"
                    value={note}
                    maxLength={200}
                    autoComplete="off"
                    autoFocus
                    onChange={(event) => setNote(event.target.value)}
                  />
                </div>
              )
            )}
            {needsReference && (
              <div>
                <Label htmlFor="refund-reference">
                  {giveBackBy(decision.request)} reference of the {formatPeso(ewalletBack)}
                </Label>
                <Input
                  id="refund-reference"
                  value={reference}
                  maxLength={60}
                  autoComplete="off"
                  onChange={(event) => setReference(event.target.value)}
                />
              </div>
            )}
            {decision.approve && !noting && (
              <Button
                variant="secondary"
                size="md"
                className="self-start"
                onClick={() => setNoting(true)}
              >
                <Plus size={16} strokeWidth={ICON_STROKE} aria-hidden />
                Add a note
              </Button>
            )}
            {error && <Alert variant="danger">{error}</Alert>}
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button needsInternet disabled={busy} onClick={() => void confirm()}>
                {busy ? 'Saving…' : decision.approve ? 'Approve' : 'Reject'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
