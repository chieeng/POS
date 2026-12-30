import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fullPayment } from '@/features/credit/data';
import { moneyMoves, toPlan } from '@/features/sales/correction';
import { useUsers } from '@/features/users/data';
import { useOnline } from '@/hooks/useOnline';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import {
  cleanUpRequestPhoto,
  decideApproval,
  describeApprovalError,
  formatWhen,
  useApprovalRequests,
  overLimitRequest,
  refundRequest,
  returnRefund,
  voidRefund,
  type ApprovalRequest,
} from './data';
import { useRequestContext } from './context';
import { RequestCard } from './RequestCard';
import { DoneNotice, PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';

type Decision = { request: ApprovalRequest; approve: boolean } | null;

/**
 * Approvals (SRS 3.9, APPR-03, APPR-04), the Owner only: pending requests first, each with what
 * it changes, the reason and who asked; Approve applies it exactly as asked, Reject changes
 * nothing. Product edits, stock adjustments, stock-in corrections and sale voids. An outdated
 * request (the product or stock-in changed since, or the sale's drawer closed) can only be
 * rejected; for a void the server says so when Approve is tried.
 */
const STOCK_TYPES = ['stock_adjustment', 'stock_in_correction', 'stock_count'];

/** What an approval changes, by request type (the dialog named "the product" for every type). */
function approvedThing(type: string): string {
  if (type === 'attendance_fix') return 'The day’s times change';
  if (STOCK_TYPES.includes(type)) return 'The stock changes';
  return 'The product changes';
}

function keptThing(type: string): string {
  if (type === 'attendance_fix') return 'The day stays';
  if (STOCK_TYPES.includes(type)) return 'The stock stays';
  return 'The product stays';
}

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
  const isVoid = decision?.request.type === 'sale_void';
  const isReturn = decision?.request.type === 'sale_return';
  const over =
    decision?.request.type === 'credit_over_limit' ? overLimitRequest(decision.request) : null;
  const ret = decision && isReturn ? returnRefund(decision.request) : null;
  // Utang money given back (Dec 23, 2026): approving hands it over now.
  const giveBack =
    decision?.request.type === 'credit_refund' ? refundRequest(decision.request) : null;
  const correction =
    decision?.request.type === 'sale_correction' ? toPlan(decision.request.after) : null;
  const correctionMoney =
    decision && correction
      ? moneyMoves(correction, decision.request.after.methodFixed === true)
      : [];
  const ewalletBack = decision
    ? isVoid
      ? voidRefund(decision.request).ewallet
      : ret && ret.method !== 'cash' && ret.method !== 'credit'
        ? ret.refund
        : giveBack
          ? giveBack.method === 'cash'
            ? 0
            : giveBack.amount
          : (correction?.ewalletBack ?? 0)
    : 0;
  const needsReference = decision !== null && decision.approve && ewalletBack > 0;

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* Round 3: each waiting request is one raised decision card; decided ones are rows. */}
      <PageTitle detail={!loading && !requests.error ? `${pending.length} waiting` : undefined}>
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
          <h2 className="sr-only">Waiting for you · {pending.length}</h2>
          {pending.length === 0 ? (
            <p className="text-neutral-700">Nothing is waiting for your approval.</p>
          ) : (
            <ul className="flex flex-col gap-[12px]">
              {pending.map((request) => {
                const outdated = context.outdated(request);
                const title = context.title(request);
                return (
                  <RequestCard
                    key={request.id}
                    request={request}
                    context={context}
                    outdated={outdated}
                    waiting
                    top={`${nameOf(request.requestedBy)} · ${formatWhen(request.createdAt)}`}
                    sub=""
                    notice={
                      outdated && (
                        <p className="m-0 text-[13.5px] font-semibold text-warn-fg">
                          {request.type === 'stock_in_correction'
                            ? 'The stock-in changed since. Reject it.'
                            : 'The product changed since. Reject it.'}
                        </p>
                      )
                    }
                    footer={
                      <div className="grid grid-cols-2 gap-[8px] pt-[6px]">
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
                    }
                  />
                );
              })}
            </ul>
          )}

          {decided.length > 0 && (
            <>
              <h2 className="mt-[6px] text-[13.5px] font-bold text-neutral-700">Decided</h2>
              <ul className="m-0 flex list-none flex-col p-0">
                {decided.map((request) => (
                  <RequestCard
                    key={request.id}
                    request={request}
                    context={context}
                    outdated={false}
                    waiting={false}
                    sub={`${nameOf(request.requestedBy)} · ${formatWhen(request.createdAt)}`}
                    answered={
                      request.decidedAt
                        ? `${request.status === 'withdrawn' ? 'Withdrawn' : `By ${nameOf(request.decidedBy)}`}, ${formatWhen(request.decidedAt)}`
                        : undefined
                    }
                  />
                ))}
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
                    : correction
                      ? 'Approve this correction?'
                      : over
                        ? 'Allow this utang?'
                        : giveBack
                          ? 'Give the money back?'
                          : 'Approve this change?'
                : 'Reject this request?'}
            </DialogTitle>
            <DialogDescription>
              {giveBack
                ? decision.approve
                  ? giveBack.method === 'cash'
                    ? `Give ${giveBack.customer} ${formatPeso(fullPayment(giveBack.amount, 'cash'))} cash from today’s drawer now, then approve.`
                    : `Send ${giveBack.customer} ${formatPeso(giveBack.amount)} by ${giveBack.method === 'gcash' ? 'GCash' : 'Maya'} first, then enter its reference.`
                  : 'Nothing is given back; the store still owes it.'
                : over
                  ? decision.approve
                    ? `${nameOf(decision.request.requestedBy)} can sell up to ${formatPeso(over.amount)} on utang to ${over.customer}, once, within 24 hours.`
                    : 'The sale can’t go on utang. The limit stays the same.'
                  : correction
                    ? decision.approve
                      ? `The corrected sale takes its place now, and the stock moves by the difference. ${
                          correctionMoney.length === 0
                            ? 'No money moves.'
                            : `${correctionMoney.map((move) => `${move.label} ${move.value} (${move.note})`).join('. ')}.`
                        }`
                      : 'The sale stays as it is.'
                    : ret
                      ? decision.approve
                        ? `The items are taken back now.${ret.method === 'cash' ? ` Give back ${formatPeso(ret.cashRefund ?? ret.refund)} cash from today’s drawer.` : ret.method === 'credit' ? ` ${formatPeso(ret.refund)} comes off the utang; no cash moves.` : ''}`
                        : 'Nothing is returned.'
                      : isVoid
                        ? decision.approve
                          ? `Its items go back to stock.${voidRefund(decision.request).cash > 0 ? ` Give back ${formatPeso(voidRefund(decision.request).cash)} cash from today’s drawer.` : ''}${voidRefund(decision.request).credit > 0 ? ` ${formatPeso(voidRefund(decision.request).credit)} comes off what ${voidRefund(decision.request).customer} owes.` : ''}`
                          : 'The sale stays as it is.'
                        : decision.approve
                          ? `${approvedThing(decision.request.type)} as requested.`
                          : `${keptThing(decision.request.type)} as it is.`}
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
                  <Label htmlFor="owner-note" className="text-[13px]">
                    Note to {nameOf(decision.request.requestedBy)} (optional)
                  </Label>
                  <Input
                    id="owner-note"
                    value={note}
                    maxLength={200}
                    autoComplete="off"
                    autoFocus
                    onChange={(event) => setNote(event.target.value)}
                    className="min-h-[48px] bg-bg text-[15px]"
                  />
                </div>
              )
            )}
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
                  className="min-h-[48px] bg-bg text-[15px]"
                />
              </div>
            )}
            {decision.approve && !noting && (
              <Button
                variant="quiet"
                size="touch"
                className="-my-[6px] self-start px-0"
                onClick={() => setNoting(true)}
              >
                Add a note
              </Button>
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
