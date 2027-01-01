import { OpenMore } from '@/components/ui/open-more';
import { zodResolver } from '@hookform/resolvers/zod';
import { Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn, ICON_STROKE } from '@/lib/utils';
import { AUTH_CARD } from './authCard';
import { AuthLayout } from './AuthLayout';
import { describeAuthError, type AuthErrorMessage } from './authErrors';
import {
  finishTotpEnrollment,
  signOutUser,
  startTotpEnrollment,
  type TotpEnrollment,
} from './authService';
import { CodeInput } from './CodeInput';
import { totpCodeSchema, type TotpCodeValues } from './schemas';

/**
 * SEC-05: the Owner must turn on two-step sign-in before using the app. Shown to an Owner
 * whose sign-in had no authenticator step. RLS and the Edge Function refuse Owner access without
 * it, so skipping this screen gains nothing.
 */
export function EnrollTotpPage() {
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null);
  const [error, setError] = useState<AuthErrorMessage | null>(null);
  const [copied, setCopied] = useState(false);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TotpCodeValues>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: '' },
  });

  useEffect(() => {
    let cancelled = false;
    startTotpEnrollment()
      .then((started) => {
        if (!cancelled) setEnrollment(started);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setError(describeAuthError(caught));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const onSubmit = handleSubmit(async ({ code }) => {
    if (!enrollment) return;
    setError(null);
    try {
      await finishTotpEnrollment(enrollment, code);
      // The current session was made without the second step; start a fresh one that has it.
      await signOutUser('two-step-ready');
    } catch (caught) {
      setError(describeAuthError(caught));
    }
  });

  const copyKey = async () => {
    if (!enrollment) return;
    try {
      await navigator.clipboard.writeText(enrollment.secretKey);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
        <div>
          {/* A hyphenated word never breaks at its hyphen (QA row 1). */}
          <h1 className="text-[26px] leading-[1.1]">
            Turn on <span className="whitespace-nowrap">two-step</span>{' '}
            <span className="whitespace-nowrap">sign-in</span>
          </h1>
          <p className="mt-[4px] text-[15px] text-neutral-800">
            With an app like Google Authenticator
          </p>
        </div>

        {error && (
          <Alert variant="danger">
            <b>{error.title}</b> {error.detail}
          </Alert>
        )}

        {!enrollment && !error && (
          <p role="status" className="text-neutral-700">
            Loading…
          </p>
        )}

        {enrollment && (
          <>
            <section className={cn(AUTH_CARD, 'pb-0')}>
              <h2 className="font-body text-[17px] font-bold">1. Add POS to the app</h2>
              <div className="grid grid-cols-2 gap-[10px]">
                <Button size="md" className="min-h-[52px] px-[8px]" asChild>
                  <a href={enrollment.otpauthUrl}>Open the app</a>
                </Button>
                <Button
                  variant="secondary"
                  size="md"
                  className="min-h-[52px] px-[8px]"
                  onClick={copyKey}
                >
                  <Copy size={16} strokeWidth={ICON_STROKE} aria-hidden />
                  {copied ? 'Copied' : 'Copy key'}
                </Button>
              </div>
              <OpenMore title="App on another phone? Scan" className="-mt-[8px] border-b-0">
                {/* Always dark on white, in both themes, so every camera can read it. */}
                <img
                  src={enrollment.qrCode}
                  alt="QR code to add POS to your authenticator app"
                  width={184}
                  height={184}
                  className="size-[184px] self-center rounded-[16px] bg-[#fff] p-[10px]"
                />
                <div className="font-mono text-[16px] font-semibold break-all select-all">
                  {enrollment.secretKey}
                </div>
              </OpenMore>
            </section>

            <section className={AUTH_CARD}>
              <h2 className="font-body text-[17px] font-bold">2. Type the 6-digit code</h2>
              <Controller
                control={control}
                name="code"
                render={({ field }) => (
                  <CodeInput
                    ref={field.ref}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    name={field.name}
                    aria-label="6-digit code"
                    aria-describedby={errors.code ? 'code-error' : undefined}
                    invalid={!!errors.code || error?.kind === 'wrong-code'}
                  />
                )}
              />
              {errors.code && (
                <p id="code-error" className="text-[13px] text-danger-fg">
                  {errors.code.message}
                </p>
              )}
              <Button needsInternet type="submit" size="lg" disabled={isSubmitting}>
                {isSubmitting ? 'Checking…' : 'Turn on'}
              </Button>
            </section>
          </>
        )}

        <Button variant="secondary" className="min-h-[48px]" onClick={() => signOutUser()}>
          Sign out
        </Button>
      </form>
    </AuthLayout>
  );
}
