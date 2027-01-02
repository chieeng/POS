import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { useSession } from '@/stores/session';
import {
  cleanUpRequestPhoto,
  describeApprovalError,
  outdatedNotice,
  useApprovalRequests,
  withdrawRequest,
} from './data';
import { useRequestContext } from './context';
import { AnsweredList, AnsweredRow, WaitingCard } from './RequestCard';
import { DoneNotice, PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';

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

  const waiting = requests.data.filter((request) => request.status === 'pending');
  const outdatedNow = outdatedNotice(waiting.filter(context.outdated), 'Withdraw');

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* How to ask sits behind (i); waiting requests are raised cards, answers are rows. */}
      <PageTitle
        detail={
          <InfoTip label="How to ask" align="end">
            {isSpecial
              ? 'Ask from the product, your stock-in, your sale or My attendance.'
              : 'Ask from your sale or My attendance.'}{' '}
            The Admin’s answer shows here.
          </InfoTip>
        }
      >
        My requests
      </PageTitle>
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      {error && <Alert variant="danger">{error}</Alert>}

      {requests.error ? (
        <ReloadNotice>My requests needs internet</ReloadNotice>
      ) : requests.loading || context.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : requests.data.length === 0 ? (
        <div className="flex flex-col gap-[4px] rounded-[16px] bg-surface p-[16px]">
          <p className="m-0 text-[16px] font-semibold">No requests yet</p>
          <p className="m-0 text-[14px] text-neutral-700">
            {isSpecial
              ? 'Ask from a product, stock-in, sale or My attendance.'
              : 'Ask from a sale or My attendance.'}
          </p>
        </div>
      ) : (
        <>
          {outdatedNow && <PageNotice variant="warn">{outdatedNow}</PageNotice>}
          {waiting.length > 0 && (
            <section aria-labelledby="requests-waiting" className="flex flex-col gap-[10px]">
              <h2 id="requests-waiting" className="font-body text-[16px] font-bold">
                Waiting for the Admin · {waiting.length}
              </h2>
              <ul className="m-0 flex list-none flex-col gap-[16px] p-0">
                {waiting.map((request) => (
                  <WaitingCard
                    key={request.id}
                    request={request}
                    context={context}
                    outdated={context.outdated(request)}
                    footer={
                      <Button
                        needsInternet
                        variant="secondary"
                        className="min-h-[48px] w-full text-[16px]"
                        disabled={busyId === request.id}
                        onClick={() => void withdraw(request.id)}
                        aria-label={`Withdraw: ${context.title(request).label}`}
                      >
                        {busyId === request.id ? 'Withdrawing…' : 'Withdraw'}
                      </Button>
                    }
                  />
                ))}
              </ul>
            </section>
          )}
          <AnsweredList
            title="Answered"
            requests={requests.data.filter((request) => request.status !== 'pending')}
          >
            {(request) => <AnsweredRow key={request.id} request={request} context={context} />}
          </AnsweredList>
        </>
      )}
    </div>
  );
}
