import { ChoiceChips } from '@/components/ui/choice-chips';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { formatPeso } from '@/lib/money';
import {
  describeDrawerError,
  fetchExpectedCash,
  parsePeso,
  REASON_LABELS,
  REASONS,
  recordDrawerEntry,
  type EntryReason,
  type EntryType,
} from './data';
import { PesoInput } from './PesoInput';

const TYPES = [
  { value: 'cash_in', label: 'Cash in' },
  { value: 'cash_out', label: 'Cash out' },
] as const;

/**
 * Cash Drawer.dc.html 8b (SHIFT-02): cash in or out of today's drawer, with a reason and an
 * optional note (required for Other). Only the Owner sees "Cash after", and only
 * while Show is on (Dec 30, 2026): staff never see expected cash before the closing count (the
 * Owner's decision, Oct 31, 2026).
 */
export function CashMoveSheet({
  open,
  initialType,
  showExpected = false,
  onOpenChange,
  onRecorded,
}: {
  open: boolean;
  initialType: EntryType;
  /** The Owner's screen shows its cash now; while it hides it, the amount isn't even loaded. */
  showExpected?: boolean;
  onOpenChange: (open: boolean) => void;
  onRecorded: (message: string) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent aria-describedby={undefined}>
        {open && (
          <CashMoveForm
            initialType={initialType}
            showExpected={showExpected}
            onDone={(message) => {
              onOpenChange(false);
              onRecorded(message);
            }}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function CashMoveForm({
  initialType,
  showExpected,
  onDone,
}: {
  initialType: EntryType;
  showExpected: boolean;
  onDone: (message: string) => void;
}) {
  const [type, setType] = useState<EntryType>(initialType);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState<EntryReason | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expected, setExpected] = useState<number | null>(null);

  useEffect(() => {
    if (!showExpected) return;
    let current = true;
    fetchExpectedCash().then(
      (value) => {
        if (current) setExpected(value);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [showExpected]);

  const value = parsePeso(amount);
  const label = type === 'cash_in' ? 'Cash in' : 'Cash out';
  const after =
    expected === null || value === null ? null : expected + (type === 'cash_in' ? value : -value);

  const submit = async () => {
    setError(null);
    if (value === null || value <= 0) {
      setError('Enter the amount, for example 350.');
      return;
    }
    if (!reason || !REASONS[type].includes(reason)) {
      setError('Choose a reason.');
      return;
    }
    if (reason === 'other' && !note.trim()) {
      setError('Add a note: what was it for?');
      return;
    }
    setBusy(true);
    try {
      await recordDrawerEntry(type, value, reason, note.trim() || null);
      onDone(`${label} of ${formatPeso(value)} recorded.`);
    } catch (caught) {
      setError(describeDrawerError(caught));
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
      <SheetTitle className="sr-only">{label}</SheetTitle>
      <Segmented
        label="Cash in or out"
        options={TYPES}
        value={type}
        onChange={(next) => {
          setType(next);
          if (reason && !REASONS[next].includes(reason)) setReason(null);
        }}
      />
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="drawer-amount" className="text-[13px]">
          Amount
        </Label>
        <PesoInput
          id="drawer-amount"
          size="md"
          value={amount}
          placeholder="0.00"
          autoFocus
          onChange={(event) => setAmount(event.target.value)}
        />
      </div>
      <ChoiceChips
        label="Reason"
        options={REASONS[type].map((value) => ({ value, label: REASON_LABELS[value] }))}
        value={reason}
        onChange={setReason}
      />
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="drawer-note" className="text-[13px]">
          {reason === 'other' ? 'Note' : 'Note (optional)'}
        </Label>
        <Input
          id="drawer-note"
          value={note}
          maxLength={200}
          autoComplete="off"
          placeholder="What was it for?"
          onChange={(event) => setNote(event.target.value)}
          className="min-h-[50px] text-[15px]"
        />
      </div>
      {showExpected && after !== null && (
        <p className="m-0 flex items-baseline justify-between gap-[12px] text-[14.5px]">
          Cash after <b className="tabular-nums">{formatPeso(after)}</b>
        </p>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      <Button needsInternet type="submit" size="lg" disabled={busy}>
        {busy ? 'Recording…' : `Record ${label.toLowerCase()}`}
      </Button>
    </form>
  );
}
