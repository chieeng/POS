import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { SheetActions } from '@/components/ui/sheet';
import { Pencil } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert, AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RowArrow } from '@/components/ui/row-arrow';
import { ChoiceChips } from '@/components/ui/choice-chips';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { StatusBadge } from '@/components/ui/status-badge';
import { manilaDay } from '@/features/attendance/clock';
import { parsePeso } from '@/features/drawer/data';
import { PesoInput } from '@/features/drawer/PesoInput';
import { useWorkPlaces } from '@/features/store/places';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { cn } from '@/lib/utils';
import { useSession } from '@/stores/session';
import {
  addPayslipLine,
  createPayRun,
  daysText,
  dayText,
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
  undoPayslipPaid,
} from './data';
import { card, grey, heading, listCard, page, rowLink } from './look';
import { PaidWords } from './PaidWords';
import { PayrollOff } from './PayrollOff';

/** A pop-up's main amount: one white block at its top. */
const MONEY = 'rounded-[16px] bg-surface px-[16px] py-[12px]';

/**
 * PAY-01: the Payroll page's "Pay runs" card. The open draft, if any; otherwise a new run for
 * a range of days, starting the day after the last run's end.
 */
export function PayRunsCard({ placeId = null }: { placeId?: string | null }) {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const all = usePayRuns(branchId, 0);
  // PAY-10: one draft per store, and a run starts after that store's last one.
  const runs = { ...all, data: all.data.filter((run) => run.placeId === placeId) };
  const [open, setOpen] = useState(false);
  // The sheet can't be closed while the draft is being made.
  const [busy, setBusy] = useState(false);
  const draft = runs.data.find((run) => run.status === 'draft');
  const last = runs.data.find((run) => run.status === 'finalized');

  return (
    <section className={card} aria-labelledby="runs-heading">
      {/* What didn't load is not shown as "none". */}
      {runs.error && <PageNotice variant="danger">Couldn’t load the pay runs.</PageNotice>}
      <div className="flex items-center gap-[10px]">
        <h2 id="runs-heading" className={`${heading} flex-1`}>
          Pay run
        </h2>
        {draft && (
          <StatusBadge tone="pending" icon={Pencil}>
            Draft
          </StatusBadge>
        )}
      </div>
      {runs.loading ? (
        <p className="text-neutral-700">Loading…</p>
      ) : (
        <>
          {draft ? (
            <>
              <p className="font-heading text-[26px] leading-[1.15]">
                {periodText(draft.periodStart, draft.periodEnd)}
              </p>
              <Button asChild size="lg">
                <Link to={`/payroll/runs/${draft.id}`}>Open draft</Link>
              </Button>
            </>
          ) : (
            !runs.error && (
              <Button size="lg" onClick={() => setOpen(true)}>
                New pay run
              </Button>
            )
          )}
          {last && (
            <Link to="/payroll/history" className={`${rowLink} -mb-[12px] border-t border-divider`}>
              <span className="min-w-0 flex-1 text-[15px] font-semibold">Pay history</span>
              <span className="flex-none text-[13px] text-neutral-700">
                Last: {periodText(last.periodStart, last.periodEnd)}
              </span>
              <RowArrow className="text-neutral-700" />
            </Link>
          )}
        </>
      )}
      <Sheet open={open} onOpenChange={(next) => (next || !busy) && setOpen(next)}>
        <SheetContent aria-describedby={undefined}>
          {open && (
            <NewRunForm
              runs={runs.data}
              placeId={placeId}
              onCancel={() => setOpen(false)}
              onBusy={setBusy}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function NewRunForm({
  runs,
  placeId,
  onCancel,
  onBusy,
}: {
  runs: readonly PayRun[];
  placeId: string | null;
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
      const id = await createPayRun(start, end, placeId);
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
  if (!on) return <PayrollOff title="Pay run" backTo="/payroll" />;
  return <PayRunView runId={runId} />;
}

type RunSheet = 'checks' | 'delete' | 'finalize' | 'reopen';

/** One thing to look at before finalizing, and the page where it is fixed. */
interface Check {
  title: string;
  detail: string;
  to?: string;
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
  const [sheet, setSheet] = useState<RunSheet | null>(null);
  const [lineFor, setLineFor] = useState<Payslip | null>(null);
  const [removing, setRemoving] = useState<{ slip: Payslip; line: PayslipLine } | null>(null);
  const [lineBusy, setLineBusy] = useState(false);
  const [paidFor, setPaidFor] = useState<{ slip: Payslip; undo: boolean } | null>(null);
  const [paidBusy, setPaidBusy] = useState(false);
  const [pendingFixes, setPendingFixes] = useState(0);
  const run = runs.data.find((r) => r.id === runId);
  const draft = run?.status === 'draft';
  const places = useWorkPlaces();
  // PAY-10: a run of the second store says so; the main store's look as before.
  const store = places.data.find((place) => place.id === run?.placeId)?.name;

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

  const openSheet = (next: RunSheet) => {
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
          {runs.error ? 'Couldn’t load the pay run.' : 'This pay run is no longer here.'}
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
  const ended = run.periodEnd < today;
  const checks: Check[] = [
    pendingFixes > 0 && {
      title: plural(pendingFixes, 'attendance fix', 'attendance fixes'),
      detail: 'Waiting in Approvals',
      to: '/approvals',
    },
    openDays > 0 && {
      title: `${plural(openDays, 'day')} with no time out`,
      detail: 'Fix in Attendance',
      to: '/attendance',
    },
    noRate.length > 0 && {
      title: 'No daily rate',
      detail: noRate.map((slip) => slip.userName).join(', '),
      to: '/payroll',
    },
    negative.length > 0 && {
      title: 'Net pay below zero',
      detail: negative.map((slip) => `${slip.userName} ${netText(slip.net)}`).join(', '),
    },
    !ended && {
      title: 'Not over yet',
      detail: `Finalize after its last day, ${dayText(run.periodEnd)}`,
    },
  ].filter((check): check is Check => Boolean(check));
  const toPay = slips.data.filter((slip) => slip.net > 0);
  const paidCount = toPay.filter((slip) => slip.paidOn !== null).length;
  const blocked = pendingFixes > 0 || openDays > 0 || noRate.length > 0 || !ended;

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
    <div className={page}>
      <PageTitle backTo="/payroll" backLabel="Back to Payroll" detail={draft ? 'Draft' : 'Final'}>
        Pay run
      </PageTitle>
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      {notice && <Alert variant="warn">{notice}</Alert>}
      {error && !sheet && !removing && <Alert variant="danger">{error}</Alert>}
      {draft && !slips.error && checks.length > 0 && (
        <PageNotice
          variant="warn"
          action={<AlertAction onClick={() => openSheet('checks')}>See</AlertAction>}
        >
          {checks.length} to check before you finalize
        </PageNotice>
      )}
      {slips.error && <PageNotice variant="danger">Couldn’t load the payslips.</PageNotice>}
      {/* No total and no actions on numbers that didn't load. */}
      {!slips.error && (
        <section className={card} aria-label="Totals">
          <div>
            <h2 className="font-body text-[15px] font-semibold">
              {store ? `${store} · ${period}` : period}
            </h2>
            <p className="font-heading text-[34px] leading-[1.25] tabular-nums">{netText(total)}</p>
            <p className="text-[14px] text-neutral-700">
              Net pay, {plural(slips.data.length, 'person', 'people')}
              {!draft && toPay.length > 0 && ` · ${paidCount} of ${toPay.length} paid`}
              {draft && (
                <>
                  {' '}
                  <InfoTip label="When to recalculate">
                    Recalculate after a fixed attendance day, a new rate or a new advance.
                  </InfoTip>
                </>
              )}
            </p>
            {draft && run.reopenedAt && (
              <p className="text-[14px] text-neutral-700">
                Keeps its old daily rates{' '}
                <InfoTip label="About the daily rates">
                  To use today’s rates, delete it and start the run again.
                </InfoTip>
              </p>
            )}
          </div>
          {draft ? (
            <>
              <Button
                size="lg"
                disabled={busy || slips.data.length === 0 || blocked}
                needsInternet
                onClick={() => openSheet('finalize')}
              >
                Finalize
              </Button>
              <div className="grid grid-cols-2 gap-[10px]">
                <Button
                  variant="danger"
                  size="md"
                  disabled={busy}
                  onClick={() => openSheet('delete')}
                >
                  Delete draft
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
              </div>
            </>
          ) : (
            <Button
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => openSheet('reopen')}
            >
              Reopen
            </Button>
          )}
        </section>
      )}

      {slips.error ? null : slips.data.length === 0 ? (
        <p className="text-neutral-700">No staff in this pay run.</p>
      ) : (
        <ul className="flex flex-col gap-[16px]" aria-label="Payslips">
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
          {sheet === 'checks' && (
            <div className="flex flex-col gap-[14px]">
              <SheetTitle>Before you finalize</SheetTitle>
              <ul className={listCard}>
                {checks.map((check) => {
                  const words = (
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block text-[15px] font-semibold">{check.title}</span>
                      <span className="block text-[13px] text-neutral-700">{check.detail}</span>
                    </span>
                  );
                  return (
                    <li key={check.title}>
                      {check.to ? (
                        <Link to={check.to} className={rowLink}>
                          {words}
                          <RowArrow className="text-neutral-700" />
                        </Link>
                      ) : (
                        <span className="flex min-h-[56px] items-center py-[8px]">{words}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button variant="secondary" size="lg" onClick={() => setSheet(null)}>
                Close
              </Button>
            </div>
          )}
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
              <div className={MONEY}>
                <p className="font-heading text-[30px] leading-[1.25] tabular-nums">
                  {netText(total)}
                </p>
                <p className={grey}>
                  Net pay, {period} · {plural(slips.data.length, 'person', 'people')}
                </p>
              </div>
              {negative.length > 0 && (
                <>
                  <Alert variant="warn">Net pay below zero</Alert>
                  <ul className="flex flex-col gap-[4px] text-[15px] font-semibold">
                    {negative.map((slip) => (
                      <li key={slip.id} className="flex gap-[10px]">
                        <span className="min-w-0 flex-1 break-words">{slip.userName}</span>
                        <span className="flex-none text-danger-fg tabular-nums">
                          {netText(slip.net)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className={grey}>
                Locks these days and counts the vale as paid back. You can reopen it.
              </p>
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
              <div>
                <p className={grey}>{removing.slip.userName}</p>
                <p className="flex gap-[10px] text-[15px] font-semibold">
                  <span className="min-w-0 flex-1 break-words">{lineLabel(removing.line)}</span>
                  <span className="flex-none tabular-nums">
                    {removing.line.kind === 'addition' ? '+' : '−'}
                    {formatPeso(removing.line.amount)}
                  </span>
                </p>
              </div>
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
          variant="danger"
          size="md"
          className="flex-none px-3"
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
    <li className={card} aria-label={`${slip.userName}, net ${netText(slip.net)}`}>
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
        {slip.openDays > 0 && (
          <SlipLine
            label={`${plural(slip.openDays, 'day')} with no time out`}
            amount="Not paid yet"
            className="font-semibold text-warn-fg"
          />
        )}
        {slip.overtimeMinutes > 0 && (
          <SlipLine
            label={`Overtime ${slip.overtimeMinutes} min`}
            amount="Not paid"
            className="text-neutral-700"
          />
        )}
      </ul>
      {draft ? (
        <Button variant="secondary" size="md" disabled={busy} onClick={onAdd}>
          Add or deduct
        </Button>
      ) : (
        <>
          {slip.paidOn !== null && <PaidWords slip={slip} />}
          <div className="grid auto-cols-fr grid-flow-col gap-[10px]">
            <Button asChild variant="secondary" size="md">
              <Link to={`/payslips/${slip.id}`}>Open payslip</Link>
            </Button>
            {slip.paidOn === null ? (
              slip.net > 0 && (
                <Button size="md" disabled={busy} onClick={() => onPaid(false)}>
                  Mark paid
                </Button>
              )
            ) : (
              <Button variant="secondary" size="md" disabled={busy} onClick={() => onPaid(true)}>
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
  className,
  children,
}: {
  label: string;
  amount: string | null;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <li className={cn('flex items-baseline gap-[10px]', className)}>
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
      <Segmented
        label="Add or deduct"
        options={KINDS}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setCategory(LINE_CATEGORIES[next][0].value);
        }}
      />
      <ChoiceChips<PayslipLine['category']>
        label="What for"
        options={categories}
        value={category}
        onChange={setCategory}
      />
      {kind === 'deduction' && <p className={grey}>Vale comes off by itself.</p>}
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
        Becomes a draft again. Its vale counts as not paid back until you finalize.
      </p>
      <ReasonField
        id="reopen-reason"
        options={USUAL.reopenPayRun}
        value={reason}
        onChange={(next) => {
          setReason(next);
          setMissing(false);
        }}
      />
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
      <div className={MONEY}>
        <p className="font-heading text-[30px] leading-[1.25] tabular-nums">{netText(slip.net)}</p>
        {undo ? (
          <PaidWords slip={slip} />
        ) : (
          <p className={grey}>A record only: no cash leaves the drawer.</p>
        )}
      </div>
      {undo ? (
        <>
          <ReasonField
            id="unpaid-reason"
            options={USUAL.undoPaid}
            value={reason}
            onChange={(next) => {
              setReason(next);
              setError(null);
            }}
          />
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
            <span className="text-[13px] text-text/70">How</span>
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
