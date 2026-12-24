import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { useSession } from '@/stores/session';
import {
  cleanUpRequestPhoto,
  describeApprovalError,
  formatWhen,
  useApprovalRequests,
  withdrawRequest,
} from './data';
import { useRequestContext } from './context';
import { RequestCard } from './RequestCard';
import { DoneNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';

/**
 * My requests (APPR-05): what this user asked for, its status and the Owner's note, live.
 * A pending request can be withdrawn; an outdated one needs a new request.
 */
export function MyRequestsPage() {
  const isSpecial = useSession((s) => s.user?.role === 'special_sales');
  const requests = useApprovalRequests();
  const context = useRequestContext();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const withdraw = async (id: string) => {
    setBusyId(id);
    setError(null);
    setNotice(null);
    try {
      await withdrawRequest(id);
      const request = requests.data.find((row) => row.id === id);
      if (request) cleanUpRequestPhoto(request, 'withdrawn');
      setNotice('Request withdrawn.');
    } catch (caught) {
      setError(describeApprovalError(caught));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* Round 3: how to ask sits behind (i); waiting requests are raised, answers are rows. */}
      <PageTitle
        detail={
          <InfoTip label="How to ask" align="end">
            {isSpecial
              ? 'To ask for a change, open the product (“Request a change”, “Request an adjustment”), your stock-in (“Request a correction”) or your sale (“Void the sale”, “Return items”), or My attendance (“Fix ›”).'
              : 'To ask for a void or a return, open your sale in My sales (“Void the sale”, “Return items”). To fix a day, open My attendance (“Fix ›”).'}{' '}
            The Owner decides; you see the answer here.
          </InfoTip>
        }
      >
        My requests
      </PageTitle>
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      {error && <Alert variant="danger">{error}</Alert>}

      {requests.error ? (
        <ReloadNotice>Couldn&apos;t load your requests</ReloadNotice>
      ) : requests.loading || context.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : requests.data.length === 0 ? (
        <p className="text-neutral-700">You have not made any requests yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-[12px] p-0">
          {requests.data.map((request) => {
            const outdated = request.status === 'pending' && context.outdated(request);
            const waiting = request.status === 'pending';
            return (
              <RequestCard
                key={request.id}
                request={request}
                context={context}
                outdated={outdated}
                waiting={waiting}
                sub={formatWhen(request.createdAt)}
                notice={
                  outdated && (
                    <p className="m-0 text-[13.5px] font-semibold text-warn-fg">
                      {request.type === 'stock_in_correction'
                        ? 'The stock-in changed since. Withdraw it.'
                        : 'The product changed since. Withdraw it.'}
                    </p>
                  )
                }
                footer={
                  waiting && (
                    <div className="-mb-[10px] flex justify-end">
                      <Button
                        needsInternet
                        variant="ghost"
                        className="min-h-[44px] px-0 font-bold text-text underline underline-offset-[3px] hover:bg-transparent"
                        disabled={busyId === request.id}
                        onClick={() => void withdraw(request.id)}
                      >
                        {busyId === request.id ? 'Withdrawing…' : 'Withdraw'}
                      </Button>
                    </div>
                  )
                }
              />
            );
          })}
        </ul>
      )}
    </div>
  );
}
