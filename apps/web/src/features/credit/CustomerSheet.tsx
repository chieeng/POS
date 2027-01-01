import { SheetActions } from '@/components/ui/sheet';
import { useState, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CheckboxField } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { parsePeso } from '@/features/drawer/data';
import { useSession } from '@/stores/session';
import { createCustomer, describeCreditError, updateCustomer, type Customer } from './data';

/** CRED-01: adds a customer (all roles), or edits one (the Owner). Staff never see a limit field. */
export function CustomerSheet({
  onOpenChange,
  customer,
  initialName = '',
  onSaved,
}: {
  onOpenChange: (open: boolean) => void;
  customer?: Customer;
  initialName?: string;
  onSaved: (id: string) => void;
}) {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const [name, setName] = useState(customer?.name ?? initialName);
  const [phone, setPhone] = useState(customer?.phone ?? '');
  const [address, setAddress] = useState(customer?.address ?? '');
  const [limit, setLimit] = useState(customer ? customer.creditLimit.toFixed(2) : '');
  const [active, setActive] = useState(customer?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!name.trim()) {
      setError('Enter the customer’s name.');
      return;
    }
    const creditLimit = limit.trim() === '' ? 0 : parsePeso(limit);
    if (creditLimit === null) {
      setError('Enter the limit, for example 3000.');
      return;
    }
    setError(null);
    setBusy(true);
    const form = { name, phone, address, creditLimit: isOwner ? creditLimit : 0 };
    try {
      if (customer) {
        await updateCustomer(customer.id, { ...form, active });
        onSaved(customer.id);
      } else {
        onSaved(await createCustomer(form));
      }
    } catch (caught) {
      setError(describeCreditError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent aria-describedby={undefined}>
        <form
          noValidate
          className="flex flex-col gap-[14px]"
          onSubmit={(event) => {
            event.preventDefault();
            // Also used on top of the payment sheet: never submit the form under it.
            event.stopPropagation();
            void save();
          }}
        >
          <SheetTitle>{customer ? 'Edit customer' : 'Add customer'}</SheetTitle>
          <Field id="customer-name" label="Name">
            <Input
              id="customer-name"
              value={name}
              maxLength={80}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <div className={isOwner ? 'grid grid-cols-2 gap-[10px]' : undefined}>
            {isOwner && (
              <Field id="customer-limit" label="Utang limit (₱)">
                <Input
                  id="customer-limit"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={limit}
                  autoComplete="off"
                  onChange={(event) => setLimit(event.target.value)}
                />
              </Field>
            )}
            <Field id="customer-phone" label="Phone (optional)">
              <Input
                id="customer-phone"
                type="tel"
                value={phone}
                maxLength={20}
                autoComplete="off"
                onChange={(event) => setPhone(event.target.value)}
              />
            </Field>
          </div>
          <Field id="customer-address" label="Address (optional)">
            <Input
              id="customer-address"
              value={address}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setAddress(event.target.value)}
            />
          </Field>
          {!isOwner && (
            <p className="m-0 text-[13px] text-neutral-700">Limit ₱0.00 until the Admin sets it.</p>
          )}
          {customer && (
            <CheckboxField
              label="Can buy on utang"
              checked={active}
              onCheckedChange={(checked) => setActive(checked === true)}
            />
          )}
          {error && <Alert variant="danger">{error}</Alert>}
          <SheetActions>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" needsInternet size="lg" className="w-full" disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </SheetActions>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[6px]">
      <Label htmlFor={id} className="text-[13px]">
        {label}
      </Label>
      {children}
    </div>
  );
}
