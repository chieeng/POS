import { useState, type FormEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useBranch } from '@/features/store/data';
import { useFeature } from '@/features/switches/data';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';
import type { UserRecord } from './data';

/** "08:00" as "8:00 AM". */
const clockText = (hhmm: string) => {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  const hour = ((h + 11) % 12) + 1;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

async function saveOwnClockIn(uid: string, time: string | null) {
  const { error } = await supabase.rpc('set_own_clock_in', {
    p_user: uid,
    p_time: time,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

/**
 * ATT-08 behind the "Own clock-in times" switch (the owner's decision of Nov 29, 2026): the
 * Owner gives a staff member their own latest time in, used from their next clock-in. Hidden
 * while the switch is off, and for the Owner's own account.
 */
export function OwnClockIn({
  user,
  onDone,
}: {
  user: UserRecord;
  /** The page shows the result: this box starts again when the saved time arrives. */
  onDone: (text: string) => void;
}) {
  const on = useFeature('ownClockIn');
  const { branch } = useBranch();
  const [value, setValue] = useState(user.ownClockIn ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!on || user.role === 'owner' || user.role === 'viewer' || !branch) return null;

  const save = async (time: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await saveOwnClockIn(user.uid, time);
      onDone(time ? `Latest time in is now ${clockText(time)}.` : `Uses the store's time again.`);
      if (!time) setValue('');
    } catch (caught) {
      const code = (caught as { message?: string }).message;
      setError(
        code === 'invalid_input'
          ? `Choose a morning time before ${clockText(branch.afternoonLine)}.`
          : 'That didn’t save. Try again.',
      );
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(value || null);
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-[10px] rounded-card bg-surface p-[16px]"
    >
      {error && <Alert variant="danger">{error}</Alert>}
      <div className="flex items-baseline gap-[10px]">
        <Label htmlFor="own-clock-in" className="mb-0 flex-1">
          Own latest time in
        </Label>
        <span id="own-clock-in-hint" className="text-[13px] text-neutral-700">
          Store: {clockText(branch.morningClockIn)}
        </span>
      </div>
      <div className="flex items-center gap-[10px]">
        <Input
          id="own-clock-in"
          type="time"
          size="touch"
          className="min-w-0 flex-1"
          value={value}
          aria-describedby="own-clock-in-hint"
          onChange={(event) => setValue(event.target.value)}
        />
        {value !== (user.ownClockIn ?? '') && (
          <Button type="submit" size="md" className="min-h-[48px]" needsInternet disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        )}
      </div>
      {user.ownClockIn && (
        <Button
          type="button"
          variant="secondary"
          size="md"
          needsInternet
          disabled={busy}
          onClick={() => void save(null)}
        >
          Use store time
        </Button>
      )}
    </form>
  );
}
