import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { ReasonField } from '@/components/ui/reason-field';
import { REASONS as USUAL } from '@/lib/reasons';
import { describeDrawerError } from './data';
import { shortDay } from './format';
import { reopenDrawer } from './report';

/** SHIFT-01: the Owner reopens the latest drawer, with a reason. */
export function ReopenDialog({
  open,
  sessionId,
  day,
  onOpenChange,
  onReopened,
}: {
  open: boolean;
  sessionId: string;
  day: string;
  onOpenChange: (open: boolean) => void;
  onReopened: () => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!reason.trim()) {
      setError('Give a reason.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await reopenDrawer(sessionId, reason.trim());
      setReason('');
      onOpenChange(false);
      onReopened();
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message === 'not_found'
          ? 'Only the latest drawer can be reopened.'
          : describeDrawerError(caught),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent>
        <DialogTitle>Reopen {shortDay(day)}’s drawer?</DialogTitle>
        <DialogDescription>
          You will count and close it again. The old count is kept.
        </DialogDescription>
        <ReasonField
          id="reopen-reason"
          options={USUAL.reopenDrawer}
          value={reason}
          onChange={setReason}
        />
        {error && <Alert variant="danger">{error}</Alert>}
        <DialogActions>
          <DialogClose asChild>
            <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            needsInternet
            className="min-h-[46px] px-[22px]"
            // Grey until a reason is typed (the Tester, Nov 29, 2026).
            disabled={busy || !reason.trim()}
            onClick={() => void confirm()}
          >
            {busy ? 'Reopening…' : 'Reopen drawer'}
          </Button>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
}
