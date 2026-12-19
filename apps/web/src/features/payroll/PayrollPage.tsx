import { useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { manilaDay } from '@/features/attendance/clock';
import { ROLE_LABELS } from '@/features/auth/roles';
import { parsePeso } from '@/features/drawer/data';
import { PesoInput } from '@/features/drawer/PesoInput';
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
import { PayRunsCard } from './PayRuns';

const card = 'flex flex-col gap-[10px] rounded-[16px] bg-surface px-[16px] md:px-[18px] py-[16px]';
const heading = 'font-body text-[12px] font-bold tracking-[0.08em] text-neutral-700 uppercase';
const field =
  'min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-bg px-[12px] text-[15px]';

/** Staff who can be paid: Sales and Special Sales (ATT-10). */
const isStaff = (user: UserRecord) => user.role === 'sales' || user.role === 'special_sales';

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
  if (!on) {
    return (
      <main className="flex flex-col gap-[12px] p-[16px]">
        <PageTitle>Payroll</PageTitle>
        <p className="text-neutral-700">Payroll is off. Turn it on in Settings &gt; Features.</p>
      </main>
    );
  }
  return <PayrollOn />;
}

function PayrollOn() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const [version, setVersion] = useState(0);
  const users = useUsers(branchId);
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
  const open = advances.data.filter((advance) => !advance.cancelledAt && advance.left > 0);
  const paidBack = advances.data.filter((advance) => !advance.cancelledAt && advance.left <= 0);
  const cancelled = advances.data.filter((advance) => advance.cancelledAt);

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
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle>Payroll</PageTitle>
      {failed && (
        <PageNotice variant="danger">Could not load payroll. Check the connection.</PageNotice>
      )}
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}

      <PayRunsCard />

      <section className={card} aria-labelledby="rates-heading">
        <h2 id="rates-heading" className={heading}>
          Daily rates
        </h2>
        <p className="text-[13px] text-neutral-700">Only you see these.</p>
        {users.loading || rates.loading ? (
          <p className="text-neutral-700">Loading…</p>
        ) : staff.length === 0 ? (
          <p className="text-neutral-700">No active Sales or Special Sales staff.</p>
        ) : (
          <RateList people={staff} rateOf={rateOf} onEdit={editRate} />
        )}
        {former.length > 0 && !users.loading && !rates.loading && (
          <details>
            <summary className="min-h-[44px] cursor-pointer py-[10px] text-[14px] text-neutral-700">
              Former staff ({former.length})
            </summary>
            <RateList people={former} rateOf={rateOf} onEdit={editRate} />
          </details>
        )}
      </section>

      <section className={card} aria-labelledby="advances-heading">
        <div className="flex items-center gap-[10px]">
          <h2 id="advances-heading" className={`${heading} flex-1`}>
            Cash advances (vale)
          </h2>
          <Button
            variant="secondary"
            size="md"
            disabled={staff.length === 0}
            onClick={() => {
              setDone(null);
              setEditing({ kind: 'advance' });
            }}
          >
            Add advance
          </Button>
        </div>
        <p className="text-[13px] text-neutral-700">
          Each advance comes off the next pay runs: all at once, or a set amount each run.
        </p>
        {advances.loading ? (
          <p className="text-neutral-700">Loading…</p>
        ) : open.length === 0 ? (
          <p className="text-neutral-700">No open advances.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-divider">
            {open.map((advance) => {
              const name = names.get(advance.userId) ?? 'Former staff';
              return (
                <li key={advance.id} className="flex items-start gap-[10px] py-[10px]">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {name} · {formatPeso(advance.amount)}
                    </p>
                    <p className="text-[13px] text-neutral-700">
                      {dayText(advance.givenOn)} ·{' '}
                      {advance.perRun === null
                        ? 'all in the next pay run'
                        : `${formatPeso(advance.perRun)} each pay run`}
                    </p>
                    <p className="text-[13px] break-words text-neutral-700">{advance.note}</p>
                    {advance.taken > 0 && (
                      <p className="text-[13px] font-semibold">{formatPeso(advance.left)} left</p>
                    )}
                  </div>
                  {/* Once a finalized payslip took some off, it can't be cancelled (the server refuses too). */}
                  {advance.taken === 0 && (
                    <Button
                      variant="quiet"
                      size="touch"
                      className="text-danger-fg"
                      aria-label={`Cancel ${name}'s advance of ${formatPeso(advance.amount)}`}
                      onClick={() => {
                        setDone(null);
                        setEditing({ kind: 'cancel', advance, name });
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {paidBack.length > 0 && (
          <details>
            <summary className="min-h-[44px] cursor-pointer py-[10px] text-[14px] text-neutral-700">
              Paid back ({paidBack.length})
            </summary>
            <ul className="flex flex-col gap-[8px]">
              {paidBack.map((advance) => (
                <li key={advance.id} className="text-[13px] text-neutral-700">
                  {names.get(advance.userId) ?? 'Former staff'} · {formatPeso(advance.amount)} ·{' '}
                  {dayText(advance.givenOn)} · {advance.note}
                </li>
              ))}
            </ul>
          </details>
        )}
        {cancelled.length > 0 && (
          <details>
            <summary className="min-h-[44px] cursor-pointer py-[10px] text-[14px] text-neutral-700">
              Cancelled ({cancelled.length})
            </summary>
            <ul className="flex flex-col gap-[8px]">
              {cancelled.map((advance) => (
                <li key={advance.id} className="text-[13px] text-neutral-700">
                  {names.get(advance.userId) ?? 'Former staff'} · {formatPeso(advance.amount)} ·{' '}
                  {dayText(advance.givenOn)} · Reason: {advance.cancelReason}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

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
    </main>
  );
}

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
        return (
          <li key={user.uid} className="flex min-h-[56px] items-center gap-[10px] py-[6px]">
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{user.displayName}</p>
              <p className="text-[13px] text-neutral-700">{ROLE_LABELS[user.role]}</p>
            </div>
            <p className={rate === null ? 'text-[14px] text-warn-fg' : 'font-heading text-[17px]'}>
              {rate === null ? 'No rate yet' : `${formatPeso(rate)} a day`}
            </p>
            <Button
              variant="secondary"
              size="md"
              aria-label={`${rate === null ? 'Set' : 'Change'} ${user.displayName}'s daily rate`}
              onClick={() => onEdit(user, rate)}
            >
              {rate === null ? 'Set' : 'Change'}
            </Button>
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
          Pay for one whole day
        </Label>
        <PesoInput
          id="pay-rate"
          size="md"
          value={amount}
          placeholder="0.00"
          onChange={(event) => setAmount(event.target.value)}
        />
        <p className="text-[13px] text-neutral-700">
          A half day is half of this. Pay runs already finished keep the rate they used.
        </p>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Saving…' : 'Save rate'}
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
      setError('Enter how much comes off each pay run: more than ₱0, at most the advance.');
      return;
    }
    if (!givenOn || givenOn > today) {
      setError('Choose the day it was given: today or earlier.');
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
        <span className="text-[13px] font-semibold">Take it off pay</span>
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
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Saving…' : 'Save advance'}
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
      setError('Add the reason.');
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
        Given {dayText(advance.givenOn)}: {advance.note}. It stays in the list as cancelled, and the
        audit log keeps the reason.
      </p>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="cancel-reason" className="text-[13px]">
          Reason
        </Label>
        <Input
          id="cancel-reason"
          size="touch"
          value={reason}
          maxLength={200}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      <Button type="submit" size="lg" className="w-full" disabled={busy} needsInternet>
        {busy ? 'Cancelling…' : 'Cancel advance'}
      </Button>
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
    </form>
  );
}
