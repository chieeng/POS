import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { ICON_STROKE } from '@/lib/utils';
import { AUTH_CARD } from './authCard';
import { AuthLayout } from './AuthLayout';
import { describeAuthError, type AuthErrorMessage } from './authErrors';
import { verifyTotp, type TotpChallenge } from './authService';
import { CodeInput } from './CodeInput';
import { totpCodeSchema, type TotpCodeValues } from './schemas';

interface TotpStepProps {
  challenge: TotpChallenge;
  onBack: () => void;
}

/** The Owner's second step (SEC-05): a 6-digit code from an authenticator app. */
export function TotpStep({ challenge, onBack }: TotpStepProps) {
  const [error, setError] = useState<AuthErrorMessage | null>(null);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<TotpCodeValues>({
    resolver: zodResolver(totpCodeSchema),
    defaultValues: { code: '' },
  });

  const onSubmit = handleSubmit(async ({ code }) => {
    setError(null);
    try {
      await verifyTotp(challenge, code);
    } catch (caught) {
      setError(describeAuthError(caught));
    }
  });

  return (
    <AuthLayout>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
        <Button variant="secondary" size="icon" onClick={onBack} aria-label="Back to sign in">
          <ArrowLeft size={18} strokeWidth={ICON_STROKE} aria-hidden />
        </Button>
        {/* Round 3: the code step is one raised card; how it works sits behind (i). */}
        <section className={AUTH_CARD}>
          <div className="flex items-center gap-[10px]">
            <div className="flex-1">
              <h1 className="text-[24px] leading-[1.1]">Enter your code</h1>
              <p className="mt-[4px] text-[14.5px] text-neutral-700">From your authenticator app</p>
            </div>
            <InfoTip label="About the code" align="end">
              Open your authenticator app and find POS. The code changes every 30 seconds.
            </InfoTip>
          </div>

          {error && (
            <Alert variant="danger">
              <b>{error.title}</b> {error.detail}
            </Alert>
          )}

          <Controller
            control={control}
            name="code"
            render={({ field }) => (
              <CodeInput
                ref={field.ref}
                value={field.value}
                onChange={(next) => {
                  field.onChange(next);
                  // The sixth digit sends the code; no button to tap.
                  if (next.length === 6 && field.value.length < 6 && !isSubmitting) void onSubmit();
                }}
                onBlur={field.onBlur}
                name={field.name}
                autoFocus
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
            {isSubmitting ? 'Checking…' : 'Verify'}
          </Button>
        </section>
      </form>
    </AuthLayout>
  );
}
