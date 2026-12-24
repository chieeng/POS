import { ChevronRight, UserPlus, UserX } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tag } from '@/components/ui/tag';
import { ROLE_LABELS, type Role } from '@/features/auth/roles';
import { PageHeader } from '@/features/settings/PageHeader';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { describeLastSeen, latestSeen, sortUsers, useDevices, useUsers } from './data';
import { PageNotice } from '@/components/page-chrome';

const ROLE_TAG: Record<Role, 'accent' | 'accent-2' | 'neutral'> = {
  owner: 'accent',
  special_sales: 'accent-2',
  sales: 'neutral',
};

export function RoleTag({ role }: { role: Role }) {
  return <Tag variant={ROLE_TAG[role]}>{ROLE_LABELS[role]}</Tag>;
}

export function StatusTag({ active }: { active: boolean }) {
  return active ? (
    <StatusBadge tone="ok">Active</StatusBadge>
  ) : (
    <StatusBadge tone="pending" icon={UserX}>
      Deactivated
    </StatusBadge>
  );
}

const HEAD = ['Name', 'Role', 'Devices', 'Last active', 'Status'];
const GRID = 'md:grid md:grid-cols-[1.6fr_1fr_0.8fr_1fr_1fr_28px] md:items-center md:gap-0';

/** Settings > Users (design 15e, AUTH-02). Reads are limited to the Owner by RLS. */
export function UsersPage() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const users = useUsers(branchId);
  const devices = useDevices(branchId);
  const sorted = sortUsers(users.data);
  const activeCount = sorted.filter((user) => user.active).length;

  return (
    <div className="flex flex-col gap-[16px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pr-[32px] xl:pl-[16px]">
      <PageHeader
        title={users.loading ? 'Users' : `Users · ${sorted.length}`}
        backTo="/settings"
        backLabel="Back to settings"
      >
        {!users.loading && (
          <span className="hidden h-[42px] items-center rounded-full border border-divider px-[14px] text-[14px] sm:flex">
            Active · {activeCount}
          </span>
        )}
        <Button needsInternet asChild className="min-h-[44px]">
          <Link to="new">
            <UserPlus size={16} strokeWidth={ICON_STROKE} aria-hidden />
            Add user
          </Link>
        </Button>
      </PageHeader>

      {users.error && (
        <PageNotice variant="danger">
          <b>Couldn&apos;t load users.</b> Check your connection and reload.
        </PageNotice>
      )}

      {users.loading ? (
        <p className="text-neutral-700" role="status">
          Loading users…
        </p>
      ) : (
        <div className="overflow-hidden">
          <div className={cn('hidden', GRID)} aria-hidden>
            {HEAD.map((label) => (
              <div
                key={label}
                className="border-b border-divider px-[8px] py-[12px] text-[11px] tracking-[0.08em] text-neutral-700 uppercase"
              >
                {label}
              </div>
            ))}
            <div className="self-stretch border-b border-divider" />
          </div>
          <ul>
            {sorted.map((user) => {
              const own = devices.data.filter((device) => device.uid === user.uid);
              const deviceCount = `${own.length} ${own.length === 1 ? 'device' : 'devices'}`;
              return (
                <li key={user.uid} className="border-b border-text/8 last:border-b-0">
                  <Link
                    to={user.uid}
                    className={cn(
                      'flex items-center gap-[10px] rounded-[20px] px-[8px] py-[10px] text-[14px] text-text no-underline hover:bg-text/4 md:rounded-none md:px-0',
                      GRID,
                    )}
                  >
                    <div
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-[10px] md:px-[8px]',
                        !user.active && 'opacity-55',
                      )}
                    >
                      <Avatar name={user.displayName} className="size-[34px] text-[12px]" />
                      <div className="min-w-0 leading-[1.25]">
                        <div className="font-semibold [overflow-wrap:anywhere]">
                          {user.displayName}
                        </div>
                        <div className="text-[12.5px] text-neutral-700 [overflow-wrap:anywhere]">
                          {user.email}
                        </div>
                        <div className="mt-[4px] flex flex-wrap gap-[6px] md:hidden">
                          <RoleTag role={user.role} />
                          {/* Active is the normal case: only the other one is said. */}
                          {!user.active && <StatusTag active={false} />}
                        </div>
                      </div>
                    </div>
                    <div
                      className={cn('hidden md:block md:px-[8px]', !user.active && 'opacity-55')}
                    >
                      <RoleTag role={user.role} />
                    </div>
                    <div
                      className={cn('hidden md:block md:px-[8px]', !user.active && 'opacity-55')}
                    >
                      {deviceCount}
                    </div>
                    <div
                      className={cn('hidden md:block md:px-[8px]', !user.active && 'opacity-55')}
                    >
                      {describeLastSeen(latestSeen(own), { active: user.active })}
                    </div>
                    <div className="hidden md:block md:px-[8px]">
                      <StatusTag active={user.active} />
                    </div>
                    <ChevronRight
                      size={17}
                      strokeWidth={ICON_STROKE}
                      className="flex-none text-neutral-700"
                      aria-hidden
                    />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
