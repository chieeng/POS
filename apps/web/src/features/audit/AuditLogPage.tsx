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
import { ACTION_GROUPS, describeAudit } from './describe';
import { ReloadNotice } from '@/components/page-chrome';
import { ResolveSheet } from './ResolveSheet';

const selectClass =
  'h-[44px] w-full min-w-0 truncate rounded-[12px] border border-neutral-600 bg-surface px-[12px] text-[14px] text-text hover:border-text/45';

const formatTime = (when: Date | null) =>
  when ? when.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' }) : 'Just now';

/** "Dec 25", with the year only when it is not this year. */
const formatDay = (when: Date, today: Date) =>
  when.toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: when.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });

/** The entries (newest first) under their day, so the date is said once. */
function byDay(entries: AuditRecord[]) {
  const today = new Date();
  const days: { day: string; entries: AuditRecord[] }[] = [];
  for (const entry of entries) {
    const day = formatDay(entry.createdAt ?? today, today);
    const last = days.at(-1);
    if (last?.day === day) last.entries.push(entry);
    else days.push({ day, entries: [entry] });
  }
  return days;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Sign-ins of one person in a row are one line. */
function foldSignIns<T extends { action: string; actorId: string | null }>(entries: T[]) {
  const out: { entry: T; times: number }[] = [];
  for (const entry of entries) {
    const last = out.at(-1);
    if (
      last &&
      entry.action === 'auth.signIn' &&
      last.entry.action === entry.action &&
      last.entry.actorId === entry.actorId
    ) {
      last.times += 1;
    } else out.push({ entry, times: 1 });
  }
  return out;
}

/**
 * Settings > Audit log (SYS-03). Read-only; the rules allow the Owner only. One card a day.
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
    <div className="flex flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pr-[32px] xl:pl-[16px]">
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
          {ACTION_GROUPS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.actions.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>

      {logs.error && <ReloadNotice>Couldn&apos;t load the audit log</ReloadNotice>}

      {logs.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : shown.length === 0 ? (
        !logs.error && <p className="text-neutral-700">Nothing found.</p>
      ) : (
        byDay(shown).map(({ day, entries }) => (
          <section key={day} aria-label={day} className="flex flex-col gap-[8px]">
            <h2 className="font-body text-[14px] font-bold">{day}</h2>
            <ul className="m-0 flex list-none flex-col rounded-[16px] bg-surface px-[16px] py-[2px] shadow-[var(--shadow-md)]">
              {foldSignIns(entries).map(({ entry, times }) => {
                const line = describeAudit(entry, nameOf(entry.targetId));
                const Icon = line.icon;
                // A refused entry's own words already name the device that keeps it.
                const device =
                  times === 1 && entry.action !== 'outbox.rejected' ? entry.deviceTag : null;
                return (
                  // What happened first; who, on which device and when, small under it.
                  <li
                    key={entry.id}
                    className="flex gap-[12px] border-b border-divider py-[12px] last:border-b-0"
                  >
                    <Icon
                      size={18}
                      strokeWidth={ICON_STROKE}
                      className="mt-[1px] flex-none text-accent-700"
                      aria-hidden
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-[2px] leading-[1.4]">
                      <span className="text-[14.5px] font-semibold [overflow-wrap:anywhere]">
                        <Whole>{capital(times > 1 ? `signed in ${times} times` : line.what)}</Whole>
                      </span>
                      {line.change && (
                        <span className="text-[14px] [overflow-wrap:anywhere]">
                          <Whole>{line.change}</Whole>
                        </span>
                      )}
                      <span className="flex items-baseline justify-between gap-[12px] text-[12.5px] text-neutral-700">
                        <span className="min-w-0">
                          {nameOf(entry.actorId)}
                          {device && (
                            <>
                              {' · '}
                              <span className="whitespace-nowrap">Device {device}</span>
                            </>
                          )}
                        </span>
                        <span className="flex-none tabular-nums">
                          {formatTime(entry.createdAt)}
                        </span>
                      </span>
                      {entry.action === 'outbox.rejected' && !resolved.has(entry.targetId) && (
                        <Button
                          variant="secondary"
                          size="md"
                          className="mt-[6px] w-full"
                          onClick={() => setResolving(entry)}
                        >
                          Mark as resolved
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <ResolveSheet entry={resolving} onClose={() => setResolving(null)} />

      {canLoadMore && (
        <Button
          variant="secondary"
          className="min-h-[48px] w-full"
          onClick={() => setCount(AUDIT_MAX)}
        >
          Show older
        </Button>
      )}
      {!logs.loading && logs.data.length >= AUDIT_MAX && (
        <p className="text-[12.5px] text-neutral-700">Showing the latest {AUDIT_MAX} entries.</p>
      )}
    </div>
  );
}
