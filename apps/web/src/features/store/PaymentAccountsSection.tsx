import { SheetActions } from '@/components/ui/sheet';
import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
  createPaymentAccount,
  describeSaveError,
  PROVIDER_LABELS,
  sortAccounts,
  updatePaymentAccount,
  usePaymentAccounts,
  type PaymentAccount,
} from './data';
import { paymentAccountSchema, type PaymentAccountValues } from './schemas';
import { DoneNotice, ReloadNotice } from '@/components/page-chrome';
import { InUseRow, SetupHead, SetupRow } from '@/features/settings/SetupList';

const PROVIDERS = [
  { value: 'gcash', label: 'GCash' },
  { value: 'maya', label: 'Maya' },
] as const;

/**
 * POS-04 in Store settings: the store's GCash and Maya accounts. Staff pick which one the
 * customer paid; each sale keeps a copy of the label. Accounts are deactivated, never deleted.
 */
export function PaymentAccountsSection() {
  const accounts = usePaymentAccounts();
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const list = sortAccounts(accounts.data);
  const active = list.filter((account) => account.active).length;
  const editing = editingId ? list.find((account) => account.id === editingId) : undefined;
  const [notice, setNotice] = useState<string | null>(null);
  const closeForm = () => {
    setAdding(false);
    setEditingId(null);
  };

  return (
    <section className="flex flex-col gap-[8px]" aria-label="GCash and Maya accounts">
      <SetupHead
        count={accounts.error || accounts.loading ? null : list.length}
        one="account"
        about="About GCash and Maya accounts"
        help={
          <>
            {active === 0
              ? 'GCash and Maya still work without an account.'
              : active === 1
                ? 'Checkout picks this account automatically.'
                : 'Staff pick which account the customer paid.'}{' '}
            An account is never deleted, so past sales keep it.
          </>
        }
        onAdd={() => {
          setEditingId(null);
          setAdding(true);
        }}
      />

      {accounts.error ? (
        <ReloadNotice>Couldn&apos;t load the accounts</ReloadNotice>
      ) : accounts.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : (
        list.length > 0 && (
          <ul aria-label="Payment accounts" className="flex flex-col">
            {list.map((account) => (
              <SetupRow
                key={account.id}
                label={`${PROVIDER_LABELS[account.provider]} ${account.label}`}
                name={account.label}
                sub={`${PROVIDER_LABELS[account.provider]} · ${account.number}`}
                active={account.active}
                off="Inactive"
                onEdit={() => {
                  setAdding(false);
                  setEditingId(account.id);
                }}
              />
            ))}
          </ul>
        )
      )}

      {/* Add and Edit open as a sheet over the page (QA, Dec 21): the page doesn't move. */}
      <Sheet
        open={adding || editing !== undefined}
        onOpenChange={(open) => {
          if (!open) closeForm();
        }}
      >
        <SheetContent aria-describedby={undefined}>
          {(adding || editing) && (
            <AccountForm
              key={editing?.id ?? 'new'}
              account={editing}
              onDone={(message) => {
                closeForm();
                setNotice(message);
              }}
              onCancel={closeForm}
            />
          )}
        </SheetContent>
      </Sheet>
      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
    </section>
  );
}

/** Add an account, or change one's label and number. The provider is fixed once added. */
function AccountForm({
  account,
  onDone,
  onCancel,
}: {
  account?: PaymentAccount;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const prefix = account ? `account-${account.id}` : 'account-new';
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<PaymentAccountValues>({
    resolver: zodResolver(paymentAccountSchema),
    defaultValues: {
      provider: account?.provider ?? 'gcash',
      label: account?.label ?? '',
      number: account?.number ?? '',
    },
  });

  // In use or not: saved at once, on its own, as before.
  const setActive = async (active: boolean) => {
    if (!account) return;
    setError(null);
    setSwitching(true);
    try {
      await updatePaymentAccount(account.id, { active });
      onDone(`“${account.label}” is ${active ? 'active again' : 'deactivated'}.`);
    } catch (caught) {
      setError(describeSaveError(caught));
      setSwitching(false);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    try {
      if (account) {
        const changes: { label?: string; number?: string } = {};
        if (values.label !== account.label) changes.label = values.label;
        if (values.number !== account.number) changes.number = values.number;
        if (Object.keys(changes).length > 0) await updatePaymentAccount(account.id, changes);
      } else {
        await createPaymentAccount(values);
      }
      onDone(account ? `Saved “${values.label}”.` : `Added “${values.label}”.`);
    } catch (caught) {
      setError(describeSaveError(caught));
    }
  });

  return (
    <form
      onSubmit={(event) => void onSubmit(event)}
      noValidate
      aria-label={account ? `Edit ${account.label}` : 'Add account'}
      className="flex flex-col gap-[12px]"
    >
      <SheetTitle>{account ? `Edit ${account.label}` : 'Add account'}</SheetTitle>
      {account ? (
        <InUseRow
          what={PROVIDER_LABELS[account.provider]}
          active={account.active}
          words={['Active', 'Inactive', 'Deactivate', 'Reactivate']}
          name={account.label}
          busy={isSubmitting || switching}
          unsaved={isDirty}
          onChange={(active) => void setActive(active)}
        />
      ) : (
        <Controller
          control={control}
          name="provider"
          render={({ field }) => (
            <Segmented
              label="Provider"
              options={PROVIDERS}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
      )}
      <div className="flex flex-col gap-[12px]">
        <div>
          <Label htmlFor={`${prefix}-label`} className="text-[13px]">
            Name
          </Label>
          <Input
            id={`${prefix}-label`}
            autoComplete="off"
            maxLength={40}
            placeholder="e.g. Main GCash"
            aria-invalid={!!errors.label || undefined}
            aria-describedby={errors.label ? `${prefix}-label-error` : undefined}
            {...register('label')}
          />
          {errors.label && (
            <p id={`${prefix}-label-error`} className="mt-[5px] text-[13px] text-danger-fg">
              {errors.label.message}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor={`${prefix}-number`} className="text-[13px]">
            Number
          </Label>
          <Input
            id={`${prefix}-number`}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="e.g. 0917 123 4567"
            aria-invalid={!!errors.number || undefined}
            aria-describedby={errors.number ? `${prefix}-number-error` : undefined}
            {...register('number')}
          />
          {errors.number && (
            <p id={`${prefix}-number-error`} className="mt-[5px] text-[13px] text-danger-fg">
              {errors.number.message}
            </p>
          )}
        </div>
      </div>
      {error && <Alert variant="danger">{error}</Alert>}
      {/* The sheet look agreed with the Developer (Dec 22): main button full width, Cancel under. */}
      <div className="flex flex-col gap-[8px]">
        <SheetActions>
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={isSubmitting || switching}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button needsInternet type="submit" size="lg" disabled={isSubmitting || switching}>
            {isSubmitting ? 'Saving…' : account ? 'Save' : 'Add account'}
          </Button>
        </SheetActions>
      </div>
    </form>
  );
}
