import { REASONS as USUAL } from '@/lib/reasons';
import { ReasonField } from '@/components/ui/reason-field';
import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetActions,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet';
import type { AuditRecord } from '@/features/users/data';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';

function describe(message: unknown): string {
  if (message === 'already_saved') {
    return 'Staff tried again and this sale was saved. There is nothing left to do.';
  }
  return "Couldn't save this. Check your connection and try again.";
}

/**
 * The Owner ends a refused offline entry (NFR-02; the review of Dec 19, 2026, A4): a reason, in
 * the audit log. The phone that holds it forgets it the next time it asks.
 */
export function ResolveSheet({
  entry,
  onClose,
}: {
  entry: AuditRecord | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={entry !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent>{entry && <ResolveForm entry={entry} onClose={onClose} />}</SheetContent>
    </Sheet>
  );
}

function ResolveForm({ entry, onClose }: { entry: AuditRecord; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!reason.trim()) {
      setProblem('Enter a reason.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const { error } = await supabase.rpc('resolve_unsent', {
      p_item_id: entry.targetId,
      p_reason: reason.trim(),
      p_device_tag: getDeviceTag(),
    });
    setBusy(false);
    if (error) setProblem(describe(error.message));
    else onClose();
  };

  return (
    <form
      noValidate
      className="flex flex-col gap-[14px]"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SheetTitle>Mark as resolved</SheetTitle>
      <SheetDescription>It can’t be tried again after this.</SheetDescription>
      <ReasonField
        id="resolve-reason"
        options={USUAL.resolveUnsent}
        value={reason}
        onChange={setReason}
      />
      {problem && <Alert variant="danger">{problem}</Alert>}
      <SheetActions>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Mark as resolved'}
        </Button>
      </SheetActions>
    </form>
  );
}
