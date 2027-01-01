import { ICON_STROKE } from '@/lib/utils';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { SessionUser } from '@/stores/session';
import { AUTH_CARD } from './authCard';
import { AuthNotices } from './AuthLayout';
import { describeAuthError, type AuthErrorMessage } from './authErrors';
import { requestSignOut } from '@/features/outbox/signOut';
import { useBrowserOnline } from '@/hooks/useOnline';
import { confirmPassword, signOutUser } from './authService';
import { checkOfflinePassword, hasOfflineUnlock } from './offlineUnlock';
import { initialsOf, ROLE_LABELS } from './roles';
import { unlockSchema, type UnlockValues } from './schemas';
import { unlockIdle } from './useIdleLock';
import { useTurnstile } from './useTurnstile';

const NEEDS_INTERNET: AuthErrorMessage = {
  kind: 'offline',
  title: 'Connect to the internet to unlock.',
  detail: '',
};

interface IdleLockProps {
  user: SessionUser;
  minutes: number;
}

/**
 * AUTH-05 lock screen, shown over the blurred app. Work in progress stays mounted behind it.
 * Full screen on phones, a centered card from tablet width up.
 */
export function IdleLock({ user, minutes }: IdleLockProps) {
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<AuthErrorMessage | null>(null);
  const { containerRef, getToken } = useTurnstile();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UnlockValues>({
    resolver: zodResolver(unlockSchema),
    defaultValues: { password: '' },
  });

  // The browser's own signal, as the unlock below uses: a wrong "offline" from the connection
  // check must never stop someone unlocking (the server's answer decides).
  const online = useBrowserOnline();
  const offlineReady = hasOfflineUnlock(user.uid);

  // AUTH-05: without internet, the password is checked against the hash kept on this device.
  const unlockOffline = async (password: string) => {
    const checked = await checkOfflinePassword(user.uid, password);
    if (checked.result === 'ok') {
      unlockIdle();
    } else if (checked.result === 'none') {
      setError(NEEDS_INTERNET);
    } else {
      setError({
        kind: 'wrong-credentials',
        title: 'Wrong password.',
        detail:
          checked.triesLeft > 0
            ? `${checked.triesLeft} ${checked.triesLeft === 1 ? 'try' : 'tries'} left.`
            : 'Connect to unlock.',
      });
    }
  };

  const onSubmit = handleSubmit(async ({ password }) => {
    setError(null);
    if (!navigator.onLine) {
      await unlockOffline(password);
      return;
    }
    try {
      await confirmPassword(password, await getToken());
      unlockIdle();
    } catch (caught) {
      const described = describeAuthError(caught);
      if (described.kind === 'offline') {
        // The device says online, but the server or the CAPTCHA could not be reached.
        await unlockOffline(password);
      } else if (described.kind === 'wrong-credentials') {
        setError({ ...described, title: 'Wrong password.', detail: 'Try again.' });
      } else if (described.kind === 'disabled' || described.kind === 'recent-sign-in-needed') {
        await signOutUser();
      } else {
        setError(described);
      }
    }
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="lock-title"
      className="fixed inset-0 z-50 mx-auto grid max-w-[480px] overflow-y-auto bg-bg md:place-items-center md:bg-bg/30 md:p-[24px]"
    >
      <form
        onSubmit={onSubmit}
        noValidate
        className="flex w-full flex-col items-center gap-[14px] px-[16px] pb-[28px] md:w-[440px] md:items-start md:rounded-[40px] md:bg-bg md:p-[36px] md:shadow-[var(--shadow-lg)]"
      >
        <AuthNotices>
          <div
            aria-hidden
            className="grid size-[72px] place-items-center rounded-full bg-accent-2-300 text-[24px] font-bold text-accent-2-900"
          >
            {initialsOf(user.displayName)}
          </div>
          <h1 id="lock-title" className="text-center text-[24px] leading-[1.2]">
            Locked after {minutes} min
          </h1>
          <div className="mb-[6px] text-[15px] text-neutral-800">
            {user.displayName} · {ROLE_LABELS[user.role]}
          </div>

          {error ? (
            <Alert variant={error === NEEDS_INTERNET ? 'offline' : 'danger'} className="w-full">
              <b>{error.title}</b> {error.detail}
            </Alert>
          ) : (
            !online &&
            !offlineReady && (
              <Alert variant="offline" className="w-full">
                <b>{NEEDS_INTERNET.title}</b> {NEEDS_INTERNET.detail}
              </Alert>
            )
          )}

          <div className={AUTH_CARD}>
            <div>
              <Label htmlFor="unlock-password" className="text-[13px]">
                Password
              </Label>
              <div className="relative">
                <Input
                  id="unlock-password"
                  type={shown ? 'text' : 'password'}
                  autoComplete="current-password"
                  className="min-h-[52px] pr-[52px] text-[16px]"
                  aria-invalid={
                    !!errors.password || error?.kind === 'wrong-credentials' || undefined
                  }
                  aria-describedby={errors.password ? 'unlock-error' : undefined}
                  {...register('password')}
                />
                <button
                  type="button"
                  onClick={() => setShown((value) => !value)}
                  aria-label={shown ? 'Hide password' : 'Show password'}
                  aria-pressed={shown}
                  className="absolute top-[4px] right-[4px] grid size-[44px] place-items-center rounded-full text-neutral-700 hover:bg-text/7"
                >
                  {shown ? (
                    <EyeOff size={19} strokeWidth={ICON_STROKE} aria-hidden />
                  ) : (
                    <Eye size={19} strokeWidth={ICON_STROKE} aria-hidden />
                  )}
                </button>
              </div>
              {errors.password && (
                <p id="unlock-error" className="mt-[5px] text-[13px] text-danger-fg">
                  {errors.password.message}
                </p>
              )}
            </div>

            {/* SEC-06: Turnstile. Empty unless Cloudflare asks for a challenge. */}
            <div ref={containerRef} className="empty:hidden" />

            <Button type="submit" size="lg" disabled={isSubmitting || (!online && !offlineReady)}>
              {isSubmitting ? 'Unlocking…' : 'Unlock'}
            </Button>
          </div>
          <Button
            variant="secondary"
            className="min-h-[48px] w-full"
            onClick={() => void requestSignOut()}
          >
            Sign in as someone else
          </Button>
        </AuthNotices>
      </form>
    </div>
  );
}
