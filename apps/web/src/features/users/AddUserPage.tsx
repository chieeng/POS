import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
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
import { ChoiceChips } from '@/components/ui/choice-chips';
import { initialsOf } from '@/features/auth/roles';
import { PageHeader } from '@/features/settings/PageHeader';
import { api, describeApiError } from '@/lib/api';
import { MAIN_STORE, useWorkPlaces } from '@/features/store/places';
import { ResetLinkPanel } from './ResetLinkPanel';
import { addUserSchema, NEW_ROLE_OPTIONS, type AddUserValues } from './schemas';

/** What the roles that are easily mixed up may do (AUTH-06, AUTH-07). */
const ROLE_HINT: Partial<Record<AddUserValues['role'], string>> = {
  viewer: 'Only looks',
  owner: 'Can do everything',
  attendance: 'Clock in and vale only',
};

/** Settings > Users > Add user (AUTH-02, SEC-01): the only way an account is created. */
export function AddUserPage() {
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ name: string; link: string } | null>(null);
  // A new Admin gets every right, so it is asked once more.
  const places = useWorkPlaces();
  const [newAdmin, setNewAdmin] = useState<AddUserValues | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    setError: setFieldError,
    formState: { errors, isSubmitting, dirtyFields },
  } = useForm<AddUserValues>({
    resolver: zodResolver(addUserSchema),
    defaultValues: { displayName: '', email: '', role: 'sales', userCode: '', store: '' },
  });

  const [busy, setBusy] = useState(false);
  const add = async (values: AddUserValues) => {
    setError(null);
    setBusy(true);
    try {
      const { displayName, email, role: newRole, userCode, store } = values;
      const result = await api.createUser({
        displayName,
        email,
        role: newRole,
        ...(newRole === 'attendance'
          ? store && store !== 'main'
            ? { placeId: store }
            : {}
          : { userCode }),
      });
      setCreated({ name: values.displayName, link: result.resetLink });
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setBusy(false);
      setNewAdmin(null);
    }
  };
  const onSubmit = handleSubmit((values) => {
    if (values.role === 'owner') return setNewAdmin(values);
    if (values.role === 'attendance') {
      // Their pay follows the store, and it is fixed after the first day: never guessed.
      if (places.loading || places.error) return setError('Couldn’t load the stores. Try again.');
      if (places.data.length > 0 && !values.store) {
        return setFieldError('store', { message: 'Pick the store.' });
      }
    }
    return add(values);
  });
  const role = useWatch({ control, name: 'role' });

  // Suggest the initials as the user code until the Owner types their own.
  const suggestCode = () => {
    if (dirtyFields.userCode) return;
    const initials = initialsOf(getValues('displayName'));
    if (initials.length >= 2) setValue('userCode', initials, { shouldValidate: false });
  };

  const fieldError = (message?: string, id?: string) =>
    message && (
      <p id={id} className="mt-[5px] text-[13px] text-danger-fg">
        {message}
      </p>
    );

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader
        title={created ? 'User added' : 'Add user'}
        backTo="/settings/users"
        backLabel="Back to users"
        alwaysBack
      />

      {created ? (
        <div className="flex flex-col gap-[10px] rounded-card bg-surface p-[16px]">
          <ResetLinkPanel link={created.link} name={created.name} />
          <Button asChild variant="secondary" className="min-h-[52px] text-[16px]">
            <Link to="/settings/users">Done</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-[16px]">
          {error && <Alert variant="danger">{error}</Alert>}

          <div className="flex flex-col gap-[16px] rounded-card bg-surface p-[16px]">
            <div>
              <Label htmlFor="displayName" className="text-[13px]">
                Full name
              </Label>
              <Input
                id="displayName"
                autoComplete="off"
                className="min-h-[48px] text-[15px]"
                aria-invalid={!!errors.displayName || undefined}
                {...register('displayName', { onBlur: suggestCode })}
              />
              {fieldError(errors.displayName?.message)}
            </div>

            <div>
              <Label htmlFor="email" className="text-[13px]">
                Email
              </Label>
              <Input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="min-h-[48px] text-[15px]"
                aria-invalid={!!errors.email || undefined}
                {...register('email')}
              />
              {fieldError(errors.email?.message)}
            </div>

            <div>
              <Controller
                control={control}
                name="role"
                render={({ field }) => (
                  <ChoiceChips
                    label="Role"
                    options={NEW_ROLE_OPTIONS}
                    value={field.value}
                    onChange={field.onChange}
                  />
                )}
              />
              {ROLE_HINT[role] && (
                <p role="status" className="mt-[5px] text-[13px] text-neutral-700">
                  {ROLE_HINT[role]}
                </p>
              )}
            </div>

            {role === 'attendance' && places.data.length > 0 && (
              <div>
                <Controller
                  control={control}
                  name="store"
                  render={({ field }) => (
                    <ChoiceChips
                      label="Store"
                      options={[
                        { value: 'main', label: MAIN_STORE },
                        ...places.data.map((place) => ({ value: place.id, label: place.name })),
                      ]}
                      value={field.value}
                      onChange={field.onChange}
                    />
                  )}
                />
                {fieldError(errors.store?.message)}
              </div>
            )}

            {role !== 'attendance' && (
              <div>
                <Label htmlFor="userCode" className="text-[13px]">
                  User code
                </Label>
                <Input
                  id="userCode"
                  autoComplete="off"
                  autoCapitalize="characters"
                  maxLength={6}
                  className="min-h-[48px] text-[15px] font-semibold uppercase"
                  aria-invalid={!!errors.userCode || undefined}
                  aria-describedby="userCode-hint"
                  {...register('userCode')}
                />
                <p id="userCode-hint" className="mt-[5px] text-[13px] text-neutral-700">
                  {role === 'viewer' ? '2 to 6 letters or digits' : 'Shows on their receipts'}
                </p>
                {fieldError(errors.userCode?.message)}
              </div>
            )}
          </div>

          <div className="grid grid-cols-[2fr_3fr] gap-[10px]">
            <Button asChild variant="secondary" className="min-h-[56px] text-[16px]">
              <Link to="/settings/users">Cancel</Link>
            </Button>
            <Button
              needsInternet
              type="submit"
              className="min-h-[56px] text-[16px]"
              disabled={busy || isSubmitting}
            >
              {busy ? 'Adding…' : 'Add user'}
            </Button>
          </div>
        </form>
      )}

      <Dialog open={newAdmin !== null} onOpenChange={(open) => !open && !busy && setNewAdmin(null)}>
        {newAdmin && (
          <DialogContent>
            <DialogTitle>Make {newAdmin.displayName} an Admin?</DialogTitle>
            <DialogDescription>They can do everything, like you.</DialogDescription>
            <DialogActions>
              <DialogClose asChild>
                <Button variant="secondary" size="md" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button needsInternet size="md" disabled={busy} onClick={() => void add(newAdmin)}>
                {busy ? 'Adding…' : 'Add Admin'}
              </Button>
            </DialogActions>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
