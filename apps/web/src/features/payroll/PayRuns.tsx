import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { manilaDay } from '@/features/attendance/clock';
import { parsePeso } from '@/features/drawer/data';
import { PesoInput } from '@/features/drawer/PesoInput';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import {
  addPayslipLine,
  createPayRun,
  daysText,
  deletePayRunDraft,
  describePayrollError,
  finalizePayRun,
  LINE_CATEGORIES,
  lineLabel,
  netText,
  nextRunStart,
  payRunPendingFixes,
  periodText,
  plural,
  recalculatePayRun,
  removePayslipLine,
  reopenPayRun,
  runTotal,
  usePayRun,
  usePayRuns,
  usePayslips,
  type PayRun,
  type Payslip,
  type PayslipLine,
  markPayslipPaid,
  paidText,
  undoPayslipPaid,
} from './data';

/** The page's one raised card; lists sit flat on the page (SRS 7.2, Round 3). */
const card =
  'flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const field =
  'min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-bg px-[12px] text-[15px]';
const heading = 'font-heading text-[16px] leading-[1.3]';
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
              className="flex min-h-[56px] items-center gap-[10px] rounded-[12px] bg-bg px-[14px] py-[10px] text-text no-underline"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">
                  Draft · {periodText(draft.periodStart, draft.periodEnd)}
                </span>
                <span className="block text-[13px] text-neutral-700">
                  Check each payslip, then finalize it.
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
          {last && (
            <Link
              to="/payroll/history"
              className="inline-flex min-h-11 items-center self-start rounded-[12px] border border-divider px-4 font-semibold text-[14px] text-text no-underline hover:bg-text/7"
            >
              Pay history
            </Link>
          )}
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
      <main className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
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
  const [version, setVersion] = useState(0);
  const runs = usePayRun(runId, version);
  const slips = usePayslips(runId, version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A result that needs a look (the numbers changed): stays until the next action.
  const [notice, setNotice] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'delete' | 'finalize' | 'reopen' | null>(null);
  const [lineFor, setLineFor] = useState<Payslip | null>(null);
  const [removing, setRemoving] = useState<{ slip: Payslip; line: PayslipLine } | null>(null);
  const [lineBusy, setLineBusy] = useState(false);
  const [paidFor, setPaidFor] = useState<{ slip: Payslip; undo: boolean } | null>(null);
  const [paidBusy, setPaidBusy] = useState(false);
  const [pendingFixes, setPendingFixes] = useState(0);
  const run = runs.data.find((r) => r.id === runId);
  const draft = run?.status === 'draft';

  // PAY-05: fix requests still waiting for a day in the run (a draft only).
  useEffect(() => {
    if (!draft) return;
    let live = true;
    payRunPendingFixes(runId).then(
      (count) => live && setPendingFixes(count),
      () => live && setPendingFixes(0),
    );
    return () => {
      live = false;
    };
  }, [draft, runId, version]);

  // The result line brought from "Create draft".
  const location = useLocation();
  const brought = (location.state as { done?: string } | null)?.done ?? null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (brought && shownFor !== location.key) {
    setShownFor(location.key);
    setDone(brought);
  }

  /** Runs one action; `work` returns the green result line, or nothing. */
  const act = async (work: () => Promise<string | void>) => {
    setError(null);
    setNotice(null);
    setDone(null);
    setBusy(true);
    try {
      const result = await work();
      if (result) setDone(result);
    } catch (caught) {
      setError(describePayrollError(caught));
    } finally {
      setBusy(false);
    }
  };

  const openSheet = (next: 'delete' | 'finalize' | 'reopen') => {
    setError(null);
    setSheet(next);
  };

  if (runs.loading || slips.loading) {
    return (
      <main className="px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <p className="text-neutral-700">Loading…</p>
      </main>
    );
  }
  if (!run) {
    return (
      <main className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <PageNotice variant="danger">
          {runs.error ? 'Could not load the pay run.' : 'This pay run is no longer here.'}
        </PageNotice>
      </main>
    );
  }

  const period = periodText(run.periodStart, run.periodEnd);
  const total = runTotal(slips.data);
  const openDays = slips.data.reduce((sum, slip) => sum + slip.openDays, 0);
  const noRate = slips.data.filter((slip) => slip.dailyRate === null && slip.dayCredit > 0);
  const negative = slips.data.filter((slip) => slip.net < 0);
  const today = manilaDay(new Date());
  const warnings = [
    pendingFixes > 0 &&
      `${plural(pendingFixes, 'attendance fix', 'attendance fixes')} waiting in Approvals for days in this run. Decide them first.`,
    openDays > 0 &&
      `${plural(openDays, 'day')} with no time out. Fix them in Attendance, then recalculate.`,
    noRate.length > 0 &&
      `No daily rate: ${noRate.map((slip) => slip.userName).join(', ')}. Set it, then recalculate.`,
    negative.length > 0 &&
      `Net below zero: ${negative.map((slip) => `${slip.userName} ${netText(slip.net)}`).join(', ')}.`,
  ].filter((text): text is string => Boolean(text));
  const toPay = slips.data.filter((slip) => slip.net > 0);
  const paidCount = toPay.filter((slip) => slip.paidOn !== null).length;
  const paidLine = toPay.length > 0 ? `Paid: ${paidCount} of ${toPay.length}.` : '';
  const blocked = pendingFixes > 0 || openDays > 0 || noRate.length > 0 || run.periodEnd >= today;

  const recalculate = () =>
    act(async () => {
      await recalculatePayRun(run.id);
      setVersion((v) => v + 1);
      return 'Worked out again from today’s attendance, rates and cash advances.';
    });

  const remove = () =>
    act(async () => {
      await deletePayRunDraft(run.id);
      navigate('/payroll', { state: { done: `The ${period} draft is deleted.` } });
    });

  const finalize = () =>
    act(async () => {
      const result = await finalizePayRun(run.id, total);
      setSheet(null);
      setVersion((v) => v + 1);
      if (result === 'changed') {
        setNotice(
          'The numbers changed since this page was opened (a fixed day, a new rate or advance). Check them, then finalize again.',
        );
        return;
      }
      return `The ${period} pay run is final. Its days and payslips are locked.`;
    });

  const reopen = (reason: string) =>
    act(async () => {
      await reopenPayRun(run.id, reason);
      setSheet(null);
      setVersion((v) => v + 1);
      return `The ${period} pay run is a draft again.`;
    });

  const removeLine = (slip: Payslip, line: PayslipLine) =>
    act(async () => {
      await removePayslipLine(line.id);
      setRemoving(null);
      setVersion((v) => v + 1);
      return `${lineLabel(line)} taken off ${slip.userName}’s payslip.`;
    });

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle backTo="/payroll" backLabel="Back to Payroll" detail={draft ? 'Draft' : 'Final'}>
        Pay run
      </PageTitle>
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      <section className={card} aria-label="Totals">
        <h2 className="font-body text-[15px] font-semibold">{period}</h2>
        <p className="text-[14px] text-neutral-700">
          {plural(slips.data.length, 'person', 'people')} · net total
        </p>
        <p className="font-heading text-[34px] leading-[1.15] tabular-nums">{netText(total)}</p>
        {draft ? (
          <div className="flex flex-wrap gap-[8px]">
            <Button
              size="md"
              disabled={busy || slips.data.length === 0}
              needsInternet
              onClick={() => openSheet('finalize')}
            >
              Finalize
            </Button>
            <Button
              variant="secondary"
              size="md"
              disabled={busy}
              needsInternet
              onClick={() => void recalculate()}
            >
              {busy && !sheet ? 'Working it out…' : 'Recalculate'}
            </Button>
            <Button variant="danger" size="md" disabled={busy} onClick={() => openSheet('delete')}>
              Delete draft
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-[8px]">
            <Button
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => openSheet('reopen')}
            >
              Reopen
            </Button>
          </div>
        )}
        <p className="text-[13px] text-neutral-700">
          {draft
            ? run.reopenedAt
              ? 'Reopened: it keeps the daily rates it was finished with. To use today’s rates, delete it and start the run again.'
              : 'Recalculate after a fixed attendance day, a new rate or a new advance.'
            : `Final: its attendance days and payslips are locked. Reopen it to change anything.${paidLine ? ` ${paidLine}` : ''}`}
        </p>
        {notice && <Alert variant="warn">{notice}</Alert>}
        {error && !sheet && !removing && <Alert variant="danger">{error}</Alert>}
      </section>

      {draft && warnings.length > 0 && (
        <section
          className="flex flex-col gap-[8px] rounded-[12px] bg-warn-bg p-[14px]"
          aria-labelledby="warnings-heading"
        >
          <h2 id="warnings-heading" className={heading}>
            Before you finalize
          </h2>
          <ul className="flex flex-col gap-[6px] text-[14px] text-warn-fg">
            {warnings.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </section>
      )}

      {slips.error ? (
        <PageNotice variant="danger">Could not load the payslips.</PageNotice>
      ) : slips.data.length === 0 ? (
        <p className="text-neutral-700">No staff in this pay run.</p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-divider border-y border-divider"
          aria-label="Payslips"
        >
          {slips.data.map((slip) => (
            <PayslipCard
              key={slip.id}
              slip={slip}
              draft={draft}
              busy={busy}
              onAdd={() => {
                setError(null);
                setLineFor(slip);
              }}
              onRemove={(line) => {
                setError(null);
                setRemoving({ slip, line });
              }}
              onPaid={(undo) => {
                setError(null);
                setPaidFor({ slip, undo });
              }}
            />
          ))}
        </ul>
      )}

      <Sheet open={sheet !== null} onOpenChange={(open) => !open && !busy && setSheet(null)}>
        <SheetContent aria-describedby={undefined}>
          {sheet === 'delete' && (
            <div className="flex flex-col gap-[14px]">
              <SheetTitle>Delete this draft?</SheetTitle>
              <p className={grey}>
                Its payslips go. Attendance, rates and cash advances stay as they are, and you can
                start the run again.
              </p>
              {error && <Alert variant="danger">{error}</Alert>}
              <Button
                variant="danger"
                size="lg"
                className="w-full"
                disabled={busy}
                needsInternet
                onClick={() => void remove()}
              >
                {busy ? 'Deleting…' : 'Delete draft'}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => setSheet(null)}
              >
                Keep it
              </Button>
            </div>
          )}
          {sheet === 'finalize' && (
            <div className="flex flex-col gap-[14px]">
              <SheetTitle>Finalize this pay run?</SheetTitle>
              <p className={grey}>
                The days from {period} and these payslips are locked. Cash advances taken off count
                as paid back. Only you can reopen it, with a reason.
              </p>
              <p className="text-[15px] font-semibold">
                {plural(slips.data.length, 'person', 'people')} · net total {netText(total)}
              </p>
              {run.periodEnd >= today && (
                <Alert variant="warn">
                  The last day of this run is today. Finalize it from tomorrow.
                </Alert>
              )}
              {warnings.length > 0 && (
                <Alert variant="warn">
                  <ul className="flex flex-col gap-[4px]">
                    {warnings.map((text) => (
                      <li key={text}>{text}</li>
                    ))}
                  </ul>
                </Alert>
              )}
              {error && <Alert variant="danger">{error}</Alert>}
              <Button
                size="lg"
                className="w-full"
                disabled={busy || blocked}
                needsInternet
                onClick={() => void finalize()}
              >
                {busy
                  ? 'Finalizing…'
                  : negative.length > 0
                    ? 'Finalize, net below zero'
                    : 'Finalize'}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => setSheet(null)}
              >
                Cancel
              </Button>
            </div>
          )}
          {sheet === 'reopen' && (
            <ReopenForm
              busy={busy}
              error={error}
              onReopen={(reason) => void reopen(reason)}
              onCancel={() => setSheet(null)}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={removing !== null} onOpenChange={(open) => !open && !busy && setRemoving(null)}>
        <SheetContent aria-describedby={undefined}>
          {removing && (
            <div className="flex flex-col gap-[14px]">
              <SheetTitle>Take this line off?</SheetTitle>
              <p className={grey}>
                {lineLabel(removing.line)}: {removing.line.kind === 'addition' ? '+' : '−'}
                {formatPeso(removing.line.amount)} on {removing.slip.userName}’s payslip.
              </p>
              {error && <Alert variant="danger">{error}</Alert>}
              <Button
                variant="danger"
                size="lg"
                className="w-full"
                disabled={busy}
                needsInternet
                onClick={() => void removeLine(removing.slip, removing.line)}
              >
                {busy ? 'Taking it off…' : 'Take it off'}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="w-full"
                disabled={busy}
                onClick={() => setRemoving(null)}
              >
                Keep it
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Sheet
        open={paidFor !== null}
        onOpenChange={(open) => !open && !paidBusy && setPaidFor(null)}
      >
        <SheetContent aria-describedby={undefined}>
          {paidFor && (
            <PaidForm
              slip={paidFor.slip}
              undo={paidFor.undo}
              periodStart={run.periodStart}
              onBusy={setPaidBusy}
              onCancel={() => setPaidFor(null)}
              onSaved={(message) => {
                setPaidBusy(false);
                setPaidFor(null);
                setNotice(null);
                setDone(message);
                setVersion((v) => v + 1);
              }}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet
        open={lineFor !== null}
        onOpenChange={(open) => !open && !lineBusy && setLineFor(null)}
      >
        <SheetContent aria-describedby={undefined}>
          {lineFor && (
            <LineForm
              slip={lineFor}
              onBusy={setLineBusy}
              onCancel={() => setLineFor(null)}
              onSaved={(message) => {
                setLineBusy(false);
                setLineFor(null);
                setNotice(null);
                setDone(message);
                setVersion((v) => v + 1);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </main>
  );
}

function PayslipCard({
  slip,
  draft,
  busy,
  onAdd,
  onRemove,
  onPaid,
}: {
  slip: Payslip;
  draft: boolean;
  busy: boolean;
  onAdd: () => void;
  onRemove: (line: PayslipLine) => void;
  /** Mark paid (false) or undo the mark (true); finalized runs only. */
  onPaid: (undo: boolean) => void;
}) {
  const advances = slip.lines.filter((line) => line.category === 'advance');
  const own = slip.lines.filter((line) => line.category !== 'advance');
  const additions = own.filter((line) => line.kind === 'addition');
  const deductions = own.filter((line) => line.kind === 'deduction');
  const ownLine = (line: PayslipLine) => (
    <li key={line.id} className="flex items-center gap-[8px]">
      <span className="min-w-0 flex-1">
        {lineLabel(line)}: {line.kind === 'addition' ? '+' : '−'}
        {formatPeso(line.amount)}
      </span>
      {draft && (
        <Button
          variant="ghost"
          size="touch"
          disabled={busy}
          needsInternet
          aria-label={`Remove ${lineLabel(line)} from ${slip.userName}`}
          onClick={() => onRemove(line)}
        >
          Remove
        </Button>
      )}
    </li>
  );
  return (
    <li
      className="flex flex-col gap-[8px] py-[14px]"
      aria-label={`${slip.userName}, net ${netText(slip.net)}`}
    >
      <div className="flex items-baseline gap-[10px]">
        <p className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{slip.userName}</p>
        <p className={`font-heading text-[20px] ${slip.net < 0 ? 'text-danger-fg' : ''}`}>
          {netText(slip.net)}
        </p>
      </div>
      <p className="text-[14px]">
        {slip.dailyRate === null
          ? `${daysText(slip)} · no daily rate yet`
          : `${daysText(slip)} × ${formatPeso(slip.dailyRate)} = ${formatPeso(slip.gross)}`}
      </p>
      {(slip.lateDeduction > 0 || slip.lines.length > 0) && (
        <ul className="flex flex-col gap-[2px] text-[14px]">
          {additions.map(ownLine)}
          {slip.lateDeduction > 0 && (
            <li>
              Late ({plural(slip.lateDays, 'day')}): −{formatPeso(slip.lateDeduction)}
            </li>
          )}
          {advances.map((line) => (
            <li key={line.id}>
              {lineLabel(line)}: −{formatPeso(line.amount)}
            </li>
          ))}
          {deductions.map(ownLine)}
        </ul>
      )}
      {slip.dailyRate === null && slip.dayCredit > 0 && (
        <p className="text-[13px] text-warn-fg">
          Set a daily rate on the Payroll page, then recalculate.
        </p>
      )}
      {slip.openDays > 0 && (
        <p className="text-[13px] text-warn-fg">
          {plural(slip.openDays, 'day')} with no time out: not paid until fixed.
        </p>
      )}
      {slip.net < 0 && (
        <p className="text-[13px] text-danger-fg">Net below zero: check the deductions.</p>
      )}
      {slip.overtimeMinutes > 0 && (
        <p className="text-[13px] text-neutral-700">
          Overtime {slip.overtimeMinutes} min (recorded, not paid).
        </p>
      )}
      {draft ? (
        <div>
          <Button variant="secondary" size="md" disabled={busy} onClick={onAdd}>
            Add or deduct
          </Button>
        </div>
      ) : (
        <>
          <p className="text-[13px] text-neutral-700">{paidText(slip)}</p>
          <div className="flex flex-wrap gap-[8px]">
            <Link
              to={`/payslips/${slip.id}`}
              className="inline-flex min-h-11 items-center rounded-[12px] border border-divider px-4 font-semibold text-[14px] text-text no-underline hover:bg-text/7"
            >
              Open payslip
            </Link>
            {slip.paidOn === null ? (
              slip.net > 0 && (
                <Button variant="secondary" size="md" disabled={busy} onClick={() => onPaid(false)}>
                  Mark paid
                </Button>
              )
            ) : (
              <Button variant="ghost" size="md" disabled={busy} onClick={() => onPaid(true)}>
                Undo paid
              </Button>
            )}
          </div>
        </>
      )}
    </li>
  );
}

const KINDS = [
  { value: 'addition', label: 'Add' },
  { value: 'deduction', label: 'Deduct' },
] as const;

/** PAY-03: an addition or a deduction on one draft payslip, with an amount and a note. */
function LineForm({
  slip,
  onSaved,
  onCancel,
  onBusy,
}: {
  slip: Payslip;
  onSaved: (message: string) => void;
  onCancel: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [kind, setKind] = useState<PayslipLine['kind']>('addition');
  const [category, setCategory] = useState<PayslipLine['category']>('bonus');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setOwnBusy] = useState(false);
  const setBusy = (next: boolean) => {
    setOwnBusy(next);
    onBusy(next);
  };
  const categories = LINE_CATEGORIES[kind];

  const submit = async () => {
    setError(null);
    const value = parsePeso(amount);
    if (value === null || value <= 0) {
      setError('Enter the amount, for example 500.');
      return;
    }
    if (!note.trim()) {
      setError('Add a note: what is it for?');
      return;
    }
    setBusy(true);
    try {
      await addPayslipLine({
        payslipId: slip.id,
        kind,
        category,
        amount: value,
        note: note.trim(),
      });
      onSaved(
        `${kind === 'addition' ? 'Added' : 'Deducted'} ${formatPeso(value)} ${kind === 'addition' ? 'to' : 'from'} ${slip.userName}’s pay.`,
      );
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
      <SheetTitle>{slip.userName}: add or deduct</SheetTitle>
      <p className={grey}>
        Cash advances (vale) come off by themselves; record them on the Payroll page.
      </p>
      <Segmented
        label="Add or deduct"
        options={KINDS}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setCategory(LINE_CATEGORIES[next][0].value);
        }}
      />
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="line-category" className="text-[13px]">
          What for
        </Label>
        <select
          id="line-category"
          value={category}
          onChange={(event) => setCategory(event.target.value as PayslipLine['category'])}
          className={field}
        >
          {categories.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="line-amount" className="text-[13px]">
          Amount
        </Label>
        <PesoInput
          id="line-amount"
          size="md"
          value={amount}
          placeholder="0.00"
          onChange={(event) => setAmount(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="line-note" className="text-[13px]">
          Note
        </Label>
        <Input
          id="line-note"
          size="touch"
          value={note}
          maxLength={200}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Saving…' : kind === 'addition' ? 'Add to pay' : 'Deduct from pay'}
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

/** PAY-06: reopening is the Owner's, with a reason (audit-logged). */
function ReopenForm({
  busy,
  error,
  onReopen,
  onCancel,
}: {
  busy: boolean;
  error: string | null;
  onReopen: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  return (
    <form
      className="flex flex-col gap-[14px]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!reason.trim()) {
          setMissing(true);
          return;
        }
        onReopen(reason.trim());
      }}
    >
      <SheetTitle>Reopen this pay run?</SheetTitle>
      <p className={grey}>
        It becomes a draft again: its days can be fixed and its payslips changed. Cash advances it
        took off count as not paid back until it is finalized again.
      </p>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="reopen-reason" className="text-[13px]">
          Reason
        </Label>
        <Input
          id="reopen-reason"
          size="touch"
          value={reason}
          maxLength={200}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {missing && <Alert variant="danger">Give a reason.</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Reopening…' : 'Reopen'}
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

const METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'gcash', label: 'GCash' },
] as const;

/** PAY-07: mark a finalized payslip paid (day, cash or GCash, reference), or undo the mark. */
function PaidForm({
  slip,
  undo,
  periodStart,
  onSaved,
  onCancel,
  onBusy,
}: {
  slip: Payslip;
  undo: boolean;
  periodStart: string;
  onSaved: (message: string) => void;
  onCancel: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const today = manilaDay(new Date());
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<'cash' | 'gcash'>('cash');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setOwnBusy] = useState(false);
  const setBusy = (next: boolean) => {
    setOwnBusy(next);
    onBusy(next);
  };

  const submit = async () => {
    setError(null);
    if (undo && !reason.trim()) {
      setError('Give a reason.');
      return;
    }
    if (!undo && (!paidOn || paidOn > today || paidOn < periodStart)) {
      setError('Choose the day it was paid: today or earlier, not before the pay run starts.');
      return;
    }
    if (!undo && method === 'gcash' && !reference.trim()) {
      setError('Type the GCash reference.');
      return;
    }
    setBusy(true);
    try {
      if (undo) {
        await undoPayslipPaid(slip.id, reason.trim());
        onSaved(`${slip.userName}’s payslip is no longer marked paid.`);
      } else {
        await markPayslipPaid({ payslipId: slip.id, paidOn, method, reference });
        onSaved(`${slip.userName}’s payslip is marked paid: ${netText(slip.net)}.`);
      }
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
      <SheetTitle>
        {undo ? `Undo paid: ${slip.userName}` : `Mark paid: ${slip.userName}`}
      </SheetTitle>
      <p className={grey}>
        {undo
          ? `${paidText(slip)}. The mark goes; the pay run stays final.`
          : 'This records the payment only. Cash paid out is not taken from the cash drawer.'}
      </p>
      <p className="text-[15px] font-semibold">Net pay {netText(slip.net)}</p>
      {undo ? (
        <>
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="unpaid-reason" className="text-[13px]">
              Reason
            </Label>
            <Input
              id="unpaid-reason"
              size="touch"
              value={reason}
              maxLength={200}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="paid-on" className="text-[13px]">
              Paid on
            </Label>
            <Input
              id="paid-on"
              type="date"
              size="touch"
              value={paidOn}
              min={periodStart}
              max={today}
              onChange={(event) => setPaidOn(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-[6px]">
            <span className="text-[13px] font-semibold">How</span>
            <Segmented
              label="How it was paid"
              options={METHODS}
              value={method}
              onChange={setMethod}
            />
          </div>
          <div className="flex flex-col gap-[6px]">
            <Label htmlFor="paid-reference" className="text-[13px]">
              {method === 'gcash' ? 'GCash reference' : 'Reference (if any)'}
            </Label>
            <Input
              id="paid-reference"
              size="touch"
              value={reference}
              maxLength={100}
              onChange={(event) => setReference(event.target.value)}
            />
          </div>
        </>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Saving…' : undo ? 'Undo paid' : 'Mark paid'}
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
