import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { SheetActions } from '@/components/ui/sheet';
import { useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OpenMore } from '@/components/ui/open-more';
import { RowArrow } from '@/components/ui/row-arrow';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { manilaDay } from '@/features/attendance/clock';
import { parsePeso } from '@/features/drawer/data';
import { PesoInput } from '@/features/drawer/PesoInput';
import { usePickedPlace } from '@/features/store/places';
import { StoreBox } from '@/features/store/StoreBox';
import { useFeature } from '@/features/switches/data';
import { useUsers, type UserRecord } from '@/features/users/data';
import { formatPeso } from '@/lib/money';
import { useSession } from '@/stores/session';
import {
  addCashAdvance,
  cancelCashAdvance,
  dayText,
  describePayrollError,
  setDailyRate,
  useCashAdvances,
  usePayRates,
  type CashAdvance,
} from './data';
import { card, field, heading, page, rowLink } from './look';
import { PayrollOff } from './PayrollOff';
import { PayRunsCard } from './PayRuns';

/** Staff who can be paid: Sales, Special Sales (ATT-10) and Attendance (PAY-10). */
const isStaff = (user: UserRecord) =>
  user.role === 'sales' || user.role === 'special_sales' || user.role === 'attendance';

type Editing =
  | { kind: 'rate'; user: UserRecord; current: number | null }
  | { kind: 'advance' }
  | { kind: 'cancel'; advance: CashAdvance; name: string };

/**
 * Payroll for the Owner (SRS PAY-01 to PAY-09, ATT-10), behind the "Payroll" switch. Part 1:
 * each staff member's daily rate, and cash advances (vale) to come off the next pay runs.
 * There is no canvas board for payroll yet: this follows the drawn Reports and Settings
 * screens, with the content of the old Payroll design (13c, 13f).
 */
export function PayrollPage() {
  const on = useFeature('payroll');
  if (!on) return <PayrollOff title="Payroll" />;
  return <PayrollOn />;
}

function PayrollOn() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const [version, setVersion] = useState(0);
  const all = useUsers(branchId);
  const { places, place, choose } = usePickedPlace();
  const placeId = place?.id ?? null;
  // PAY-10: one store at a time. Without the list of stores, nobody is shown in the wrong one.
  const users = useMemo(
    () => ({
      data: all.data.filter((user) => (user.placeId ?? null) === placeId),
      loading: all.loading || places.loading,
      error: all.error || places.error,
    }),
    [all, places.loading, places.error, placeId],
  );
  const rates = usePayRates(branchId, version);
  const advances = useCashAdvances(branchId, version);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // The result line brought from a pay run (a deleted draft).
  const location = useLocation();
  const brought = (location.state as { done?: string } | null)?.done ?? null;
  const [shownFor, setShownFor] = useState<string | null>(null);
  if (brought && shownFor !== location.key) {
    setShownFor(location.key);
    setDone(brought);
  }
  // The sheet can't be closed while saving.
  const [busy, setBusy] = useState(false);
  const close = () => setEditing(null);

  const staff = useMemo(
    () =>
      users.data
        .filter((user) => isStaff(user) && user.active)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [users.data],
  );
  // Someone who left can still be owed days in the next run, so their rate can be set too.
  const former = useMemo(
    () =>
      users.data
        .filter((user) => isStaff(user) && !user.active)
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [users.data],
  );
  const names = useMemo(
    () => new Map(users.data.map((user) => [user.uid, user.displayName])),
    [users.data],
  );
  const rateOf = useMemo(
    () => new Map(rates.data.map((rate) => [rate.userId, rate.dailyRate])),
    [rates.data],
  );
  const vale = advances.data.filter((advance) => names.has(advance.userId));
  const open = vale.filter((advance) => !advance.cancelledAt && advance.left > 0);
  const paidBack = vale.filter((advance) => !advance.cancelledAt && advance.left <= 0);
  const cancelled = vale.filter((advance) => advance.cancelledAt);

  const editRate = (user: UserRecord, current: number | null) => {
    setDone(null);
    setEditing({ kind: 'rate', user, current });
  };

  const saved = (message: string) => {
    setBusy(false);
    setEditing(null);
    setDone(message);
    setVersion((v) => v + 1);
  };

  const failed = users.error || rates.error || advances.error;

  return (
    <div className={page}>
      <PageTitle>Payroll</PageTitle>
      {failed && <PageNotice variant="danger">Couldn&apos;t load payroll. Try again.</PageNotice>}
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}

      <StoreBox
        places={places.data}
        value={placeId}
        onChange={(next) => {
          setDone(null);
          choose(next);
        }}
      />
      {!places.loading && !places.error && <PayRunsCard key={placeId} placeId={placeId} />}

      {/* What didn't load is not shown as "none": the notice at the top says it. */}
      {!users.error && !rates.error && (
        <section className={`${card} gap-[4px] pb-[4px]`} aria-labelledby="rates-heading">
          <h2 id="rates-heading" className={heading}>
            Daily rates
          </h2>
          {users.loading || rates.loading ? (
            <p className="pb-[12px] text-neutral-700">Loading…</p>
          ) : staff.length === 0 ? (
            <p className="pb-[12px] text-neutral-700">No active staff.</p>
          ) : (
            <RateList people={staff} rateOf={rateOf} onEdit={editRate} />
          )}
          {former.length > 0 && !users.loading && !rates.loading && (
            <More title={`Former staff · ${former.length}`}>
              <RateList people={former} rateOf={rateOf} onEdit={editRate} />
            </More>
          )}
        </section>
      )}

      {!users.error && !advances.error && (
        <section className={`${card} gap-[4px] pb-[4px]`} aria-labelledby="advances-heading">
          <div className="flex items-center gap-[10px]">
            <h2 id="advances-heading" className={`${heading} flex-1`}>
              Cash advances (vale)
            </h2>
            <Button
              variant="secondary"
              size="md"
              aria-label="Add advance"
              disabled={staff.length === 0}
              onClick={() => {
                setDone(null);
                setEditing({ kind: 'advance' });
              }}
            >
              Add
            </Button>
          </div>
          {advances.loading || users.loading ? (
            <p className="pb-[12px] text-neutral-700">Loading…</p>
          ) : open.length === 0 ? (
            <p className="pb-[12px] text-neutral-700">No open advances.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-divider">
              {open.map((advance) => {
                const name = names.get(advance.userId) ?? 'Former staff';
                return (
                  <li key={advance.id} className="flex items-start gap-[10px] py-[12px]">
                    <div className="min-w-0 flex-1 text-[13px] break-words text-neutral-700">
                      <p className="text-[15px] font-semibold text-text">{name}</p>
                      <p>{dayText(advance.givenOn)}</p>
                      <p>{advance.note}</p>
                      <p>
                        {advance.perRun === null
                          ? 'All next pay run'
                          : `${formatPeso(advance.perRun)} each pay run`}
                      </p>
                    </div>
                    <div className="flex flex-none flex-col items-end gap-[6px] text-right">
                      <p className="text-[15px] font-semibold tabular-nums">
                        {formatPeso(advance.left)}
                      </p>
                      {/* Once a finalized payslip took some off, it can't be cancelled (the server refuses too). */}
                      {advance.taken > 0 ? (
                        <p className="text-[13px] text-neutral-700">
                          left of {formatPeso(advance.amount)}
                        </p>
                      ) : (
                        <Button
                          variant="danger"
                          size="md"
                          aria-label={`Cancel ${name}'s advance of ${formatPeso(advance.amount)}`}
                          onClick={() => {
                            setDone(null);
                            setEditing({ kind: 'cancel', advance, name });
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {paidBack.length > 0 && (
            <More title={`Paid back · ${paidBack.length}`}>
              <PastAdvances advances={paidBack} names={names} detail={(advance) => advance.note} />
            </More>
          )}
          {cancelled.length > 0 && (
            <More title={`Cancelled · ${cancelled.length}`}>
              <PastAdvances
                advances={cancelled}
                names={names}
                detail={(advance) => advance.cancelReason}
              />
            </More>
          )}
        </section>
      )}

      <Sheet open={editing !== null} onOpenChange={(next) => !next && !busy && close()}>
        <SheetContent aria-describedby={undefined}>
          {editing?.kind === 'rate' && (
            <RateForm
              user={editing.user}
              current={editing.current}
              onSaved={saved}
              onCancel={close}
              onBusy={setBusy}
            />
          )}
          {editing?.kind === 'advance' && (
            <AdvanceForm staff={staff} onSaved={saved} onCancel={close} onBusy={setBusy} />
          )}
          {editing?.kind === 'cancel' && (
            <CancelForm
              advance={editing.advance}
              name={editing.name}
              onSaved={saved}
              onCancel={close}
              onBusy={setBusy}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** A closed row at the end of a card. */
function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <OpenMore title={title} className="border-t border-b-0">
      {children}
    </OpenMore>
  );
}

function PastAdvances({
  advances,
  names,
  detail,
}: {
  advances: readonly CashAdvance[];
  names: ReadonlyMap<string, string>;
  /** What it was for, or why it was cancelled. */
  detail: (advance: CashAdvance) => string | null;
}) {
  return (
    <ul className="flex flex-col gap-[10px]">
      {advances.map((advance) => (
        <li key={advance.id} className="flex items-baseline gap-[10px] text-[14px]">
          <div className="min-w-0 flex-1 break-words">
            <p>{names.get(advance.userId) ?? 'Former staff'}</p>
            <p className="text-[13px] text-neutral-700">{dayText(advance.givenOn)}</p>
            <p className="text-[13px] text-neutral-700">{detail(advance)}</p>
          </div>
          <p className="flex-none tabular-nums">{formatPeso(advance.amount)}</p>
        </li>
      ))}
    </ul>
  );
}

/** One row per person: the rate at the right, and the whole row opens it. */
function RateList({
  people,
  rateOf,
  onEdit,
}: {
  people: readonly UserRecord[];
  rateOf: ReadonlyMap<string, number>;
  onEdit: (user: UserRecord, current: number | null) => void;
}) {
  return (
    <ul className="flex flex-col divide-y divide-divider">
      {people.map((user) => {
        const rate = rateOf.get(user.uid) ?? null;
        const amount = rate === null ? 'No rate yet' : formatPeso(rate);
        return (
          <li key={user.uid}>
            <button
              type="button"
              className={`${rowLink} cursor-pointer`}
              aria-label={`${user.displayName}'s daily rate: ${amount}`}
              onClick={() => onEdit(user, rate)}
            >
              <span className="min-w-0 flex-1 text-[15px] font-semibold break-words">
                {user.displayName}
              </span>
              <span
                className={`flex-none text-[15px] font-semibold tabular-nums ${rate === null ? 'text-warn-fg' : ''}`}
              >
                {amount}
              </span>
              <RowArrow className="text-neutral-700" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

interface FormActions {
  onSaved: (message: string) => void;
  onCancel: () => void;
  /** Tells the page a save is under way, so the sheet stays open. */
  onBusy: (busy: boolean) => void;
}

function useSaving(onBusy: (busy: boolean) => void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setOwnBusy] = useState(false);
  const setBusy = (next: boolean) => {
    setOwnBusy(next);
    onBusy(next);
  };
  const run = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch (caught) {
      setError(describePayrollError(caught));
      setBusy(false);
    }
  };
  return { error, setError, busy, run };
}

function RateForm({
  user,
  current,
  onSaved,
  onCancel,
  onBusy,
}: FormActions & {
  user: UserRecord;
  current: number | null;
}) {
  const [amount, setAmount] = useState(current === null ? '' : current.toFixed(2));
  const { error, setError, busy, run } = useSaving(onBusy);
  const submit = () => {
    const rate = parsePeso(amount);
    if (rate === null || rate <= 0 || rate > 100000) {
      setError('Enter the daily rate, for example 500.');
      return;
    }
    void run(async () => {
      await setDailyRate(user.uid, rate);
      onSaved(`${user.displayName}'s daily rate is now ${formatPeso(rate)}.`);
    });
  };
  return (
    <form
      className="flex flex-col gap-[14px]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <SheetTitle>{user.displayName}'s daily rate</SheetTitle>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="pay-rate" className="text-[13px]">
          One whole day
        </Label>
        <PesoInput
          id="pay-rate"
          size="md"
          value={amount}
          placeholder="0.00"
          onChange={(event) => setAmount(event.target.value)}
        />
        <p className="text-[13px] text-neutral-700">
          A half day pays half. Finished pay runs don’t change.
        </p>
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
          {busy ? 'Saving…' : 'Save rate'}
        </Button>
      </SheetActions>
    </form>
  );
}

const DEDUCT = [
  { value: 'all', label: 'All next run' },
  { value: 'split', label: 'Split' },
] as const;

function AdvanceForm({
  staff,
  onSaved,
  onCancel,
  onBusy,
}: FormActions & {
  staff: UserRecord[];
}) {
  const today = manilaDay(new Date());
  const [person, setPerson] = useState(staff[0]?.uid ?? '');
  const [amount, setAmount] = useState('');
  const [givenOn, setGivenOn] = useState(today);
  const [deduct, setDeduct] = useState<'all' | 'split'>('all');
  const [perRun, setPerRun] = useState('');
  const [note, setNote] = useState('');
  const { error, setError, busy, run } = useSaving(onBusy);

  const submit = () => {
    const value = parsePeso(amount);
    const each = deduct === 'split' ? parsePeso(perRun) : null;
    const name = staff.find((user) => user.uid === person)?.displayName;
    if (!name) {
      setError('Choose the person.');
      return;
    }
    if (value === null || value <= 0) {
      setError('Enter the amount, for example 1000.');
      return;
    }
    if (deduct === 'split' && (each === null || each <= 0 || each > value)) {
      setError('Enter an amount up to the advance.');
      return;
    }
    if (!givenOn || givenOn > today) {
      setError('Choose today or an earlier day.');
      return;
    }
    if (!note.trim()) {
      setError('Add a note: what was it for?');
      return;
    }
    void run(async () => {
      await addCashAdvance({
        userId: person,
        amount: value,
        givenOn,
        note: note.trim(),
        perRun: each,
      });
      onSaved(`Advance of ${formatPeso(value)} for ${name} recorded.`);
    });
  };

  return (
    <form
      className="flex flex-col gap-[14px]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <SheetTitle>Add a cash advance</SheetTitle>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="advance-person" className="text-[13px]">
          Person
        </Label>
        <select
          id="advance-person"
          value={person}
          onChange={(event) => setPerson(event.target.value)}
          className={field}
        >
          {staff.map((user) => (
            <option key={user.uid} value={user.uid}>
              {user.displayName}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="advance-amount" className="text-[13px]">
          Amount
        </Label>
        <PesoInput
          id="advance-amount"
          size="md"
          value={amount}
          placeholder="0.00"
          onChange={(event) => setAmount(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="advance-day" className="text-[13px]">
          Given on
        </Label>
        <Input
          id="advance-day"
          type="date"
          size="touch"
          value={givenOn}
          max={today}
          onChange={(event) => setGivenOn(event.target.value)}
        />
      </div>
      <div className="flex flex-col gap-[6px]">
        <span className="text-[13px] text-text/70">Take it off pay</span>
        <Segmented label="Take it off pay" options={DEDUCT} value={deduct} onChange={setDeduct} />
      </div>
      {deduct === 'split' && (
        <div className="flex flex-col gap-[6px]">
          <Label htmlFor="advance-per-run" className="text-[13px]">
            Each pay run
          </Label>
          <PesoInput
            id="advance-per-run"
            size="md"
            value={perRun}
            placeholder="0.00"
            onChange={(event) => setPerRun(event.target.value)}
          />
        </div>
      )}
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="advance-note" className="text-[13px]">
          Note
        </Label>
        <Input
          id="advance-note"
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
          {busy ? 'Saving…' : 'Save advance'}
        </Button>
      </SheetActions>
    </form>
  );
}

function CancelForm({
  advance,
  name,
  onSaved,
  onCancel,
  onBusy,
}: FormActions & {
  advance: CashAdvance;
  name: string;
}) {
  const [reason, setReason] = useState('');
  const { error, setError, busy, run } = useSaving(onBusy);
  const submit = () => {
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    void run(async () => {
      await cancelCashAdvance(advance.id, reason.trim());
      onSaved(`${name}'s advance of ${formatPeso(advance.amount)} was cancelled.`);
    });
  };
  return (
    <form
      className="flex flex-col gap-[14px]"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <SheetTitle>
        Cancel {name}'s advance of {formatPeso(advance.amount)}?
      </SheetTitle>
      <p className="text-[14px] text-neutral-700">
        Given {dayText(advance.givenOn)}: {advance.note}
      </p>
      <ReasonField
        id="cancel-reason"
        options={USUAL.cancelAdvance}
        value={reason}
        onChange={(next) => {
          setReason(next);
          setError(null);
        }}
      />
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
          Keep it
        </Button>
        <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
          {busy ? 'Cancelling…' : 'Cancel advance'}
        </Button>
      </SheetActions>
    </form>
  );
}
