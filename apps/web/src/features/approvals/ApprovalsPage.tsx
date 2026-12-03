import { useState } from 'react';
import { Link } from 'react-router-dom';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ProductPhoto } from '@/features/catalog/ProductPhoto';
import { useUsers } from '@/features/users/data';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import {
  cleanUpRequestPhoto,
  decideApproval,
  describeApprovalError,
  formatWhen,
  useApprovalRequests,
  returnRefund,
  voidRefund,
  type ApprovalRequest,
} from './data';
import { useRequestContext } from './context';
import { RequestDetails } from './RequestDetails';
import { StatusTag } from './StatusTag';

type Decision = { request: ApprovalRequest; approve: boolean } | null;

/**
 * Approvals (SRS 3.9, APPR-03, APPR-04), the Owner only: pending requests first, each with what
 * it changes, the reason and who asked; Approve applies it exactly as asked, Reject changes
 * nothing. Product edits, stock adjustments, stock-in corrections and sale voids. An outdated
 * request (the product or stock-in changed since, or the sale's drawer closed) can only be
 * rejected; for a void the server says so when Approve is tried.
 */
/** What an approval changes, by request type (the dialog named "the product" for every type). */
function approvedThing(type: string): string {
  if (type === 'attendance_fix') return 'The day’s times change';
  if (type === 'stock_adjustment' || type === 'stock_in_correction') return 'The stock changes';
  return 'The product changes';
}

function keptThing(type: string): string {
  if (type === 'attendance_fix') return 'The day stays';
  if (type === 'stock_adjustment' || type === 'stock_in_correction') return 'The stock stays';
  return 'The product stays';
}

export function ApprovalsPage() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const requests = useApprovalRequests();
  const context = useRequestContext();
  const users = useUsers(branchId);

  const [decision, setDecision] = useState<Decision>(null);
  const [note, setNote] = useState('');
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
        `${decision.approve ? 'Approved' : 'Rejected'}: ${context.title(decision.request).label}.`,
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
  const isVoid = decision?.request.type === 'sale_void';
  const isReturn = decision?.request.type === 'sale_return';
  const ret = decision && isReturn ? returnRefund(decision.request) : null;
  const ewalletBack = decision
    ? isVoid
      ? voidRefund(decision.request).ewallet
      : ret && ret.method !== 'cash'
        ? ret.refund
        : 0
    : 0;
  const needsReference = decision !== null && decision.approve && ewalletBack > 0;

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* Round 3: each waiting request is one raised decision card; decided ones are rows. */}
      <div className="flex items-baseline gap-[10px]">
        <h1 className="flex-1 text-[24px]">Approvals</h1>
        {!loading && !requests.error && (
          <span className="text-[14px] text-neutral-700">{pending.length} waiting</span>
        )}
      </div>
      {notice && (
        <p role="status" className="px-[4px] text-[14px] text-neutral-800">
          {notice}
        </p>
      )}

      {requests.error ? (
        <Alert variant="danger">
          <b>Couldn&apos;t load the requests.</b> Check your connection and reload.
        </Alert>
      ) : loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        <>
          <h2 className="sr-only">Waiting for you · {pending.length}</h2>
          {pending.length === 0 ? (
            <p className="px-[4px] text-neutral-700">Nothing is waiting for your approval.</p>
          ) : (
            <ul className="flex flex-col gap-[12px]">
              {pending.map((request) => {
                const outdated = context.outdated(request);
                const title = context.title(request);
                return (
                  <li
                    key={request.id}
                    className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
                  >
                    <div className="flex items-center gap-[12px]">
                      {request.productId && (
                        <ProductPhoto
                          productId={request.productId}
                          photoKey={context.productById.get(request.productId)?.photoKey}
                          size={200}
                          className="size-[44px] rounded-[12px]"
                        />
                      )}
                      <div className="flex min-w-0 flex-col gap-[2px]">
                        <span className="text-[13px] text-neutral-700">
                          {nameOf(request.requestedBy)} · {formatWhen(request.createdAt)}
                        </span>
                        <Link to={title.to} className="text-[16px] font-bold">
                          {title.label}
                        </Link>
                      </div>
                    </div>
                    {outdated && (
                      <Alert variant="warn">
                        <span>
                          <b>Outdated:</b>{' '}
                          {request.type === 'stock_in_correction'
                            ? 'this stock-in was corrected since this request.'
                            : 'the product changed since this request.'}{' '}
                          It can only be rejected; {nameOf(request.requestedBy)} can make a new one.
                        </span>
                      </Alert>
                    )}
                    <RequestDetails request={request} context={context} outdated={outdated} />
                    <p className="m-0 rounded-[12px] bg-neutral-200 px-[14px] py-[10px] text-[14px] [overflow-wrap:anywhere]">
                      <span className="text-neutral-700">Reason: </span>
                      {request.reason}
                    </p>
                    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-[8px]">
                      <Button
                        needsInternet
                        className="min-h-[48px] w-full px-[16px]"
                        disabled={outdated}
                        onClick={() => open(request, true)}
                        aria-label={`Approve: ${title.label}`}
                      >
                        Approve
                      </Button>
                      <Button
                        needsInternet
                        variant="secondary"
                        className="min-h-[48px] w-full border-transparent bg-neutral-200 px-[16px]"
                        onClick={() => open(request, false)}
                        aria-label={`Reject: ${title.label}`}
                      >
                        Reject
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {decided.length > 0 && (
            <>
              <h2 className="mt-[6px] text-[13.5px] font-bold text-neutral-700">Decided</h2>
              <ul className="m-0 flex list-none flex-col p-0">
                {decided.map((request) => {
                  return (
                    <li
                      key={request.id}
                      className="flex min-h-[56px] flex-col justify-center gap-[3px] border-b border-divider py-[10px] text-[14px] last:border-b-0"
                    >
                      <span className="flex flex-wrap items-center gap-[8px]">
                        <b>{context.title(request).label}</b>
                        <StatusTag status={request.status} />
                      </span>
                      <span className="text-[12.5px] text-neutral-700">
                        {nameOf(request.requestedBy)} asked {formatWhen(request.createdAt)}
                        {request.decidedAt &&
                          ` · ${request.status === 'withdrawn' ? 'withdrawn' : `by ${nameOf(request.decidedBy)}`} ${formatWhen(request.decidedAt)}`}
                      </span>
                      {request.ownerNote && (
                        <span className="text-[13px]">Note: {request.ownerNote}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      <Dialog open={decision !== null} onOpenChange={(next) => !next && !busy && setDecision(null)}>
        {decision && (
          <DialogContent>
            <DialogTitle>
              {decision.approve
                ? isVoid
                  ? 'Approve this void?'
                  : isReturn
                    ? 'Approve this return?'
                    : 'Approve this change?'
                : 'Reject this request?'}
            </DialogTitle>
            <DialogDescription>
              {ret
                ? decision.approve
                  ? `The items are taken back now: back to stock or set aside as damaged.${ret.method === 'cash' ? ` Give back ${formatPeso(ret.cashRefund ?? ret.refund)} cash from today’s drawer.` : ''}`
                  : 'Nothing is returned.'
                : isVoid
                  ? decision.approve
                    ? `The sale is voided now and its items go back to stock.${voidRefund(decision.request).cash > 0 ? ` Give back ${formatPeso(voidRefund(decision.request).cash)} cash from today’s drawer.` : ''}`
                    : 'The sale stays as it is.'
                  : decision.approve
                    ? `${approvedThing(decision.request.type)} exactly as requested, now.`
                    : `${keptThing(decision.request.type)} as it is.`}{' '}
              {nameOf(decision.request.requestedBy)} sees your decision and note.
            </DialogDescription>
            <div>
              <Label htmlFor="owner-note" className="text-[13px]">
                Note (optional)
              </Label>
              <Input
                id="owner-note"
                value={note}
                maxLength={200}
                autoComplete="off"
                onChange={(event) => setNote(event.target.value)}
                className="min-h-[46px] bg-bg text-[15px]"
              />
            </div>
            {needsReference && (
              <div>
                <Label htmlFor="refund-reference" className="text-[13px]">
                  Reference of the {formatPeso(ewalletBack)} GCash/Maya refund you sent
                </Label>
                <Input
                  id="refund-reference"
                  value={reference}
                  maxLength={60}
                  autoComplete="off"
                  onChange={(event) => setReference(event.target.value)}
                  className="min-h-[46px] bg-bg text-[15px]"
                />
              </div>
            )}
            {error && <Alert variant="danger">{error}</Alert>}
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                className="min-h-[46px] px-[22px]"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? 'Saving…' : decision.approve ? 'Approve' : 'Reject'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
