import { Whole } from '@/components/ui/whole';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/features/settings/PageHeader';
import {
  AUDIT_MAX,
  AUDIT_PAGE_SIZE,
  useAuditLogs,
  useUsers,
  type AuditRecord,
} from '@/features/users/data';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { ACTION_LABELS, describeAudit } from './describe';
import { PageNotice } from '@/components/page-chrome';
import { ResolveSheet } from './ResolveSheet';

const selectClass =
  'h-[44px] w-full min-w-0 truncate rounded-[12px] border border-divider bg-surface px-[12px] text-[14px] text-text hover:border-text/45';

const formatWhen = (when: Date | null) =>
  when
    ? when.toLocaleString('en-PH', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Just now';

/**
 * Settings > Audit log (design 15f, SYS-03). Read-only; the rules allow the Owner only. Rows are
 * one line of columns only from xl up: below that, beside the side menus, the columns would
 * leave the sentence too little room and every row would wrap.
 */
export function AuditLogPage() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const [count, setCount] = useState(AUDIT_PAGE_SIZE);
  const [person, setPerson] = useState('');
  const [action, setAction] = useState('');
  const logs = useAuditLogs(branchId, count);
  const [resolving, setResolving] = useState<AuditRecord | null>(null);
  const users = useUsers(branchId);

  const names = useMemo(
    () => new Map(users.data.map((user) => [user.uid, user.displayName])),
    [users.data],
  );
  const nameOf = (uid: string) => names.get(uid) ?? 'Unknown user';

  // A refused offline entry keeps its button until it is resolved (NFR-02).
  const resolved = new Set(
    logs.data.filter((entry) => entry.action === 'outbox.resolved').map((entry) => entry.targetId),
  );

  const shown = logs.data.filter(
    (entry) =>
      (!person || entry.actorId === person || entry.targetId === person) &&
      (!action || entry.action === action),
  );
  const canLoadMore = logs.data.length >= count && count < AUDIT_MAX;

  return (
    <div className="flex flex-col gap-[14px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pr-[32px] xl:pl-[16px]">
      <PageHeader title="Audit log" backTo="/settings" backLabel="Back to settings" />

      {/* Both filters on one row, two equal halves (Ritchie, Dec 6, 2026). */}
      <div className="grid grid-cols-2 gap-[8px]">
        <select
          aria-label="Person"
          className={selectClass}
          value={person}
          onChange={(event) => setPerson(event.target.value)}
        >
          <option value="">Everyone</option>
          {users.data.map((user) => (
            <option key={user.uid} value={user.uid}>
              {user.displayName}
            </option>
          ))}
        </select>
        <select
          aria-label="Action"
          className={selectClass}
          value={action}
          onChange={(event) => setAction(event.target.value)}
        >
          <option value="">All actions</option>
          {Object.entries(ACTION_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {logs.error && (
        <PageNotice variant="danger">
          <b>Couldn&apos;t load the audit log.</b> Check your connection and reload.
        </PageNotice>
      )}

      {logs.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : shown.length === 0 ? (
        <p className="text-neutral-700">Nothing to show for this filter.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {shown.map((entry) => {
            const line = describeAudit(entry, nameOf(entry.targetId));
            const Icon = line.icon;
            return (
              // One left edge for the words, the time at the right of the first line, and no
              // empty line when there is no device (Dec 6, 2026).
              <li
                key={entry.id}
                className="grid min-h-[56px] grid-cols-[32px_minmax(0,1fr)_auto] items-baseline gap-x-[12px] gap-y-[2px] border-b border-divider py-[10px] text-[14px] last:border-b-0"
              >
                <span className="row-span-3 grid size-[32px] place-items-center self-start rounded-full bg-bg">
                  <Icon
                    size={15}
                    strokeWidth={ICON_STROKE}
                    className="text-accent-700"
                    aria-hidden
                  />
                </span>
                <span className="min-w-0">
                  <b>{nameOf(entry.actorId)}</b> <Whole>{line.what}</Whole>
                </span>
                <span className="text-[12.5px] whitespace-nowrap text-neutral-700 tabular-nums">
                  {formatWhen(entry.createdAt)}
                </span>
                {line.change && (
                  <span className="col-span-2 col-start-2 text-neutral-800">
                    <Whole>{line.change}</Whole>
                  </span>
                )}
                {entry.deviceTag && (
                  <span className="col-span-2 col-start-2 text-[12.5px] text-neutral-700">
                    Device {entry.deviceTag}
                  </span>
                )}
                {entry.action === 'outbox.rejected' && !resolved.has(entry.targetId) && (
                  <Button
                    variant="secondary"
                    size="md"
                    className="col-span-2 col-start-2 mt-[6px] justify-self-start"
                    onClick={() => setResolving(entry)}
                  >
                    Mark as resolved
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ResolveSheet entry={resolving} onClose={() => setResolving(null)} />

      {canLoadMore && (
        <Button
          variant="secondary"
          className="min-h-[44px] self-center px-[20px]"
          onClick={() => setCount(AUDIT_MAX)}
        >
          Show older entries
        </Button>
      )}
      {!logs.loading && logs.data.length >= AUDIT_MAX && (
        <p className="text-center text-[12.5px] text-neutral-700">
          Showing the latest {AUDIT_MAX} entries.
        </p>
      )}
    </div>
  );
}
