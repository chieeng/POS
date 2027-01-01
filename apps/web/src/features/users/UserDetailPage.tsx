import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Laptop, LogOut, Smartphone, Tablet, UserCheck, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useParams } from 'react-router-dom';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { ROLE_LABELS, type Role } from '@/features/auth/roles';
import { ChoiceChips } from '@/components/ui/choice-chips';
import { MAIN_STORE, setPersonPlace, useCanMove, useWorkPlaces } from '@/features/store/places';
import { PageHeader } from '@/features/settings/PageHeader';
import { api, describeApiError } from '@/lib/api';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { describeLastSeen, useDevices, useUsers, type DeviceRecord, type UserRecord } from './data';
import { OwnClockIn } from './OwnClockIn';
import { ResetLinkPanel } from './ResetLinkPanel';
import {
  editAttendanceSchema,
  editUserSchema,
  STAFF_ROLE_OPTIONS,
  type EditUserValues,
} from './schemas';
import { DeactivatedTag, RoleTag } from './UsersPage';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';
import { OpenMore } from '@/components/ui/open-more';

/** A white card: things that belong together. */
const CARD = 'flex flex-col gap-[14px] rounded-card bg-surface p-[16px]';

const placeError = (error: unknown): string => {
  const { message } = (error ?? {}) as { message?: unknown };
  return message === 'has_records'
    ? 'Has days or vale here. Can’t move.'
    : 'Couldn’t save. Check the connection.';
};

type StaffRole = (typeof STAFF_ROLE_OPTIONS)[number]['value'];

type Pending =
  | { kind: 'role'; role: Role }
  | { kind: 'place'; id: string | null; name: string }
  | { kind: 'signOut' }
  | { kind: 'deactivate' }
  | { kind: 'reactivate' }
  | { kind: 'resetLink'; link: string }
  | null;

function deviceIcon(label: string) {
  if (/phone/i.test(label)) return Smartphone;
  if (/tablet|iPad/i.test(label)) return Tablet;
  return Laptop;
}

/** Settings > Users > one user (design 15b; AUTH-02..04, SEC-04, SEC-13). */
export function UserDetailPage() {
  const { uid = '' } = useParams();
  const me = useSession((s) => s.user);
  const branchId = me?.branchId ?? '';
  const users = useUsers(branchId);
  const devices = useDevices(branchId);
  const user = users.data.find((candidate) => candidate.uid === uid);

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageHeader
        title={user?.displayName ?? 'User'}
        backTo="/settings/users"
        backLabel="Back to users"
        alwaysBack
      />
      {users.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !user && users.error ? (
        <ReloadNotice>Couldn&apos;t load users</ReloadNotice>
      ) : !user ? (
        <PageNotice variant="warn">This user was not found.</PageNotice>
      ) : (
        <UserDetail
          key={user.uid}
          user={user}
          isSelf={user.uid === me?.uid}
          devices={devices.data.filter((device) => device.uid === user.uid)}
        />
      )}
    </div>
  );
}

interface UserDetailProps {
  user: UserRecord;
  isSelf: boolean;
  devices: DeviceRecord[];
}

function UserDetail({ user, isSelf, devices }: UserDetailProps) {
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const places = useWorkPlaces();
  const attends = user.role === 'attendance';
  const hasStore = attends && places.data.length > 0;
  const canMove = useCanMove(user.uid, hasStore);
  // The full name everywhere a button or dialog names the person: two staff may share a first
  // name (the Nov 29, 2026 test: a role change went to the wrong "Test").

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<EditUserValues>({
    resolver: zodResolver(attends ? editAttendanceSchema : editUserSchema),
    defaultValues: { displayName: user.displayName, userCode: user.userCode },
  });

  // Keep the form in step with live changes made elsewhere.
  useEffect(() => {
    reset({ displayName: user.displayName, userCode: user.userCode });
  }, [reset, user.displayName, user.userCode]);

  /** Runs one Owner action, then closes the dialog and reports the result. */
  const run = async (
    action: () => Promise<unknown>,
    done: string | null,
    describe = describeApiError,
  ) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setPending(null);
      setNotice(done);
    } catch (caught) {
      setPending(null);
      setError(describe(caught));
    } finally {
      setBusy(false);
    }
  };

  const saveDetails = handleSubmit((values) =>
    run(
      () =>
        api.updateUser({
          uid: user.uid,
          displayName: values.displayName,
          ...(attends ? {} : { userCode: values.userCode }),
        }),
      'Saved.',
    ),
  );

  const requestResetLink = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.createPasswordResetLink({ uid: user.uid });
      setPending({ kind: 'resetLink', link: result.resetLink });
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  const sortedDevices = [...devices].sort(
    (a, b) => (b.lastSeenAt?.getTime() ?? 0) - (a.lastSeenAt?.getTime() ?? 0),
  );

  const kept = attends ? 'Their days are kept.' : 'Their sales are kept.';
  // The role of an Admin, of the view-only Owner and one's own never change here: only a tag.
  const canChangeRole = (user.role === 'sales' || user.role === 'special_sales') && !isSelf;

  return (
    <>
      {/* The name is in the top bar; the avatar, e-mail and tags share one row (Dec 6, 2026). */}
      <div className="flex items-center gap-[12px]">
        <Avatar name={user.displayName} className="size-[48px] text-[17px]" />
        <div className="flex min-w-0 flex-col gap-[4px] leading-[1.3]">
          <h2 className="sr-only">{user.displayName}</h2>
          <div className="text-[14px] text-neutral-800 [overflow-wrap:anywhere]">{user.email}</div>
          {(!canChangeRole || !user.active) && (
            <div className="flex flex-wrap gap-[6px]">
              <RoleTag role={user.role} />
              {/* Active is the normal case: only the other one is said. */}
              {!user.active && <DeactivatedTag />}
            </div>
          )}
        </div>
      </div>

      {error && <PageNotice variant="danger">{error}</PageNotice>}
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}

      {!user.active ? (
        !isSelf && (
          <div className="flex flex-col gap-[8px]">
            <Button
              needsInternet
              className="min-h-[56px] text-[16px]"
              disabled={busy}
              onClick={() => setPending({ kind: 'reactivate' })}
            >
              <UserCheck size={18} strokeWidth={ICON_STROKE} aria-hidden />
              Reactivate
            </Button>
            <p className="text-[13px] text-neutral-700">{kept}</p>
          </div>
        )
      ) : (
        <>
          <section className={CARD}>
            {canChangeRole && (
              <div>
                <Label>Role</Label>
                <Segmented
                  label="Role"
                  options={STAFF_ROLE_OPTIONS}
                  value={user.role as StaffRole}
                  disabled={busy}
                  onChange={(role) => setPending({ kind: 'role', role })}
                />
              </div>
            )}
            <form onSubmit={saveDetails} noValidate className="flex flex-col gap-[10px]">
              <div className={cn('grid gap-[10px]', !attends && 'grid-cols-[1fr_120px]')}>
                <div>
                  <Label htmlFor="edit-name">Full name</Label>
                  <Input
                    id="edit-name"
                    autoComplete="off"
                    size="touch"
                    aria-invalid={!!errors.displayName || undefined}
                    {...register('displayName')}
                  />
                </div>
                {!attends && (
                  <div>
                    <Label htmlFor="edit-code">User code</Label>
                    <Input
                      id="edit-code"
                      autoComplete="off"
                      maxLength={6}
                      size="touch"
                      className="font-semibold uppercase"
                      aria-invalid={!!errors.userCode || undefined}
                      {...register('userCode')}
                    />
                  </div>
                )}
              </div>
              {(errors.displayName || errors.userCode) && (
                <p className="text-[13px] text-danger-fg">
                  {errors.displayName?.message ?? errors.userCode?.message}
                </p>
              )}
              {isDirty && (
                <Button
                  needsInternet
                  type="submit"
                  size="md"
                  className="min-h-[48px]"
                  disabled={isSubmitting || busy}
                >
                  {isSubmitting ? 'Saving…' : 'Save'}
                </Button>
              )}
            </form>
            {/* A wrong store picked at Add user; the server refuses once they have a day or vale. */}
            {hasStore && !canMove && (
              <div>
                <p className="mb-[2px] text-[13px] text-text/70">Store</p>
                <p className="text-[15px] font-semibold">
                  {places.data.find((place) => place.id === user.placeId)?.name ?? MAIN_STORE}
                </p>
              </div>
            )}
            {hasStore && canMove && (
              <ChoiceChips
                label="Store"
                options={[
                  { value: '', label: MAIN_STORE },
                  ...places.data.map((place) => ({ value: place.id, label: place.name })),
                ]}
                value={user.placeId ?? ''}
                onChange={(id) =>
                  setPending({
                    kind: 'place',
                    id: id || null,
                    name: places.data.find((place) => place.id === id)?.name ?? MAIN_STORE,
                  })
                }
              />
            )}
          </section>
          <OwnClockIn
            key={`${user.uid}-${user.ownClockIn ?? ''}`}
            user={user}
            place={places.data.find((place) => place.id === user.placeId)}
            onDone={setNotice}
          />
        </>
      )}

      <section className={cn(CARD, 'gap-[4px] pt-[6px]', !user.active && 'pb-[6px]')}>
        {sortedDevices.length === 0 ? (
          <p className="flex min-h-[44px] items-center text-[14.5px] text-neutral-700">
            No device yet
          </p>
        ) : (
          <OpenMore title="Devices" value={sortedDevices.length} className="border-b-0">
            <ul className="m-0 flex list-none flex-col p-0">
              {sortedDevices.map((device) => {
                const Icon = deviceIcon(device.label);
                return (
                  <li
                    key={device.deviceTag}
                    className="flex min-h-[52px] items-center gap-[12px] border-t border-divider py-[8px]"
                  >
                    <Icon size={20} strokeWidth={ICON_STROKE} aria-hidden />
                    <div className="min-w-0 flex-1 leading-[1.3]">
                      <div className="text-[14.5px] font-semibold [overflow-wrap:anywhere]">
                        {device.label}
                      </div>
                      <div className="text-[12.5px] text-neutral-700">
                        {describeLastSeen(device.lastSeenAt, { active: user.active })} · tag{' '}
                        {device.deviceTag}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </OpenMore>
        )}
        {user.active && (
          <div className="grid grid-cols-2 gap-[10px]">
            <Button
              needsInternet
              variant="secondary"
              size="md"
              className="min-h-[48px] px-[6px]"
              disabled={busy}
              onClick={requestResetLink}
            >
              <KeyRound size={16} strokeWidth={ICON_STROKE} aria-hidden />
              Reset password
            </Button>
            <Button
              needsInternet
              variant="secondary"
              size="md"
              className="min-h-[48px] px-[6px]"
              disabled={busy}
              onClick={() => setPending({ kind: 'signOut' })}
            >
              <LogOut size={16} strokeWidth={ICON_STROKE} aria-hidden />
              Sign out devices
            </Button>
          </div>
        )}
      </section>

      {user.active && !isSelf && (
        <Button
          needsInternet
          variant="danger"
          size="md"
          className="min-h-[48px]"
          disabled={busy}
          onClick={() => {
            setReason('');
            setPending({ kind: 'deactivate' });
          }}
        >
          <UserX size={16} strokeWidth={ICON_STROKE} aria-hidden />
          Deactivate
        </Button>
      )}

      <Dialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
        {pending?.kind === 'role' && (
          <DialogContent>
            <DialogTitle>
              Change {user.displayName}'s role to {ROLE_LABELS[pending.role]}?
            </DialogTitle>
            <DialogDescription>They must sign in again.</DialogDescription>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                size="md"
                disabled={busy}
                onClick={() =>
                  run(
                    () => api.setUserRole({ uid: user.uid, role: pending.role }),
                    `${user.displayName} is now ${ROLE_LABELS[pending.role]}.`,
                  )
                }
              >
                {busy ? 'Changing…' : 'Change role'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}

        {pending?.kind === 'place' && (
          <DialogContent>
            <DialogTitle>
              Move {user.displayName} to {pending.name}?
            </DialogTitle>
            <DialogDescription>Only before their first day or vale.</DialogDescription>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                size="md"
                disabled={busy}
                onClick={() =>
                  run(
                    () => setPersonPlace(user.uid, pending.id),
                    `${user.displayName} is now in ${pending.name}.`,
                    placeError,
                  )
                }
              >
                {busy ? 'Moving…' : 'Move'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}

        {pending?.kind === 'signOut' && (
          <DialogContent>
            <DialogTitle>Sign {user.displayName} out of all devices?</DialogTitle>
            <DialogDescription>
              An open device may keep working for up to an hour.
            </DialogDescription>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                size="md"
                disabled={busy}
                onClick={() =>
                  run(
                    () => api.signOutEverywhere({ uid: user.uid }),
                    `${user.displayName} is signed out everywhere.`,
                  )
                }
              >
                {busy ? 'Signing out…' : 'Sign out'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}

        {pending?.kind === 'deactivate' && (
          <DialogContent>
            <DialogTitle>Deactivate {user.displayName}?</DialogTitle>
            <DialogDescription>
              They can’t sign in until you reactivate them. {kept}
            </DialogDescription>
            <div>
              <Label htmlFor="deactivate-reason">Reason (optional)</Label>
              <Input
                id="deactivate-reason"
                value={reason}
                maxLength={200}
                onChange={(event) => setReason(event.target.value)}
                size="touch"
              />
            </div>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                size="md"
                className="bg-danger hover:bg-danger active:bg-danger"
                disabled={busy}
                onClick={() =>
                  run(
                    () =>
                      api.deactivateUser({
                        uid: user.uid,
                        ...(reason.trim() ? { reason: reason.trim() } : {}),
                      }),
                    `${user.displayName} is deactivated and signed out.`,
                  )
                }
              >
                {busy ? 'Deactivating…' : 'Deactivate'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}

        {pending?.kind === 'reactivate' && (
          <DialogContent>
            <DialogTitle>Reactivate {user.displayName}?</DialogTitle>
            <DialogDescription>They sign in with the same password.</DialogDescription>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button
                needsInternet
                size="md"
                disabled={busy}
                onClick={() =>
                  run(
                    () => api.reactivateUser({ uid: user.uid }),
                    `${user.displayName} can sign in again.`,
                  )
                }
              >
                {busy ? 'Reactivating…' : 'Reactivate'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}

        {pending?.kind === 'resetLink' && (
          <DialogContent>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription className="sr-only">
              One-time link for {user.displayName} to set a new password.
            </DialogDescription>
            <ResetLinkPanel link={pending.link} name={user.displayName} />
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md">
                  Done
                </Button>
              </DialogClose>
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
