import { SheetActions } from '@/components/ui/sheet';
import { zodResolver } from '@hookform/resolvers/zod';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/ui/info-tip';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tag } from '@/components/ui/tag';
import { ICON_STROKE } from '@/lib/utils';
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

const sectionClass =
  'flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const headingClass = 'font-body text-[15px] font-bold';
const inputClass = 'min-h-[48px] text-[15px]';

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
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const list = sortAccounts(accounts.data);
  const active = list.filter((account) => account.active).length;
  const editing = editingId ? list.find((account) => account.id === editingId) : undefined;
  const [notice, setNotice] = useState<string | null>(null);
  const closeForm = () => {
    setAdding(false);
    setEditingId(null);
  };

  const setActive = async (account: PaymentAccount, value: boolean) => {
    setError(null);
    setBusyId(account.id);
    try {
      await updatePaymentAccount(account.id, { active: value });
    } catch (caught) {
      setError(describeSaveError(caught));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className={sectionClass} aria-labelledby="accounts-heading">
      <h2 id="accounts-heading" className={headingClass}>
        GCash and Maya accounts{' '}
        <InfoTip label="About GCash and Maya accounts">
          An account is never deleted, so past sales keep pointing at it. Deactivate one the store
          no longer uses.
        </InfoTip>
      </h2>
      <p className="text-[13.5px] text-neutral-700">
        {active === 0
          ? 'No account yet. GCash and Maya still work.'
          : active === 1
            ? 'Checkout picks this account automatically.'
            : 'Staff pick which account the customer paid.'}
      </p>
      {error && <Alert variant="danger">{error}</Alert>}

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
              <li
                key={account.id}
                aria-label={`${PROVIDER_LABELS[account.provider]} ${account.label}`}
                className="flex flex-col gap-[10px] border-b border-divider py-[10px] last:border-b-0"
              >
                {
                  <div className="flex flex-wrap items-center gap-[10px]">
                    <Tag variant={account.provider === 'gcash' ? 'accent' : 'accent-2'}>
                      {PROVIDER_LABELS[account.provider]}
                    </Tag>
                    <span
                      className={
                        account.active
                          ? 'min-w-[190px] flex-1 [overflow-wrap:anywhere]'
                          : 'min-w-[190px] flex-1 [overflow-wrap:anywhere] text-neutral-700'
                      }
                    >
                      <b className="block text-[15px]">{account.label}</b>
                      <span className="block text-[13.5px]">{account.number}</span>
                    </span>
                    {!account.active && <Tag variant="muted">Inactive</Tag>}
                    <Button
                      needsInternet
                      variant="secondary"
                      className="min-h-[44px] px-[14px]"
                      aria-label={`Edit ${account.label}`}
                      onClick={() => {
                        setError(null);
                        setAdding(false);
                        setEditingId(account.id);
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      needsInternet
                      variant="secondary"
                      className="min-h-[44px] px-[14px]"
                      aria-label={`${account.active ? 'Deactivate' : 'Reactivate'} ${account.label}`}
                      disabled={busyId === account.id}
                      onClick={() => void setActive(account, !account.active)}
                    >
                      {account.active ? 'Deactivate' : 'Reactivate'}
                    </Button>
                  </div>
                }
              </li>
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
      {
        <Button
          needsInternet
          variant="secondary"
          className="min-h-[46px] self-start px-[18px]"
          onClick={() => {
            setError(null);
            setEditingId(null);
            setAdding(true);
          }}
        >
          <Plus size={17} strokeWidth={ICON_STROKE} aria-hidden />
          Add account
        </Button>
      }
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
  const prefix = account ? `account-${account.id}` : 'account-new';
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<PaymentAccountValues>({
    resolver: zodResolver(paymentAccountSchema),
    defaultValues: {
      provider: account?.provider ?? 'gcash',
      label: account?.label ?? '',
      number: account?.number ?? '',
    },
  });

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
      aria-label={account ? `Edit ${account.label}` : 'Add a payment account'}
      className="flex flex-col gap-[12px]"
    >
      <SheetTitle>{account ? `Edit ${account.label}` : 'Add a payment account'}</SheetTitle>
      {account ? (
        <p className="text-[13.5px] text-neutral-700">
          {PROVIDER_LABELS[account.provider]} account. To switch it to{' '}
          {account.provider === 'gcash' ? 'Maya' : 'GCash'}, deactivate it and add a new one.
        </p>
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
      <div className="grid gap-[12px] sm:grid-cols-2">
        <div>
          <Label htmlFor={`${prefix}-label`} className="text-[13px]">
            Label
          </Label>
          <Input
            id={`${prefix}-label`}
            autoComplete="off"
            maxLength={40}
            placeholder="For example: Main GCash"
            className={inputClass}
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
            placeholder="0917 123 4567"
            className={inputClass}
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
            disabled={isSubmitting}
            onClick={onCancel}
          >
            Cancel
          </Button>
          <Button needsInternet type="submit" size="lg" disabled={isSubmitting}>
            {isSubmitting ? 'Saving…' : account ? 'Save account' : 'Add account'}
          </Button>
        </SheetActions>
      </div>
    </form>
  );
}
