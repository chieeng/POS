import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, ExternalLink, LocateFixed } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso, vatPart } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { PaymentAccountsSection } from './PaymentAccountsSection';
import { DiscountsSection } from '@/features/discounts/DiscountsSection';
import { DealsSection } from '@/features/deals/DealsSection';
import { describeSaveError, updateBranchSettings, useBranch, type BranchSettings } from './data';
import {
  currentLocation,
  formatCoordinates,
  LocationError,
  mapsUrl,
  parseCoordinates,
  type Fix,
} from './geo';
import {
  checkoutSchema,
  storeDetailsSchema,
  storeLocationSchema,
  type CheckoutValues,
  type StoreDetailsValues,
  type StoreLocationValues,
} from './schemas';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';

const sectionClass =
  'flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const headingClass = 'font-body text-[15px] font-bold';
const inputClass = 'min-h-[48px] bg-bg text-[15px]';

// Above this, a phone's reading is probably not good enough to set the store's location.
const GOOD_ACCURACY_M = 30;

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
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
        {hint && (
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

const describedBy = (id: string, error?: unknown, hint = true) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

const detailsFrom = (branch: BranchSettings): StoreDetailsValues => ({
  name: branch.name,
  address: branch.address ?? '',
  contact: branch.contact ?? '',
  tin: branch.tin ?? '',
  receiptFooter: branch.receiptFooter ?? '',
  idleLockMinutes: String(branch.idleLockMinutes),
  returnWindowDays: String(branch.returnWindowDays),
});

const checkoutFrom = (branch: BranchSettings): CheckoutValues => ({
  vatRegistered: branch.vatRegistered,
  vatRate: String(branch.vatRate),
  roundCash: branch.roundCash,
});

const locationFrom = (branch: BranchSettings): StoreLocationValues => ({
  coordinates:
    branch.storeLat === null || branch.storeLng === null
      ? ''
      : formatCoordinates(branch.storeLat, branch.storeLng),
  radius: String(branch.radiusM),
});

/** Settings > Store (SYS-01): the store's details and its location for clock-in (ATT-02). */
export function StoreSettingsPage() {
  const { branch, loading, error } = useBranch();

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader title="Store" backTo="/settings" backLabel="Back to settings" />
      {error ? (
        <ReloadNotice>Couldn&apos;t load the store settings</ReloadNotice>
      ) : loading || !branch ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        <>
          <div className="flex flex-col border-t border-divider">
            <Fold title="Store details" sub={branch.name}>
              <StoreDetailsForm branch={branch} />
            </Fold>
            <Fold
              title="VAT and cash rounding"
              sub={`${branch.vatRegistered ? `VAT ${branch.vatRate}%` : 'No VAT'} · ${branch.roundCash ? 'cash rounded to the peso' : 'no rounding'}`}
            >
              <CheckoutForm branch={branch} />
            </Fold>
            <Fold title="GCash and Maya accounts" sub="Where customers pay">
              <PaymentAccountsSection />
            </Fold>
            <Fold title="Discounts" sub="What staff can pick">
              <DiscountsSection />
            </Fold>
            <Fold title="Package deals" sub="3 for ₱60, bundles">
              <DealsSection />
            </Fold>
            <Fold
              title="Store location"
              sub={branch.storeLat === null ? 'Not set' : `Set · within ${branch.radiusM} m`}
            >
              <StoreLocationForm branch={branch} />
            </Fold>
          </div>
        </>
      )}
    </div>
  );
}

/** One setting group: a row that says what it is set to, and opens in place. */
function Fold({ title, sub, children }: { title: string; sub: string; children: ReactNode }) {
  return (
    <details className="group border-b border-divider">
      <summary className="flex min-h-[64px] cursor-pointer list-none items-center gap-[10px] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col gap-[2px]">
          <span className="text-[15.5px] font-bold">{title}</span>
          <span className="text-[13px] text-neutral-700">{sub}</span>
        </span>
        <ChevronDown
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="-mr-[3.5px] flex-none text-neutral-700 group-open:rotate-180"
        />
      </summary>
      <div className="pb-[16px]">{children}</div>
    </details>
  );
}

function StoreDetailsForm({ branch }: { branch: BranchSettings }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<StoreDetailsValues>({
    resolver: zodResolver(storeDetailsSchema),
    defaultValues: detailsFrom(branch),
  });

  // Keep the form in step with changes saved elsewhere, unless the Owner is editing it.
  useEffect(() => {
    if (!isDirty) reset(detailsFrom(branch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch]);

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    setSaved(false);
    try {
      await updateBranchSettings({
        name: values.name,
        address: values.address || null,
        contact: values.contact || null,
        tin: values.tin || null,
        receipt_footer: values.receiptFooter || null,
        idle_lock_minutes: Number(values.idleLockMinutes),
        return_window_days: Number(values.returnWindowDays),
      });
      reset(values);
      setSaved(true);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className={sectionClass} aria-labelledby="details-heading">
      <h2 id="details-heading" className={headingClass}>
        Store details
      </h2>
      {error && <Alert variant="danger">{error}</Alert>}

      <Field id="store-name" label="Store name" error={errors.name?.message}>
        <Input
          id="store-name"
          autoComplete="organization"
          className={inputClass}
          aria-invalid={!!errors.name || undefined}
          aria-describedby={describedBy('store-name', errors.name, false)}
          {...register('name')}
        />
      </Field>
      <Field id="store-address" label="Address" error={errors.address?.message}>
        <Input
          id="store-address"
          autoComplete="street-address"
          className={inputClass}
          aria-invalid={!!errors.address || undefined}
          aria-describedby={describedBy('store-address', errors.address, false)}
          {...register('address')}
        />
      </Field>
      <Field
        id="store-contact"
        label="Contact number"
        hint="Shown on receipts."
        error={errors.contact?.message}
      >
        <Input
          id="store-contact"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          className={inputClass}
          aria-invalid={!!errors.contact || undefined}
          aria-describedby={describedBy('store-contact', errors.contact)}
          {...register('contact')}
        />
      </Field>
      <Field
        id="store-tin"
        label="TIN"
        hint="Optional, for example 123-456-789-000."
        error={errors.tin?.message}
      >
        <Input
          id="store-tin"
          inputMode="numeric"
          autoComplete="off"
          className={inputClass}
          aria-invalid={!!errors.tin || undefined}
          aria-describedby={describedBy('store-tin', errors.tin)}
          {...register('tin')}
        />
      </Field>
      <Field
        id="store-footer"
        label="Receipt footer"
        hint="A short line at the bottom of every slip, for example “Thank you, come again!”"
        error={errors.receiptFooter?.message}
      >
        <Input
          id="store-footer"
          autoComplete="off"
          className={inputClass}
          aria-invalid={!!errors.receiptFooter || undefined}
          aria-describedby={describedBy('store-footer', errors.receiptFooter)}
          {...register('receiptFooter')}
        />
      </Field>
      <Field
        id="store-idle"
        label="Lock after (minutes idle)"
        hint="The app asks for the password again after this long without use, on every device."
        error={errors.idleLockMinutes?.message}
      >
        <Input
          id="store-idle"
          inputMode="numeric"
          autoComplete="off"
          className={`${inputClass} max-w-[140px]`}
          aria-invalid={!!errors.idleLockMinutes || undefined}
          aria-describedby={describedBy('store-idle', errors.idleLockMinutes)}
          {...register('idleLockMinutes')}
        />
      </Field>
      <Field
        id="store-returns"
        label="Returns allowed for (days after the sale)"
        hint="After this, only a defective item can be returned, with your approval and a reason."
        error={errors.returnWindowDays?.message}
      >
        <Input
          id="store-returns"
          inputMode="numeric"
          autoComplete="off"
          className={`${inputClass} max-w-[140px]`}
          aria-invalid={!!errors.returnWindowDays || undefined}
          aria-describedby={describedBy('store-returns', errors.returnWindowDays)}
          {...register('returnWindowDays')}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-[12px]">
        <Button
          needsInternet
          type="submit"
          className="min-h-[52px] w-full"
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save details'}
        </Button>
        {saved && !isDirty && <DoneNotice onGone={() => setSaved(false)}>Saved.</DoneNotice>}
      </div>
    </form>
  );
}

/** SYS-01, POS-04, POS-07: VAT and cash rounding, as checkout will use them. */
function CheckoutForm({ branch }: { branch: BranchSettings }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<CheckoutValues>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: checkoutFrom(branch),
  });

  useEffect(() => {
    if (!isDirty) reset(checkoutFrom(branch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch]);

  const vatOn = useWatch({ control, name: 'vatRegistered' });
  const rateText = useWatch({ control, name: 'vatRate' });
  const rate = Number(rateText);
  const rateOk = checkoutSchema.shape.vatRate.safeParse(rateText).success;

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    setSaved(false);
    try {
      await updateBranchSettings({
        vat_registered: values.vatRegistered,
        vat_rate: Number(values.vatRate),
        round_cash: values.roundCash,
      });
      reset(values);
      setSaved(true);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className={sectionClass}
      aria-labelledby="checkout-heading"
    >
      <h2 id="checkout-heading" className={headingClass}>
        Checkout
      </h2>
      {error && <Alert variant="danger">{error}</Alert>}

      <SwitchRow
        id="store-vat"
        label="VAT registered"
        hint="Prices already include VAT. When this is on, every slip shows the VAT part of the total. Slips are never official receipts."
      >
        <Controller
          control={control}
          name="vatRegistered"
          render={({ field }) => (
            <Switch
              id="store-vat"
              checked={field.value}
              onCheckedChange={field.onChange}
              aria-describedby="store-vat-hint"
            />
          )}
        />
      </SwitchRow>
      {vatOn && (
        <Field
          id="store-vat-rate"
          label="VAT rate (%)"
          hint={
            rateOk
              ? `A ₱100.00 sale includes ${formatPeso(vatPart(100, rate))} VAT (₱100.00 × ${rateText} ÷ ${100 + rate}).`
              : 'The Philippine rate is 12%.'
          }
          error={errors.vatRate?.message}
        >
          <Input
            id="store-vat-rate"
            inputMode="decimal"
            autoComplete="off"
            className={`${inputClass} max-w-[140px]`}
            aria-invalid={!!errors.vatRate || undefined}
            aria-describedby={describedBy('store-vat-rate', errors.vatRate)}
            {...register('vatRate')}
          />
        </Field>
      )}

      <SwitchRow
        id="store-round"
        label="Round cash totals to the nearest peso"
        hint="The drawer is counted in whole pesos, so a ₱123.75 cash total is charged ₱124.00 and the slip shows “Rounding +₱0.25”. GCash and Maya stay exact."
      >
        <Controller
          control={control}
          name="roundCash"
          render={({ field }) => (
            <Switch
              id="store-round"
              checked={field.value}
              onCheckedChange={field.onChange}
              aria-describedby="store-round-hint"
            />
          )}
        />
      </SwitchRow>

      <div className="flex flex-wrap items-center gap-[12px]">
        <Button
          needsInternet
          type="submit"
          className="min-h-[52px] w-full"
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save checkout settings'}
        </Button>
        {saved && !isDirty && <DoneNotice onGone={() => setSaved(false)}>Saved.</DoneNotice>}
      </div>
    </form>
  );
}

/** A yes/no setting: the label and hint on the left, the switch on the right. */
function SwitchRow({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start gap-[14px]">
      <div className="flex flex-1 items-center gap-[6px]">
        <Label htmlFor={id} className="mb-0 text-[15px] font-semibold">
          {label}
        </Label>
        <InfoTip label={`About ${label.toLowerCase()}`} className="-my-[8px]">
          {hint}
        </InfoTip>
        <span id={`${id}-hint`} className="sr-only">
          {hint}
        </span>
      </div>
      {children}
    </div>
  );
}

function StoreLocationForm({ branch }: { branch: BranchSettings }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [locating, setLocating] = useState(false);
  const [fix, setFix] = useState<Fix | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<StoreLocationValues>({
    resolver: zodResolver(storeLocationSchema),
    defaultValues: locationFrom(branch),
  });

  useEffect(() => {
    if (!isDirty) reset(locationFrom(branch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch]);

  const isSet = branch.storeLat !== null && branch.storeLng !== null;

  const readMyLocation = async () => {
    setError(null);
    setSaved(false);
    setLocating(true);
    try {
      const reading = await currentLocation();
      setFix(reading);
      setValue('coordinates', formatCoordinates(reading.lat, reading.lng), {
        shouldDirty: true,
        shouldValidate: true,
      });
    } catch (caught) {
      setError(
        caught instanceof LocationError ? caught.message : 'The location could not be read.',
      );
    } finally {
      setLocating(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    setSaved(false);
    const point = values.coordinates === '' ? null : parseCoordinates(values.coordinates);
    try {
      await updateBranchSettings({
        store_lat: point?.lat ?? null,
        store_lng: point?.lng ?? null,
        radius_m: Number(values.radius),
      });
      reset(values);
      setFix(null);
      setSaved(true);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className={sectionClass}
      aria-labelledby="location-heading"
    >
      <h2 id="location-heading" className={headingClass}>
        Store location for clock-in{' '}
        <InfoTip label="About the store location">
          Set this from a phone standing inside the store, with GPS on: a phone’s GPS is much more
          precise than a laptop, which guesses from Wi-Fi and can be hundreds of metres off.
        </InfoTip>
      </h2>
      {!isSet && (
        <PageNotice variant="warn">Location not set: clock-in doesn’t check it</PageNotice>
      )}
      {error && <Alert variant="danger">{error}</Alert>}

      <p className="m-0 text-[13.5px] text-neutral-700">Set it with a phone, inside the store.</p>
      <Button
        type="button"
        variant="secondary"
        className="min-h-[46px] self-start px-[18px]"
        onClick={() => void readMyLocation()}
        disabled={locating || isSubmitting}
      >
        <LocateFixed size={17} strokeWidth={ICON_STROKE} aria-hidden />
        {locating ? 'Finding your location…' : 'Use my current location'}
      </Button>
      {fix && (
        <p
          role="status"
          className={
            fix.accuracy > GOOD_ACCURACY_M
              ? 'text-[13.5px] text-warn-fg'
              : 'text-[13.5px] text-neutral-700'
          }
        >
          {fix.accuracy > GOOD_ACCURACY_M
            ? `Accurate to about ±${Math.round(fix.accuracy)} m only. For a better reading, stand inside the store near the entrance with GPS on and try again, or type the coordinates from Google Maps.`
            : `Found, accurate to about ±${Math.round(fix.accuracy)} m. Save to use it.`}
        </p>
      )}

      <Field
        id="store-coordinates"
        label="Coordinates (latitude, longitude)"
        hint="For example 14.599512, 120.984219. In Google Maps, press and hold the store to copy them. Leave empty to turn the location check off."
        error={errors.coordinates?.message}
      >
        <Input
          id="store-coordinates"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          className={inputClass}
          aria-invalid={!!errors.coordinates || undefined}
          aria-describedby={describedBy('store-coordinates', errors.coordinates)}
          {...register('coordinates')}
        />
      </Field>
      <Field
        id="store-radius"
        label="Allowed distance (metres)"
        hint="Staff can clock in within this distance of the store. 100 m suits most stores."
        error={errors.radius?.message}
      >
        <Input
          id="store-radius"
          inputMode="numeric"
          autoComplete="off"
          className={`${inputClass} max-w-[140px]`}
          aria-invalid={!!errors.radius || undefined}
          aria-describedby={describedBy('store-radius', errors.radius)}
          {...register('radius')}
        />
      </Field>
      {isSet && branch.storeLat !== null && branch.storeLng !== null && (
        <a
          href={mapsUrl(branch.storeLat, branch.storeLng)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-[6px] self-start text-[14px]"
        >
          Check the saved location on Google Maps
          <ExternalLink size={14} strokeWidth={ICON_STROKE} aria-hidden />
        </a>
      )}

      <div className="flex flex-wrap items-center gap-[12px]">
        <Button
          needsInternet
          type="submit"
          className="min-h-[52px] w-full"
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save location'}
        </Button>
        {saved && !isDirty && <DoneNotice onGone={() => setSaved(false)}>Saved.</DoneNotice>}
      </div>
    </form>
  );
}
