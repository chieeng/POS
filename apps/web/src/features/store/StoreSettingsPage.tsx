import { zodResolver } from '@hookform/resolvers/zod';
import { ChevronDown, ExternalLink, LocateFixed } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Controller, FormProvider, useForm, useFormContext, useWatch } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso, vatPart } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { saveWorkPlace, usePlaceChoice, useWorkPlaces, type WorkPlace } from './places';
import { RowArrow } from '@/components/ui/row-arrow';
import { hourText } from '@/features/attendance/clock';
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
  secondStoreSchema,
  storeLocationSchema,
  type CheckoutValues,
  type StoreDetailsValues,
  type SecondStoreValues,
  type StoreLocationValues,
} from './schemas';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';

const formClass = 'flex flex-col gap-[14px]';
const saveClass = 'min-h-[56px] w-full text-[16px]';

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

const locationFrom = (branch: Located): StoreLocationValues => ({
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
          <div className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[2px] shadow-[var(--shadow-md)]">
            <Fold title="Store details" sub={branch.name}>
              <StoreDetailsForm branch={branch} />
            </Fold>
            <Fold
              title="VAT and cash rounding"
              sub={`${branch.vatRegistered ? `VAT ${branch.vatRate}%` : 'No VAT'} · ${branch.roundCash ? 'cash rounded' : 'no rounding'}`}
            >
              <CheckoutForm branch={branch} />
            </Fold>
            <Fold title="GCash and Maya accounts">
              <PaymentAccountsSection />
            </Fold>
            <Fold title="Discounts">
              <DiscountsSection />
            </Fold>
            <Fold title="Package deals">
              <DealsSection />
            </Fold>
            <Fold
              title="Store location"
              sub={branch.storeLat === null ? 'Not set' : `Set · within ${branch.radiusM} m`}
            >
              <StoreLocationForm branch={branch} />
            </Fold>
            <SecondStoreFold />
          </div>
        </>
      )}
    </div>
  );
}

/** One setting group: a row that says what it is set to, and opens in place. */
function Fold({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <details className="group border-b border-divider last:border-b-0">
      <summary className="flex min-h-[60px] cursor-pointer list-none items-center gap-[10px] [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col gap-[1px] py-[8px] leading-[1.35]">
          <h2 className="font-body text-[15px] font-semibold">{title}</h2>
          {sub && <span className="text-[13px] text-neutral-700">{sub}</span>}
        </span>
        <ChevronDown
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="-mr-[3.5px] flex-none text-neutral-700 group-open:rotate-180"
        />
      </summary>
      <div className="pt-[4px] pb-[16px]">{children}</div>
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
    <form onSubmit={onSubmit} noValidate className={formClass} aria-label="Store details">
      {error && <Alert variant="danger">{error}</Alert>}

      <Field id="store-name" label="Store name" error={errors.name?.message}>
        <Input
          id="store-name"
          autoComplete="organization"
          aria-invalid={!!errors.name || undefined}
          aria-describedby={describedBy('store-name', errors.name, false)}
          {...register('name')}
        />
      </Field>
      <Field id="store-address" label="Address" error={errors.address?.message}>
        <Input
          id="store-address"
          autoComplete="street-address"
          aria-invalid={!!errors.address || undefined}
          aria-describedby={describedBy('store-address', errors.address, false)}
          {...register('address')}
        />
      </Field>
      <Field id="store-contact" label="Contact number" error={errors.contact?.message}>
        <Input
          id="store-contact"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          aria-invalid={!!errors.contact || undefined}
          aria-describedby={describedBy('store-contact', errors.contact, false)}
          {...register('contact')}
        />
      </Field>
      <Field id="store-tin" label="TIN" error={errors.tin?.message}>
        <Input
          id="store-tin"
          placeholder="e.g. 123-456-789-000"
          inputMode="numeric"
          autoComplete="off"
          aria-invalid={!!errors.tin || undefined}
          aria-describedby={describedBy('store-tin', errors.tin, false)}
          {...register('tin')}
        />
      </Field>
      <Field id="store-footer" label="Receipt footer" error={errors.receiptFooter?.message}>
        <Input
          id="store-footer"
          placeholder="e.g. Thank you, come again!"
          autoComplete="off"
          aria-invalid={!!errors.receiptFooter || undefined}
          aria-describedby={describedBy('store-footer', errors.receiptFooter, false)}
          {...register('receiptFooter')}
        />
      </Field>
      <div className="grid grid-cols-2 items-end gap-[12px]">
        <Field
          id="store-idle"
          label="Lock after (min)"
          hint="The app asks for the password again after this long without use, on every device."
          error={errors.idleLockMinutes?.message}
        >
          <Input
            id="store-idle"
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={!!errors.idleLockMinutes || undefined}
            aria-describedby={describedBy('store-idle', errors.idleLockMinutes)}
            {...register('idleLockMinutes')}
          />
        </Field>
        <Field
          id="store-returns"
          label="Returns for (days)"
          hint="Days after the sale. Later, only a defective item can be returned, with your approval and a reason."
          error={errors.returnWindowDays?.message}
        >
          <Input
            id="store-returns"
            inputMode="numeric"
            autoComplete="off"
            aria-invalid={!!errors.returnWindowDays || undefined}
            aria-describedby={describedBy('store-returns', errors.returnWindowDays)}
            {...register('returnWindowDays')}
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-[12px]">
        <Button
          needsInternet
          type="submit"
          aria-label="Save details"
          className={saveClass}
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save'}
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
    <form onSubmit={onSubmit} noValidate className={formClass} aria-label="VAT and cash rounding">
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
            className="max-w-[140px]"
            aria-invalid={!!errors.vatRate || undefined}
            aria-describedby={describedBy('store-vat-rate', errors.vatRate)}
            {...register('vatRate')}
          />
        </Field>
      )}

      <SwitchRow
        id="store-round"
        label="Round cash to the peso"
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
          aria-label="Save checkout settings"
          className={saveClass}
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : 'Save'}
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
    <div className="flex min-h-[44px] items-center gap-[14px]">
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

/**
 * "Use my location", the coordinates and the allowed distance, the same for both stores. Works
 * on the form around it, which has `coordinates` and `radius`.
 */
function LocationFields({
  id,
  disabled,
  onError,
  point,
}: {
  /** Keeps the two stores' fields apart on the page. */
  id: string;
  disabled: boolean;
  onError: (message: string | null) => void;
  /** The saved location, for "See on Google Maps". */
  point: { lat: number; lng: number } | null;
}) {
  const [locating, setLocating] = useState(false);
  const [fix, setFix] = useState<Fix | null>(null);
  const {
    register,
    setValue,
    formState: { errors, isDirty },
  } = useFormContext<StoreLocationValues>();

  const readMyLocation = async () => {
    onError(null);
    setLocating(true);
    try {
      const reading = await currentLocation();
      setFix(reading);
      setValue('coordinates', formatCoordinates(reading.lat, reading.lng), {
        shouldDirty: true,
        shouldValidate: true,
      });
    } catch (caught) {
      onError(caught instanceof LocationError ? caught.message : 'The location could not be read.');
    } finally {
      setLocating(false);
    }
  };

  return (
    <>
      <div className="flex flex-col gap-[8px]">
        <p className="m-0 text-[13.5px] text-neutral-700">
          Set it with a phone, inside the store.{' '}
          <InfoTip label="About the store location">
            Turn GPS on. A phone’s GPS is precise; a laptop guesses from Wi-Fi and can be hundreds
            of metres off.
          </InfoTip>
        </p>
        <Button
          type="button"
          variant="secondary"
          className="min-h-[48px] w-full text-[15px]"
          onClick={() => void readMyLocation()}
          disabled={locating || disabled}
        >
          <LocateFixed size={17} strokeWidth={ICON_STROKE} aria-hidden />
          {locating ? 'Finding your location…' : 'Use my location'}
        </Button>
      </div>
      {/* Saved, it says nothing more. */}
      {fix && isDirty && (
        <p
          role="status"
          className={
            fix.accuracy > GOOD_ACCURACY_M
              ? 'text-[13.5px] text-warn-fg'
              : 'text-[13.5px] text-neutral-700'
          }
        >
          {fix.accuracy > GOOD_ACCURACY_M
            ? `Accurate to about ±${Math.round(fix.accuracy)} m only. Turn GPS on and try again near the entrance.`
            : `Found, accurate to about ±${Math.round(fix.accuracy)} m. Save to use it.`}
        </p>
      )}

      <Field
        id={`${id}-coordinates`}
        label="Coordinates"
        hint="For example 14.599512, 120.984219. In Google Maps, press and hold the store to copy them. Leave empty to turn the location check off."
        error={errors.coordinates?.message}
      >
        <Input
          id={`${id}-coordinates`}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={!!errors.coordinates || undefined}
          aria-describedby={describedBy(`${id}-coordinates`, errors.coordinates)}
          {...register('coordinates')}
        />
      </Field>
      <Field
        id={`${id}-radius`}
        label="Allowed distance (m)"
        hint="Staff can clock in within this distance of the store. 100 m suits most stores."
        error={errors.radius?.message}
      >
        <Input
          id={`${id}-radius`}
          inputMode="numeric"
          autoComplete="off"
          className="max-w-[140px]"
          aria-invalid={!!errors.radius || undefined}
          aria-describedby={describedBy(`${id}-radius`, errors.radius)}
          {...register('radius')}
        />
      </Field>
      {point && (
        <a
          href={mapsUrl(point.lat, point.lng)}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(ROW, 'border-t')}
        >
          <span className="flex-1">See on Google Maps</span>
          <ExternalLink size={17} strokeWidth={ICON_STROKE} aria-hidden className="flex-none" />
        </a>
      )}
    </>
  );
}

const ROW =
  'flex min-h-[48px] items-center gap-[10px] border-b border-divider text-[15px] font-semibold text-text no-underline';

type Located = Pick<BranchSettings, 'storeLat' | 'storeLng' | 'radiusM'>;

const pointOf = (store: Located) =>
  store.storeLat === null || store.storeLng === null
    ? null
    : { lat: store.storeLat, lng: store.storeLng };

/** The location as both tables store it; empty turns the clock-in check off. */
const locationChanges = (values: StoreLocationValues) => {
  const point = values.coordinates === '' ? null : parseCoordinates(values.coordinates);
  return {
    store_lat: point?.lat ?? null,
    store_lng: point?.lng ?? null,
    radius_m: Number(values.radius),
  };
};

function StoreLocationForm({ branch }: { branch: BranchSettings }) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = useForm<StoreLocationValues>({
    resolver: zodResolver(storeLocationSchema),
    defaultValues: locationFrom(branch),
  });
  const { reset } = form;
  const { isSubmitting, isDirty } = form.formState;

  useEffect(() => {
    if (!isDirty) reset(locationFrom(branch));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branch]);

  const point = pointOf(branch);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    setSaved(false);
    try {
      await updateBranchSettings(locationChanges(values));
      reset(values);
      setSaved(true);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className={formClass} aria-label="Store location">
        {!point && (
          <PageNotice variant="warn">Location not set: clock-in doesn’t check it</PageNotice>
        )}
        {error && <Alert variant="danger">{error}</Alert>}
        <LocationFields id="store" disabled={isSubmitting} onError={setError} point={point} />
        <div className="flex flex-wrap items-center gap-[12px]">
          <Button
            needsInternet
            type="submit"
            aria-label="Save location"
            className={saveClass}
            disabled={isSubmitting || !isDirty}
          >
            {isSubmitting ? 'Saving…' : 'Save'}
          </Button>
          {saved && !isDirty && <DoneNotice onGone={() => setSaved(false)}>Saved.</DoneNotice>}
        </div>
      </form>
    </FormProvider>
  );
}

const secondFrom = (place: WorkPlace | null): SecondStoreValues => ({
  name: place?.name ?? '',
  ...(place ? locationFrom(place) : { coordinates: '', radius: '100' }),
});

/**
 * ATT-17: the last fold adds the second store, then changes its name and location. Its hours and
 * late rules are in Settings > Attendance, with the store box set to it. One second store only.
 */
function SecondStoreFold() {
  const [version, setVersion] = useState(0);
  const places = useWorkPlaces(version);
  const [done, setDone] = useState<string | null>(null);
  const place = places.data[0] ?? null;
  const sub = places.error
    ? 'Couldn’t load'
    : places.loading
      ? undefined
      : !place
        ? 'Not added'
        : `${place.name} · ${pointOf(place) ? `within ${place.radiusM} m` : 'location not set'}`;
  return (
    <>
      {done && <DoneNotice onGone={() => setDone(null)}>{done}</DoneNotice>}
      <Fold title="Second store" sub={sub}>
        {places.error ? (
          <p className="m-0 text-[13.5px] text-neutral-700">Reload the page to try again.</p>
        ) : (
          !places.loading && (
            <SecondStoreForm
              key={place?.id ?? 'new'}
              place={place}
              onSaved={(message) => {
                setDone(message);
                setVersion((v) => v + 1);
              }}
            />
          )
        )}
      </Fold>
    </>
  );
}

function SecondStoreForm({
  place,
  onSaved,
}: {
  /** null: not added yet. */
  place: WorkPlace | null;
  onSaved: (message: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const choose = usePlaceChoice((choice) => choice.choose);
  const form = useForm<SecondStoreValues>({
    resolver: zodResolver(secondStoreSchema),
    defaultValues: secondFrom(place),
  });
  const { errors, isSubmitting, isDirty } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await saveWorkPlace(place?.id ?? null, { name: values.name, ...locationChanges(values) });
      form.reset(values);
      onSaved(place ? 'Saved.' : `${values.name} added.`);
    } catch (caught) {
      if ((caught as { message?: unknown } | null)?.message === 'name_taken') {
        form.setError('name', { message: 'This name is already used.' });
      } else setError(describeSaveError(caught));
    }
  });

  return (
    <FormProvider {...form}>
      <form onSubmit={onSubmit} noValidate className={formClass} aria-label="Second store">
        {error && <Alert variant="danger">{error}</Alert>}
        <Field id="second-name" label="Store name" error={errors.name?.message}>
          <Input
            id="second-name"
            placeholder="e.g. Market branch"
            autoComplete="off"
            aria-invalid={!!errors.name || undefined}
            aria-describedby={describedBy('second-name', errors.name, false)}
            {...form.register('name')}
          />
        </Field>
        <LocationFields
          id="second"
          disabled={isSubmitting}
          onError={setError}
          point={place && pointOf(place)}
        />
        {place && (
          <Link
            to="/settings/attendance"
            onClick={() => choose(place.id)}
            // Right under "See on Google Maps": one line between them.
            className={cn(ROW, pointOf(place) ? '-mt-[14px]' : 'border-t')}
          >
            <span className="flex-1">Work hours</span>
            <span className="text-[13.5px] font-normal text-neutral-700">
              {hourText(place.morningClockIn)} – {hourText(place.earliestOut)}
            </span>
            <RowArrow className="text-neutral-700" />
          </Link>
        )}
        <Button
          needsInternet
          type="submit"
          aria-label={place ? 'Save second store' : undefined}
          className={saveClass}
          disabled={isSubmitting || !isDirty}
        >
          {isSubmitting ? 'Saving…' : place ? 'Save' : 'Add store'}
        </Button>
      </form>
    </FormProvider>
  );
}
