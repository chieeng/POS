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
export function OwnClockIn({ user }: { user: UserRecord }) {
  const on = useFeature('ownClockIn');
  const { branch } = useBranch();
  const [value, setValue] = useState(user.ownClockIn ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!on || user.role === 'owner' || !branch) return null;

  const save = async (time: string | null) => {
    setBusy(true);
    setMessage(null);
    try {
      await saveOwnClockIn(user.uid, time);
      setMessage({
        ok: true,
        text: time
          ? `${user.displayName}'s latest time in is now ${clockText(time)}, from their next clock-in.`
          : `${user.displayName} uses the store's time again, from their next clock-in.`,
      });
      if (!time) setValue('');
    } catch (error) {
      const code = (error as { message?: string }).message;
      setMessage({
        ok: false,
        text:
          code === 'invalid_input'
            ? `Choose a morning time before ${clockText(branch.afternoonLine)}.`
            : 'That didn’t save. Check your connection and try again.',
      });
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(value || null);
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-[8px]">
      <Label htmlFor="own-clock-in">Own latest time in</Label>
      <p id="own-clock-in-hint" className="m-0 text-[12.5px] text-neutral-700">
        Replaces the store&apos;s {clockText(branch.morningClockIn)} for {user.displayName} only.
        Leave it empty to use the store&apos;s time.
      </p>
      <div className="flex items-center gap-[10px]">
        <Input
          id="own-clock-in"
          type="time"
          size="touch"
          className="max-w-[160px]"
          value={value}
          aria-describedby="own-clock-in-hint"
          onChange={(event) => setValue(event.target.value)}
        />
        <Button type="submit" size="md" needsInternet disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
        {user.ownClockIn && (
          <Button
            type="button"
            variant="ghost"
            size="md"
            needsInternet
            disabled={busy}
            onClick={() => void save(null)}
          >
            Use the store&apos;s time
          </Button>
        )}
      </div>
      {message && <Alert variant={message.ok ? 'info' : 'danger'}>{message.text}</Alert>}
    </form>
  );
}
