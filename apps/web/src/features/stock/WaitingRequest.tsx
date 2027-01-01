import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { describeApprovalError, withdrawRequest } from '@/features/approvals/data';

/** One's own stock request the Admin has not decided yet: what was asked, and Withdraw. */
export function WaitingRequest({
  label,
  title,
  requestId,
  children,
}: {
  /** Read out for the block. */
  label: string;
  title: string;
  requestId: string;
  /** What exactly was asked, under the title. */
  children?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card asChild size="panel" className="gap-[12px] py-[16px]">
      <section aria-label={label}>
        <div className="flex items-start justify-between gap-[12px]">
          <p className="min-w-0 text-[15px] leading-[1.35]">
            <b>{title}</b>
            {children && <span className="block">{children}</span>}
          </p>
          <StatusBadge tone="pending" className="bg-transparent px-0">
            Waiting for the Admin
          </StatusBadge>
        </div>
        {error && <Alert variant="danger">{error}</Alert>}
        <div className="grid grid-cols-2 gap-[10px]">
          <Button
            needsInternet
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={async () => {
              setError(null);
              setBusy(true);
              try {
                await withdrawRequest(requestId);
              } catch (caught) {
                setError(describeApprovalError(caught));
              } finally {
                setBusy(false);
              }
            }}
          >
            Withdraw
          </Button>
          <Button asChild variant="secondary" size="md">
            <Link to="/requests">My requests</Link>
          </Button>
        </div>
      </section>
    </Card>
  );
}
