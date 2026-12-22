import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { manilaDay } from '@/features/attendance/clock';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import {
  createPayRun,
  daysText,
  deletePayRunDraft,
  describePayrollError,
  netText,
  nextRunStart,
  periodText,
  plural,
  recalculatePayRun,
  usePayRuns,
  usePayslips,
  type PayRun,
  type Payslip,
} from './data';

const card = 'flex flex-col gap-[10px] rounded-[24px] bg-surface px-[18px] py-[16px]';
const heading = 'font-body text-[12px] font-bold tracking-[0.08em] text-neutral-700 uppercase';
const grey = 'text-[13.5px] text-neutral-700';

/**
 * PAY-01: the Payroll page's "Pay runs" card. The open draft, if any; otherwise a new run for
 * a range of days, starting the day after the last run's end.
 */
export function PayRunsCard() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const runs = usePayRuns(branchId, 0);
  const [open, setOpen] = useState(false);
  // The sheet can't be closed while the draft is being made.
  const [busy, setBusy] = useState(false);
  const draft = runs.data.find((run) => run.status === 'draft');
  const last = runs.data.find((run) => run.status === 'finalized');

  return (
    <section className={card} aria-labelledby="runs-heading">
      <div className="flex items-center gap-[10px]">
        <h2 id="runs-heading" className={`${heading} flex-1`}>
          Pay runs
        </h2>
        {!draft && !runs.loading && (
          <Button size="md" onClick={() => setOpen(true)}>
            New pay run
          </Button>
        )}
      </div>
      {runs.loading ? (
        <p className="text-neutral-700">Loading…</p>
      ) : runs.error ? (
        <p className="text-danger-fg">Could not load the pay runs.</p>
      ) : (
        <>
          {draft && (
            <Link
              to={`/payroll/runs/${draft.id}`}
              className="flex min-h-[56px] items-center gap-[10px] rounded-[16px] bg-bg px-[14px] py-[10px] text-text no-underline"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">
                  Draft · {periodText(draft.periodStart, draft.periodEnd)}
                </span>
                <span className="block text-[13px] text-neutral-700">
                  Not finalized yet. Open it to check each payslip.
                </span>
              </span>
              <span aria-hidden className="text-[20px]">
                ›
              </span>
            </Link>
          )}
          <p className="text-[13px] text-neutral-700">
            {last
              ? `Last finalized run: ${periodText(last.periodStart, last.periodEnd)}.`
              : 'No finalized pay run yet.'}
          </p>
        </>
      )}
      <Sheet open={open} onOpenChange={(next) => (next || !busy) && setOpen(next)}>
        <SheetContent aria-describedby={undefined}>
          {open && <NewRunForm runs={runs.data} onCancel={() => setOpen(false)} onBusy={setBusy} />}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function NewRunForm({
  runs,
  onCancel,
  onBusy,
}: {
  runs: readonly PayRun[];
  onCancel: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const navigate = useNavigate();
  const today = manilaDay(new Date());
  const [start, setStart] = useState(() => nextRunStart(runs) ?? `${today.slice(0, 8)}01`);
  const [end, setEnd] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setOwnBusy] = useState(false);
  const setBusy = (next: boolean) => {
    setOwnBusy(next);
    onBusy(next);
  };

  const submit = async () => {
    setError(null);
    if (!start || !end || start > end) {
      setError('The first day must be on or before the last day.');
      return;
    }
    if (end > today) {
      setError('The last day can’t be after today.');
      return;
    }
    setBusy(true);
    try {
      const id = await createPayRun(start, end);
      onBusy(false);
      navigate(`/payroll/runs/${id}`, {
        state: { done: `Draft made for ${periodText(start, end)}. Check each payslip.` },
      });
    } catch (caught) {
      setError(describePayrollError(caught));
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-[14px]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SheetTitle>New pay run</SheetTitle>
      <p className={grey}>
        A draft payslip for each staff member, from their closed attendance days, daily rate and
        cash advances. Nothing is final until you finalize it.
      </p>
      <div className="grid grid-cols-2 gap-[10px]">
        <div className="flex flex-col gap-[6px]">
          <Label htmlFor="run-start" className="text-[13px]">
            First day
          </Label>
          <Input
            id="run-start"
            type="date"
            size="touch"
            value={start}
            max={today}
            onChange={(event) => setStart(event.target.value)}
          />
        </div>
        <div className="flex flex-col gap-[6px]">
          <Label htmlFor="run-end" className="text-[13px]">
            Last day
          </Label>
          <Input
            id="run-end"
            type="date"
            size="touch"
            value={end}
            max={today}
            onChange={(event) => setEnd(event.target.value)}
          />
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Working it out…' : 'Create draft'}
      </Button>
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="w-full"
        disabled={busy}
        onClick={onCancel}
      >
        Cancel
      </Button>
    </form>
  );
}

/** PAY-02: one pay run, with a card per payslip. Owner only, behind the Payroll switch. */
export function PayRunPage() {
  const on = useFeature('payroll');
  const { runId = '' } = useParams();
  if (!on) {
    return (
      <main className="flex flex-col gap-[12px] p-[16px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <p className="text-neutral-700">Payroll is off. Turn it on in Settings &gt; Features.</p>
      </main>
    );
  }
  return <PayRunView runId={runId} />;
}

function PayRunView({ runId }: { runId: string }) {
  const navigate = useNavigate();
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const [version, setVersion] = useState(0);
  const runs = usePayRuns(branchId, version);
  const slips = usePayslips(runId, version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const run = runs.data.find((r) => r.id === runId);

  // The result line brought from "Create draft".
  const location = useLocation();
  const brought = (location.state as { done?: string } | null)?.done ?? null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (brought && shownFor !== location.key) {
    setShownFor(location.key);
    setDone(brought);
  }

  const recalculate = async (id: string) => {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      await recalculatePayRun(id);
      setVersion((v) => v + 1);
      setDone('Worked out again from today’s attendance, rates and cash advances.');
    } catch (caught) {
      setError(describePayrollError(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string, period: string) => {
    setDeleteError(null);
    setBusy(true);
    try {
      await deletePayRunDraft(id);
      navigate('/payroll', { state: { done: `The ${period} draft is deleted.` } });
    } catch (caught) {
      setDeleteError(describePayrollError(caught));
      setBusy(false);
    }
  };

  if (runs.loading || slips.loading) {
    return (
      <main className="p-[16px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <p className="text-neutral-700">Loading…</p>
      </main>
    );
  }
  if (!run) {
    return (
      <main className="flex flex-col gap-[12px] p-[16px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <PageNotice variant="danger">
          {runs.error ? 'Could not load the pay run.' : 'This pay run is no longer here.'}
        </PageNotice>
      </main>
    );
  }

  const total = slips.data.reduce((sum, slip) => sum + slip.net, 0);
  const draft = run.status === 'draft';
  const period = periodText(run.periodStart, run.periodEnd);

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[14px] pb-[24px]">
      <PageTitle backTo="/payroll" backLabel="Back to Payroll" detail={draft ? 'Draft' : 'Final'}>
        {period}
      </PageTitle>
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      <section className={card} aria-label="Totals">
        <p className="text-[14px] text-neutral-700">
          {plural(slips.data.length, 'person', 'people')} · net total
        </p>
        <p className="font-heading text-[28px]">{netText(total)}</p>
        {draft && (
          <div className="flex flex-wrap gap-[8px]">
            <Button
              variant="secondary"
              size="md"
              disabled={busy}
              needsInternet
              onClick={() => void recalculate(run.id)}
            >
              {busy ? 'Working it out…' : 'Recalculate'}
            </Button>
            <Button
              variant="danger"
              size="md"
              disabled={busy}
              onClick={() => {
                setDeleteError(null);
                setConfirmDelete(true);
              }}
            >
              Delete draft
            </Button>
          </div>
        )}
        {draft && (
          <p className="text-[13px] text-neutral-700">
            Recalculate after a fixed attendance day, a new rate or a new advance.
          </p>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
      </section>

      {slips.error ? (
        <PageNotice variant="danger">Could not load the payslips.</PageNotice>
      ) : slips.data.length === 0 ? (
        <p className="text-neutral-700">No staff in this pay run.</p>
      ) : (
        <ul className="flex flex-col gap-[10px]" aria-label="Payslips">
          {slips.data.map((slip) => (
            <PayslipCard key={slip.id} slip={slip} />
          ))}
        </ul>
      )}

      <Sheet
        open={confirmDelete}
        onOpenChange={(next) => (next || !busy) && setConfirmDelete(next)}
      >
        <SheetContent aria-describedby={undefined}>
          <div className="flex flex-col gap-[14px]">
            <SheetTitle>Delete this draft?</SheetTitle>
            <p className={grey}>
              Its payslips go. Attendance, rates and cash advances stay as they are, and you can
              start the run again.
            </p>
            {deleteError && <Alert variant="danger">{deleteError}</Alert>}
            <Button
              variant="danger"
              size="lg"
              className="w-full"
              disabled={busy}
              needsInternet
              onClick={() => void remove(run.id, period)}
            >
              {busy ? 'Deleting…' : 'Delete draft'}
            </Button>
            <Button
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
            >
              Keep it
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}

function PayslipCard({ slip }: { slip: Payslip }) {
  const advances = slip.lines.filter((line) => line.category === 'advance');
  return (
    <li className={card} aria-label={`${slip.userName}, net ${netText(slip.net)}`}>
      <div className="flex items-baseline gap-[10px]">
        <p className="min-w-0 flex-1 truncate font-semibold">{slip.userName}</p>
        <p className={`font-heading text-[20px] ${slip.net < 0 ? 'text-danger-fg' : ''}`}>
          {netText(slip.net)}
        </p>
      </div>
      <p className="text-[14px]">
        {slip.dailyRate === null
          ? `${daysText(slip)} · no daily rate yet`
          : `${daysText(slip)} × ${formatPeso(slip.dailyRate)} = ${formatPeso(slip.gross)}`}
      </p>
      {(slip.lateDeduction > 0 || advances.length > 0) && (
        <ul className="flex flex-col gap-[2px] text-[14px]">
          {slip.lateDeduction > 0 && (
            <li>
              Late ({plural(slip.lateDays, 'day')}): −{formatPeso(slip.lateDeduction)}
            </li>
          )}
          {advances.map((line) => (
            <li key={line.id}>
              Vale{line.note ? ` · ${line.note}` : ''}: −{formatPeso(line.amount)}
            </li>
          ))}
        </ul>
      )}
      {slip.dailyRate === null && (
        <p className="text-[13px] text-warn-fg">
          Set a daily rate on the Payroll page, then recalculate.
        </p>
      )}
      {slip.openDays > 0 && (
        <p className="text-[13px] text-warn-fg">
          {plural(slip.openDays, 'day')} with no time out: not paid until fixed.
        </p>
      )}
      {slip.overtimeMinutes > 0 && (
        <p className="text-[13px] text-neutral-700">
          Overtime {slip.overtimeMinutes} min (recorded, not paid).
        </p>
      )}
    </li>
  );
}
