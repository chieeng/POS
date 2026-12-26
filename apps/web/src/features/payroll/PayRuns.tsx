import { SheetActions } from '@/components/ui/sheet';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RowArrow } from '@/components/ui/row-arrow';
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
import { PaidWords } from './PaidWords';

/** The page's one raised card; lists sit flat on the page (SRS 7.2, Round 3). */
const card =
  'flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const field =
  'min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-bg px-[12px] text-[15px]';
const heading = 'font-heading text-[16px] leading-[1.3]';
/** A row inside the raised card that opens a page. */
const cardRow =
  'flex min-h-[52px] items-center gap-[10px] border-t border-divider pt-[10px] text-[15px] text-text no-underline';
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
            <Link to={`/payroll/runs/${draft.id}`} className={cardRow}>
              <span className="min-w-0 flex-1 font-semibold">
                Draft · {periodText(draft.periodStart, draft.periodEnd)}
              </span>
              <RowArrow className="text-neutral-700" />
            </Link>
          )}
          {last && (
            <Link to="/payroll/history" className={cardRow}>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">Pay history</span>
                <span className="block text-[13px] text-neutral-700">
                  Last: {periodText(last.periodStart, last.periodEnd)}
                </span>
              </span>
              <RowArrow className="text-neutral-700" />
            </Link>
          )}
          {!draft && !last && <p className={grey}>No pay runs yet.</p>}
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
      setError('The first day is after the last day.');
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
        state: { done: 'Draft made. Check each payslip.' },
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
      <p className={grey}>Makes a draft payslip for each person. Nothing is final yet.</p>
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
      <SheetActions>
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
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Working it out…' : 'Create draft'}
        </Button>
      </SheetActions>
    </form>
  );
}

/** PAY-02: one pay run, with a card per payslip. Owner only, behind the Payroll switch. */
export function PayRunPage() {
  const on = useFeature('payroll');
  const { runId = '' } = useParams();
  if (!on) {
    return (
      <div className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <p className="text-neutral-700">Payroll is off. Turn it on in Settings &gt; Features.</p>
      </div>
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
      <div className="px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <p className="text-neutral-700">Loading…</p>
      </div>
    );
  }
  if (!run) {
    return (
      <div className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay run
        </PageTitle>
        <PageNotice variant="danger">
          {runs.error ? 'Could not load the pay run.' : 'This pay run is no longer here.'}
        </PageNotice>
      </div>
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
      `${plural(pendingFixes, 'attendance fix', 'attendance fixes')} waiting in Approvals`,
    openDays > 0 && `${plural(openDays, 'day')} with no time out, in Attendance`,
    noRate.length > 0 && `No daily rate: ${noRate.map((slip) => slip.userName).join(', ')}`,
    negative.length > 0 &&
      `Net below zero: ${negative.map((slip) => `${slip.userName} ${netText(slip.net)}`).join(', ')}`,
  ].filter((text): text is string => Boolean(text));
  const toPay = slips.data.filter((slip) => slip.net > 0);
  const paidCount = toPay.filter((slip) => slip.paidOn !== null).length;
  const paidLine = toPay.length > 0 ? ` · ${paidCount} of ${toPay.length} paid` : '';
  const blocked = pendingFixes > 0 || openDays > 0 || noRate.length > 0 || run.periodEnd >= today;

  const recalculate = () =>
    act(async () => {
      await recalculatePayRun(run.id);
      setVersion((v) => v + 1);
      return 'Worked out again.';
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
        setNotice('The numbers changed. Check, then finalize.');
        return;
      }
      return 'Final. Its days and payslips are locked.';
    });

  const reopen = (reason: string) =>
    act(async () => {
      await reopenPayRun(run.id, reason);
      setSheet(null);
      setVersion((v) => v + 1);
      return 'The pay run is a draft again.';
    });

  const removeLine = (slip: Payslip, line: PayslipLine) =>
    act(async () => {
      await removePayslipLine(line.id);
      setRemoving(null);
      setVersion((v) => v + 1);
      return `Taken off ${slip.userName}’s pay.`;
    });

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle backTo="/payroll" backLabel="Back to Payroll" detail={draft ? 'Draft' : 'Final'}>
        Pay run
      </PageTitle>
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      <section className={card} aria-label="Totals">
        <h2 className="font-body text-[15px] font-semibold">{period}</h2>
        <p className="text-[14px] text-neutral-700">
          {plural(slips.data.length, 'person', 'people')} · net total
          {draft && (
            <>
              {' '}
              <InfoTip label="When to recalculate">
                After a fixed attendance day, a new rate or a new advance.
              </InfoTip>
            </>
          )}
        </p>
        <p className="font-heading text-[34px] leading-[1.15] tabular-nums">{netText(total)}</p>
        {(!draft || run.reopenedAt) && (
          <p className="text-[13px] text-neutral-700">
            {draft ? (
              <>
                Reopened: keeps its old daily rates{' '}
                <InfoTip label="About the daily rates">
                  To use today’s rates, delete it and start the run again.
                </InfoTip>
              </>
            ) : (
              `Locked${paidLine}`
            )}
          </p>
        )}
        {draft ? (
          <div className="grid grid-cols-2 gap-x-[8px]">
            <Button
              size="md"
              disabled={busy || slips.data.length === 0 || blocked}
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
            <Button
              variant="quiet"
              size="touch"
              className="mt-[4px] justify-self-start px-0 text-danger-fg"
              disabled={busy}
              onClick={() => openSheet('delete')}
            >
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
        {notice && <Alert variant="warn">{notice}</Alert>}
        {error && !sheet && !removing && <Alert variant="danger">{error}</Alert>}
      </section>

      {draft && warnings.length > 0 && (
        <section
          className="flex flex-col gap-[8px] rounded-[16px] bg-warn-bg p-[16px]"
          aria-labelledby="warnings-heading"
        >
          <h2 id="warnings-heading" className={heading}>
            Before you finalize
          </h2>
          <ul className="-mb-[8px] flex flex-col divide-y divide-divider text-[14px] text-warn-fg">
            {warnings.map((text) => {
              const to = text.includes('Approvals')
                ? '/approvals'
                : text.includes('Attendance')
                  ? '/attendance'
                  : text.startsWith('No daily rate')
                    ? '/payroll'
                    : null;
              return (
                <li key={text}>
                  {to ? (
                    <Link
                      to={to}
                      className="flex min-h-[48px] items-center gap-[10px] text-warn-fg no-underline"
                    >
                      <span className="flex-1">{text}</span>
                      <b>Fix</b>
                      <RowArrow />
                    </Link>
                  ) : (
                    <span className="flex min-h-[48px] items-center">{text}</span>
                  )}
                </li>
              );
            })}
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
              <p className={grey}>Attendance, rates and cash advances stay as they are.</p>
              {error && <Alert variant="danger">{error}</Alert>}
              <SheetActions>
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  disabled={busy}
                  onClick={() => setSheet(null)}
                >
                  Keep it
                </Button>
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
              </SheetActions>
            </div>
          )}
          {sheet === 'finalize' && (
            <div className="flex flex-col gap-[14px]">
              <SheetTitle>Finalize this pay run?</SheetTitle>
              <p className={grey}>
                {period} is locked, and vale taken off counts as paid back. You can reopen it.
              </p>
              <p className="text-[15px] font-semibold">
                {plural(slips.data.length, 'person', 'people')} · net total {netText(total)}
              </p>
              {run.periodEnd >= today && (
                <Alert variant="warn">Finalize it after its last day is over.</Alert>
              )}
              {warnings.length > 0 && (
                <ul className="flex flex-col gap-[4px] text-[14px] text-warn-fg">
                  {warnings.map((text) => (
                    <li key={text}>{text}</li>
                  ))}
                </ul>
              )}
              {error && <Alert variant="danger">{error}</Alert>}
              <SheetActions>
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  disabled={busy}
                  onClick={() => setSheet(null)}
                >
                  Cancel
                </Button>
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
              </SheetActions>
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
              <SheetActions>
                <Button
                  variant="secondary"
                  size="lg"
                  className="w-full"
                  disabled={busy}
                  onClick={() => setRemoving(null)}
                >
                  Keep it
                </Button>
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
              </SheetActions>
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
    </div>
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
    <SlipLine
      key={line.id}
      label={lineLabel(line)}
      amount={`${line.kind === 'addition' ? '+' : '−'}${formatPeso(line.amount)}`}
    >
      {draft && (
        <Button
          variant="ghost"
          size="touch"
          className="-my-[8px] flex-none px-0"
          disabled={busy}
          needsInternet
          aria-label={`Remove ${lineLabel(line)} from ${slip.userName}`}
          onClick={() => onRemove(line)}
        >
          Remove
        </Button>
      )}
    </SlipLine>
  );
  return (
    <li
      className="flex flex-col gap-[8px] py-[14px]"
      aria-label={`${slip.userName}, net ${netText(slip.net)}`}
    >
      <div className="flex items-baseline gap-[10px]">
        <p className="min-w-0 flex-1 font-semibold break-words">{slip.userName}</p>
        <p className={`font-heading text-[20px] ${slip.net < 0 ? 'text-danger-fg' : ''}`}>
          {netText(slip.net)}
        </p>
      </div>
      <ul className="flex flex-col gap-[4px] text-[14px]">
        <SlipLine
          label={
            slip.dailyRate === null
              ? `${daysText(slip)} · no daily rate yet`
              : `${daysText(slip)} × ${formatPeso(slip.dailyRate)}`
          }
          amount={slip.dailyRate === null ? null : formatPeso(slip.gross)}
        />
        {additions.map(ownLine)}
        {slip.lateDeduction > 0 && (
          <SlipLine
            label={`Late (${plural(slip.lateDays, 'day')})`}
            amount={`−${formatPeso(slip.lateDeduction)}`}
          />
        )}
        {advances.map((line) => (
          <SlipLine key={line.id} label={lineLabel(line)} amount={`−${formatPeso(line.amount)}`} />
        ))}
        {deductions.map(ownLine)}
      </ul>
      {slip.openDays > 0 && (
        <p className="text-[13px] text-warn-fg">
          {plural(slip.openDays, 'day')} with no time out: not paid yet
        </p>
      )}
      {slip.overtimeMinutes > 0 && (
        <p className="text-[13px] text-neutral-700">
          Overtime {slip.overtimeMinutes} min, not paid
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
          {slip.paidOn !== null && (
            <p className="text-[13px] text-neutral-700">
              <PaidWords slip={slip} />
            </p>
          )}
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

/** One line of the pay: what it is, and its amount on the right edge. */
function SlipLine({
  label,
  amount,
  children,
}: {
  label: string;
  amount: string | null;
  children?: ReactNode;
}) {
  return (
    <li className="flex items-baseline gap-[10px]">
      <span className="min-w-0 flex-1 break-words">{label}</span>
      {children}
      {amount && <span className="flex-none tabular-nums">{amount}</span>}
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
      <p className={grey}>Vale comes off by itself; record it on the Payroll page.</p>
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
      <SheetActions>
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
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Saving…' : kind === 'addition' ? 'Add to pay' : 'Deduct from pay'}
        </Button>
      </SheetActions>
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
        It becomes a draft again. Vale it took off counts as not paid back until you finalize it.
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
      <SheetActions>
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
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Reopening…' : 'Reopen'}
        </Button>
      </SheetActions>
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
      setError('Choose a day from the run’s start to today.');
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
        onSaved(`Paid mark removed: ${slip.userName}.`);
      } else {
        await markPayslipPaid({ payslipId: slip.id, paidOn, method, reference });
        onSaved(`Marked paid: ${slip.userName}, ${netText(slip.net)}.`);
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
          ? `${paidText(slip)}. The pay run stays final.`
          : 'Only records the payment. No cash comes off the drawer.'}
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
      <SheetActions>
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
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Saving…' : undo ? 'Undo paid' : 'Mark paid'}
        </Button>
      </SheetActions>
    </form>
  );
}
