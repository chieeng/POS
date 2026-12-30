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
import { PageHeader } from '@/features/settings/PageHeader';
import { api, describeApiError } from '@/lib/api';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { describeLastSeen, useDevices, useUsers, type DeviceRecord, type UserRecord } from './data';
import { OwnClockIn } from './OwnClockIn';
import { ResetLinkPanel } from './ResetLinkPanel';
import { editUserSchema, STAFF_ROLE_OPTIONS, type EditUserValues } from './schemas';
import { RoleTag, StatusTag } from './UsersPage';
import { PageNotice, DoneNotice } from '@/components/page-chrome';

/** The latest few devices show; the rest are one tap away, so the actions stay near. */
const FEW_DEVICES = 3;

type Pending =
  | { kind: 'role'; role: Role }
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
    <div className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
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
  // The full name everywhere a button or dialog names the person: two staff may share a first
  // name (the Nov 29, 2026 test: a role change went to the wrong "Test").

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<EditUserValues>({
    resolver: zodResolver(editUserSchema),
    defaultValues: { displayName: user.displayName, userCode: user.userCode },
  });

  // Keep the form in step with live changes made elsewhere.
  useEffect(() => {
    reset({ displayName: user.displayName, userCode: user.userCode });
  }, [reset, user.displayName, user.userCode]);

  /** Runs one Owner action, then closes the dialog and reports the result. */
  const run = async (action: () => Promise<unknown>, done: string | null) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      setPending(null);
      setNotice(done);
    } catch (caught) {
      setPending(null);
      setError(describeApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  const saveDetails = handleSubmit((values) =>
    run(() => api.updateUser({ uid: user.uid, ...values }), 'Saved.'),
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

  const [allDevices, setAllDevices] = useState(false);
  const sortedDevices = [...devices].sort(
    (a, b) => (b.lastSeenAt?.getTime() ?? 0) - (a.lastSeenAt?.getTime() ?? 0),
  );

  return (
    <>
      {/* The name is in the top bar; the avatar, e-mail and tags share one row (Dec 6, 2026). */}
      <div className="flex items-center gap-[12px]">
        <Avatar name={user.displayName} className="size-[48px] text-[17px]" />
        <div className="flex min-w-0 flex-col gap-[4px] leading-[1.3]">
          <h2 className="sr-only">{user.displayName}</h2>
          <div className="text-[14px] text-neutral-800 [overflow-wrap:anywhere]">{user.email}</div>
          <div className="flex flex-wrap gap-[6px]">
            <RoleTag role={user.role} />
            <StatusTag active={user.active} />
          </div>
        </div>
      </div>

      {error && <PageNotice variant="danger">{error}</PageNotice>}
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}

      {!user.active ? (
        <>
          <p className="text-[14px] text-neutral-700">Turned off. Its sales are kept.</p>
          {!isSelf && (
            <Button
              needsInternet
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => setPending({ kind: 'reactivate' })}
            >
              <UserCheck size={16} strokeWidth={ICON_STROKE} aria-hidden />
              Reactivate {user.displayName}
            </Button>
          )}
        </>
      ) : (
        <>
          <div className="grid grid-cols-[92px_minmax(0,1fr)] items-center gap-x-[12px]">
            <Label className="mb-0">Role</Label>
            {user.role === 'owner' || user.role === 'viewer' || isSelf ? (
              <p className="text-[13.5px] text-neutral-700">
                {isSelf
                  ? 'You cannot change your own role.'
                  : `The ${ROLE_LABELS[user.role]} role cannot be changed here.`}
              </p>
            ) : (
              <Segmented
                label="Role"
                options={STAFF_ROLE_OPTIONS}
                value={user.role}
                disabled={busy}
                onChange={(role) => setPending({ kind: 'role', role })}
              />
            )}
          </div>

          <form onSubmit={saveDetails} noValidate className="flex flex-col gap-[10px]">
            <div className="grid grid-cols-[1fr_120px] gap-[10px]">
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
                className="self-end"
                disabled={isSubmitting || busy}
              >
                {isSubmitting ? 'Saving…' : 'Save'}
              </Button>
            )}
          </form>
          <OwnClockIn key={`${user.uid}-${user.ownClockIn ?? ''}`} user={user} />
        </>
      )}

      <h3 className="mt-[4px] font-body text-[15px] font-bold">Devices · {sortedDevices.length}</h3>
      {sortedDevices.length === 0 ? (
        <p className="text-[14px] text-neutral-700">No device has signed in yet.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {(allDevices ? sortedDevices : sortedDevices.slice(0, FEW_DEVICES)).map((device) => {
            const Icon = deviceIcon(device.label);
            return (
              <li
                key={device.deviceTag}
                className="flex min-h-[52px] items-center gap-[12px] border-b border-divider py-[8px] last:border-b-0"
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
      )}
      {!allDevices && sortedDevices.length > FEW_DEVICES && (
        <Button
          variant="ghost"
          className="-my-[8px] min-h-[44px] self-start px-0 font-bold text-text underline underline-offset-[3px] hover:bg-transparent"
          onClick={() => setAllDevices(true)}
        >
          Show all {sortedDevices.length}
        </Button>
      )}

      {user.active && (
        <div className="mt-[8px] flex flex-col gap-[8px]">
          <Button
            needsInternet
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={requestResetLink}
          >
            <KeyRound size={16} strokeWidth={ICON_STROKE} aria-hidden />
            Password reset link
          </Button>
          <Button
            needsInternet
            variant="secondary"
            size="md"
            disabled={busy}
            onClick={() => setPending({ kind: 'signOut' })}
          >
            <LogOut size={16} strokeWidth={ICON_STROKE} aria-hidden />
            Sign out of all devices
          </Button>
          {!isSelf && (
            <Button
              needsInternet
              variant="quiet"
              size="md"
              className="font-bold text-danger-fg"
              disabled={busy}
              onClick={() => {
                setReason('');
                setPending({ kind: 'deactivate' });
              }}
            >
              <UserX size={16} strokeWidth={ICON_STROKE} aria-hidden />
              Deactivate {user.displayName}
            </Button>
          )}
        </div>
      )}

      <Dialog open={pending !== null} onOpenChange={(open) => !open && !busy && setPending(null)}>
        {pending?.kind === 'role' && (
          <DialogContent>
            <DialogTitle>
              Change {user.displayName}'s role to {ROLE_LABELS[pending.role]}?
            </DialogTitle>
            <DialogDescription>They must sign in again on every device.</DialogDescription>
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

        {pending?.kind === 'signOut' && (
          <DialogContent>
            <DialogTitle>Sign {user.displayName} out of all devices?</DialogTitle>
            <DialogDescription>
              For a lost phone. An open device may keep working for up to an hour. They can sign in
              again.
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
              They are signed out and can’t sign in. Their sales are kept. You can reactivate them
              later.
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
            <DialogDescription>They can sign in again with the same password.</DialogDescription>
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
            <DialogTitle>Password reset link</DialogTitle>
            <DialogDescription className="sr-only">
              One-time link for {user.displayName} to set a new password.
            </DialogDescription>
            <ResetLinkPanel link={pending.link} name={user.displayName} />
            <DialogActions>
              <DialogClose asChild>
                <Button size="md">Done</Button>
              </DialogClose>
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
