import { UserX } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tag } from '@/components/ui/tag';
import { ROLE_LABELS, type Role } from '@/features/auth/roles';
import { ListHead } from '@/features/catalog/ListParts';
import { PageHeader } from '@/features/settings/PageHeader';
import { useSession } from '@/stores/session';
import { useWorkPlaces } from '@/features/store/places';
import { sortUsers, useUsers, type UserRecord } from './data';
import { ReloadNotice } from '@/components/page-chrome';

const ROLE_TAG: Record<Role, 'accent' | 'accent-2' | 'neutral'> = {
  owner: 'accent',
  special_sales: 'neutral',
  sales: 'neutral',
  viewer: 'accent-2',
  attendance: 'neutral',
};

export function RoleTag({ role }: { role: Role }) {
  return <Tag variant={ROLE_TAG[role]}>{ROLE_LABELS[role]}</Tag>;
}

export function DeactivatedTag() {
  return (
    <StatusBadge tone="pending" icon={UserX}>
      Deactivated
    </StatusBadge>
  );
}

/** Settings > Users (design 15e, AUTH-02). Reads are limited to the Owner by RLS. */
export function UsersPage() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const users = useUsers(branchId);
  const places = useWorkPlaces();
  const storeOf = (user: UserRecord) =>
    places.data.find((place) => place.id === user.placeId)?.name;
  const navigate = useNavigate();
  const sorted = sortUsers(users.data);
  // Two people may share a name: only then does the list need the e-mail to tell them apart.
  const shared = (name: string) => sorted.filter((user) => user.displayName === name).length > 1;
  const failed = users.error && sorted.length === 0;

  return (
    <div className="flex flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageHeader title="Users" backTo="/settings" backLabel="Back to settings" />
      {!users.loading && !failed && (
        <ListHead
          count={sorted.length}
          one="user"
          many="users"
          onAdd={() => void navigate('new')}
        />
      )}

      {users.error && <ReloadNotice>Couldn&apos;t load users</ReloadNotice>}

      {users.loading ? (
        <p className="text-neutral-700" role="status">
          Loading users…
        </p>
      ) : (
        sorted.length > 0 && (
          <ul className="m-0 list-none rounded-card bg-surface p-0 px-[16px]">
            {sorted.map((user) => (
              <li key={user.uid} className="border-b border-divider last:border-b-0">
                <Link
                  to={user.uid}
                  className="flex min-h-[64px] items-center gap-[12px] py-[10px] text-text no-underline"
                >
                  <Avatar name={user.displayName} className="size-[36px] text-[13px]" />
                  <span className="min-w-0 flex-1 leading-[1.3] [overflow-wrap:anywhere]">
                    <span className="block text-[15px] font-semibold">{user.displayName}</span>
                    <span className="block text-[13px] text-neutral-700">
                      {[ROLE_LABELS[user.role], storeOf(user)].filter(Boolean).join(' · ')}
                      {shared(user.displayName) && ` · ${user.email}`}
                    </span>
                  </span>
                  {/* Active is the normal case: only the other one is said. */}
                  {!user.active && <DeactivatedTag />}
                  <RowArrow className="text-neutral-700" />
                </Link>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
