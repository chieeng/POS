import { useState } from 'react';
import { DoneNotice } from '@/components/page-chrome';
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
import {
  describeApprovalError,
  toRequest,
  withdrawRequest,
  type ApprovalRequest,
} from '@/features/approvals/data';
import { usePolled } from '@/hooks/usePolled';
import { supabase } from '@/lib/supabase';
import { manilaDay, type ClockState } from './clock';
import { DaysList, MONTH } from './RecentDays';
import { addDays, dayName, toDayRow, type DayRow } from './report';

type Json = Record<string, unknown>;

/**
 * The days of someone with the Attendance role (AUTH-07): one answer with their own days and their
 * own fix requests, asked again when they come back to the app. No table is read or watched. They
 * have no My requests page, so a waiting request is withdrawn here.
 */
export function OwnDays({
  uid,
  version,
  person,
  onAskFix,
  onToday,
}: {
  uid: string;
  version: string;
  person: ClockState['person'];
  onAskFix?: (day: string, anyDay?: boolean, missing?: 'in' | 'out') => void;
  onToday: (row: DayRow | null) => void;
}) {
  const today = manilaDay(new Date());
  const [withdrawn, setWithdrawn] = useState(0);
  const own = usePolled(
    `${uid}|${today}`,
    async () => {
      const { data, error } = await supabase.rpc('my_attendance', {
        p_from: addDays(today, 1 - MONTH),
        p_to: today,
      });
      if (error) throw error;
      const answer = data as { days: Json[]; requests: Json[] };
      return {
        days: answer.days.map(toDayRow),
        // Oldest first, so a later request for the same day takes the place of an earlier one.
        requests: answer.requests
          .map(toRequest)
          .sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0)),
      };
    },
    { version: `${version}-${withdrawn}` },
  );
  const [open, setOpen] = useState<ApprovalRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const dayOf = (request: ApprovalRequest) => String(request.after.workDate ?? '');
  const last = [...new Map((own.data?.requests ?? []).map((each) => [dayOf(each), each])).values()];
  const waiting = last.filter((request) => request.status === 'pending');
  const rejected = new Map(
    last
      .filter((request) => request.status === 'rejected')
      .map((request) => [dayOf(request), request.ownerNote ?? '']),
  );

  const withdraw = async () => {
    if (!open) return;
    setBusy(true);
    setError(null);
    try {
      await withdrawRequest(open.id);
      setOpen(null);
      setDone(true);
      setWithdrawn((n) => n + 1);
    } catch (caught) {
      setError(describeApprovalError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <DaysList
        rows={{
          data: own.data?.days ?? NONE,
          loading: !own.data && own.online && !own.failed,
          error: !own.data && (!own.online || own.failed),
        }}
        uid={uid}
        person={person}
        onAskFix={onAskFix}
        onToday={onToday}
        asked={waiting.map(dayOf)}
        rejected={rejected}
        askedMark={(day) => (
          <Button
            variant="secondary"
            size="md"
            className="px-[10px]"
            aria-label={`Fix asked, ${dayName(day)}`}
            onClick={() => {
              setError(null);
              setOpen(waiting.find((request) => dayOf(request) === day) ?? null);
            }}
          >
            Asked
          </Button>
        )}
      />
      {done && <DoneNotice onGone={() => setDone(false)}>Request withdrawn.</DoneNotice>}
      <Dialog open={open !== null} onOpenChange={(next) => !next && !busy && setOpen(null)}>
        <DialogContent>
          <DialogTitle>Fix asked for {open && dayName(dayOf(open))}</DialogTitle>
          <DialogDescription>Waiting for the Admin.</DialogDescription>
          {error && <Alert variant="danger">{error}</Alert>}
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary" size="md" disabled={busy}>
                Close
              </Button>
            </DialogClose>
            <Button needsInternet size="md" disabled={busy} onClick={() => void withdraw()}>
              {busy ? 'Withdrawing…' : 'Withdraw'}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </>
  );
}

const NONE: DayRow[] = [];
