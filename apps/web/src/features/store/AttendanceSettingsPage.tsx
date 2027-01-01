import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type UseFormRegisterReturn } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { describeSaveError, updateBranchSettings, useBranch } from './data';
import { attendanceSchema, LATE_DEDUCTION_OPTIONS, type AttendanceValues } from './schemas';
import { saveWorkPlace, usePickedPlace, usePlaceChoice, type WorkPlace } from './places';
import { StoreBox } from './StoreBox';
import { DoneNotice, ReloadNotice } from '@/components/page-chrome';

const sectionClass =
  'flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const headingClass = 'font-body text-[15px] font-bold';

/** The daily rate used in the example under "Late deduction". Only an illustration. */
const EXAMPLE_RATE = 600;
const EXAMPLE_MINUTES = 10;

const peso = formatPeso;

function Field({
  id,
  label,
  hint,
  quiet = false,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  /** Read out only: the group's (i) already shows it. */
  quiet?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div>
      {/* Round 3: the help sits behind (i) by the label; errors stay on screen. */}
      <span className="mb-[5px] flex items-center gap-[6px]">
        <Label htmlFor={id} className="mb-0 text-[13px]">
          {label}
        </Label>
        {hint && !quiet && (
          <InfoTip label={`About ${label.toLowerCase()}`} className="-my-[8px]">
            {hint}
          </InfoTip>
        )}
      </span>
      {children}
      {error ? (
        <p id={`${id}-error`} className="mt-[5px] text-[13px] text-danger-fg">
          {error}
        </p>
      ) : (
        hint && (
          <span id={`${id}-hint`} className="sr-only">
            {hint}
          </span>
        )
      )}
    </div>
  );
}

const describedBy = (id: string, error?: unknown) => (error ? `${id}-error` : `${id}-hint`);

/** The rules of a store: the main one's row, or the second store's (ATT-17). */
type Rules = WorkPlace & { ownerClocksIn?: boolean };

const valuesFrom = (branch: Rules): AttendanceValues => ({
  morningClockIn: branch.morningClockIn,
  afternoonClockIn: branch.afternoonClockIn,
  afternoonLine: branch.afternoonLine,
  morningOutLine: branch.morningOutLine,
  earliestOut: branch.earliestOut,
  graceMinutes: String(branch.graceMinutes),
  lateDeduction: branch.lateDeduction,
  latePenalty: String(branch.latePenalty),
  paidHours: String(Math.round((branch.paidMinutesPerDay / 60) * 100) / 100),
  afternoonDayCredit: branch.afternoonDayCredit === 1 ? '1' : '0.5',
  ownerClocksIn: branch.ownerClocksIn ? 'yes' : 'no',
});

/**
 * Settings > Attendance (ATT-07): shift clock-in times, grace, the late deduction, the
 * afternoon-only day and whether the Owner clocks in. A change applies from the next clock-in;
 * every record keeps the rules it was made with (ATT-09).
 */
export function AttendanceSettingsPage() {
  const { branch, loading, error } = useBranch();
  const [version, setVersion] = useState(0);
  const { places, place, choose } = usePickedPlace(version);
  // The second store was picked on another page: wait for its rules, never show the main store's.
  const picked = usePlaceChoice((choice) => choice.placeId) !== null;

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader title="Attendance" backTo="/settings" backLabel="Back to settings" />
      {!error && branch && (
        <StoreBox places={places.data} value={place?.id ?? null} onChange={choose} />
      )}
      {error || (places.error && picked) ? (
        <ReloadNotice>Couldn&apos;t load the attendance settings</ReloadNotice>
      ) : loading || !branch || (places.loading && picked) ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        <AttendanceForm
          key={place?.id ?? 'main'}
          branch={place ?? branch}
          placeId={place?.id ?? null}
          onSaved={() => setVersion((v) => v + 1)}
        />
      )}
    </div>
  );
}

function AttendanceForm({
  branch,
  placeId,
  onSaved,
}: {
  branch: Rules;
  /** null: the main store. */
  placeId: string | null;
  /** The second store's row isn't live: load it again. */
  onSaved: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<AttendanceValues>({
    resolver: zodResolver(attendanceSchema),
    defaultValues: valuesFrom(branch),
  });

  // Keep the form in step with changes saved elsewhere, unless the Owner is editing it.
  useEffect(() => {
    if (!isDirty) reset(valuesFrom(branch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch]);

  const lateDeduction = useWatch({ control, name: 'lateDeduction' });
  const paidHours = Number(useWatch({ control, name: 'paidHours' }));

  const example =
    lateDeduction === 'none'
      ? null
      : lateDeduction === 'minutes'
        ? paidHours >= 1
          ? `Example: ${EXAMPLE_MINUTES} minutes late, ${peso(EXAMPLE_RATE)} a day: −${peso((EXAMPLE_RATE / (paidHours * 60)) * EXAMPLE_MINUTES)}`
          : null
        : null;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    setSaved(false);
    try {
      const rules = {
        morning_clock_in: values.morningClockIn,
        afternoon_clock_in: values.afternoonClockIn,
        afternoon_line: values.afternoonLine,
        morning_out_line: values.morningOutLine,
        earliest_out: values.earliestOut,
        grace_minutes: Number(values.graceMinutes),
        late_deduction: values.lateDeduction,
        late_penalty: Number(values.latePenalty),
        paid_minutes_per_day: Math.round(Number(values.paidHours) * 60),
        afternoon_day_credit: values.afternoonDayCredit === '1' ? (1 as const) : (0.5 as const),
      };
      if (placeId) {
        await saveWorkPlace(placeId, rules);
        onSaved();
      } else {
        await updateBranchSettings({ ...rules, owner_clocks_in: values.ownerClocksIn === 'yes' });
      }
      reset(values);
      setSaved(true);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
      {error && <Alert variant="danger">{error}</Alert>}

      <section className={sectionClass} aria-labelledby="shifts-heading">
        <h2 id="shifts-heading" className={headingClass}>
          Shifts{' '}
          <InfoTip label="About shifts">
            Late: a time in after the start plus the grace minutes. The minutes late count from the
            start. Out before “Earliest time out” is early out; after it is overtime.
          </InfoTip>
        </h2>
        <div className="grid grid-cols-2 items-end gap-x-[12px] gap-y-[14px]">
          <Field
            id="att-morning"
            quiet
            label="Morning start"
            hint="After this plus the grace period, a morning start is late."
            error={errors.morningClockIn?.message}
          >
            <Input
              id="att-morning"
              type="time"
              step={60}
              aria-invalid={!!errors.morningClockIn || undefined}
              aria-describedby={describedBy('att-morning', errors.morningClockIn)}
              {...register('morningClockIn')}
            />
          </Field>
          <Field
            id="att-afternoon"
            quiet
            label="Afternoon start"
            hint="Latest time in for an afternoon half day, plus the grace period."
            error={errors.afternoonClockIn?.message}
          >
            <Input
              id="att-afternoon"
              type="time"
              step={60}
              aria-invalid={!!errors.afternoonClockIn || undefined}
              aria-describedby={describedBy('att-afternoon', errors.afternoonClockIn)}
              {...register('afternoonClockIn')}
            />
          </Field>
          <TimeField
            id="att-afternoon-line"
            label="Half day: in from"
            hint="Time in from this time on counts as an afternoon half day."
            error={errors.afternoonLine?.message}
            register={register('afternoonLine')}
          />
          <TimeField
            id="att-morning-out"
            label="Half day: out before"
            hint="A morning start that clocks out before this is a morning half day."
            error={errors.morningOutLine?.message}
            register={register('morningOutLine')}
          />
          <TimeField
            id="att-earliest-out"
            label="Earliest time out"
            hint="Out before this is marked early out; after it, the minutes are recorded as overtime."
            error={errors.earliestOut?.message}
            register={register('earliestOut')}
          />
          <Field
            id="att-grace"
            quiet
            label="Grace (minutes)"
            hint="A clock-in up to this long after the shift time is on time. After that it is late, and the minutes late count from the shift time."
            error={errors.graceMinutes?.message}
          >
            <Input
              id="att-grace"
              inputMode="numeric"
              autoComplete="off"
              aria-invalid={!!errors.graceMinutes || undefined}
              aria-describedby={describedBy('att-grace', errors.graceMinutes)}
              {...register('graceMinutes')}
            />
          </Field>
        </div>
      </section>

      <section className={sectionClass} aria-labelledby="late-heading">
        <h2 id="late-heading" className={headingClass}>
          Late deduction
        </h2>
        <Controller
          control={control}
          name="lateDeduction"
          render={({ field }) => (
            <Segmented
              label="Late deduction"
              fit
              options={LATE_DEDUCTION_OPTIONS}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        {lateDeduction === 'minutes' && (
          <Field
            id="att-hours"
            label="Paid hours per day"
            hint="Each minute late deducts the daily rate divided by these minutes."
            error={errors.paidHours?.message}
          >
            <Input
              id="att-hours"
              inputMode="decimal"
              autoComplete="off"
              className="max-w-[140px]"
              aria-invalid={!!errors.paidHours || undefined}
              aria-describedby={describedBy('att-hours', errors.paidHours)}
              {...register('paidHours')}
            />
          </Field>
        )}
        {lateDeduction === 'flat' && (
          <>
            <Field
              id="att-penalty"
              label="Each late day (₱)"
              hint="Deducted once for each late day, however few minutes late."
              error={errors.latePenalty?.message}
            >
              <Input
                id="att-penalty"
                inputMode="decimal"
                autoComplete="off"
                className="max-w-[160px]"
                aria-invalid={!!errors.latePenalty || undefined}
                aria-describedby={describedBy('att-penalty', errors.latePenalty)}
                {...register('latePenalty')}
              />
            </Field>
            <Alert variant="warn">A flat amount may not be allowed</Alert>
            <p className="m-0 text-[13.5px] text-neutral-700">
              A fine above the pay for the time missed may break labor rules. Ask DOLE, or use
              “Minutes late”.
            </p>
          </>
        )}
        {example && (
          <p className="text-[13.5px] text-neutral-800" aria-live="polite">
            {example}
          </p>
        )}
      </section>

      <section className={sectionClass} aria-labelledby="pay-heading">
        <h2 id="pay-heading" className={headingClass}>
          Other rules
        </h2>
        <div>
          <Label className="text-[13px]">Afternoon start counts as</Label>
          <Controller
            control={control}
            name="afternoonDayCredit"
            render={({ field }) => (
              <Segmented
                label="Afternoon start counts as"
                options={[
                  { value: '0.5', label: 'Half day' },
                  { value: '1', label: 'Full day' },
                ]}
                value={field.value}
                onChange={field.onChange}
              />
            )}
          />
        </div>
        {/* The Admin works in the main store. */}
        {!placeId && (
          <div>
            <Label className="text-[13px]">Admin clocks in too</Label>
            <Controller
              control={control}
              name="ownerClocksIn"
              render={({ field }) => (
                <Segmented
                  label="Admin clocks in too"
                  options={[
                    { value: 'no', label: 'No' },
                    { value: 'yes', label: 'Yes' },
                  ]}
                  value={field.value}
                  onChange={field.onChange}
                />
              )}
            />
          </div>
        )}
      </section>

      <p className="text-[13px] text-neutral-700">Applies from the next clock-in.</p>
      <div className="flex flex-wrap items-center gap-[12px]">
        <Button
          needsInternet
          type="submit"
          aria-label="Save attendance rules"
          className="min-h-[56px] w-full text-[16px]"
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save'}
        </Button>
        {saved && !isDirty && <DoneNotice onGone={() => setSaved(false)}>Saved.</DoneNotice>}
      </div>
    </form>
  );
}

/** A time of day with its label, hint and error (Manila time). */
function TimeField({
  id,
  label,
  hint,
  error,
  register,
}: {
  id: string;
  label: string;
  hint: string;
  error: string | undefined;
  register: UseFormRegisterReturn;
}) {
  return (
    <Field id={id} label={label} hint={hint} quiet error={error}>
      <Input
        id={id}
        type="time"
        step={60}
        aria-invalid={!!error || undefined}
        aria-describedby={describedBy(id, error)}
        {...register}
      />
    </Field>
  );
}
