import { useState, type FormEvent } from 'react';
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
import { EditRow, ListHead } from './ListParts';
import { useSession } from '@/stores/session';
import {
  createCategory,
  describeCatalogError,
  sortByActiveThenName,
  updateCategory,
  useCategories,
  type Category,
} from './data';
import { DoneNotice, ReloadNotice } from '@/components/page-chrome';

const NAME_MAX = 60;

type Pending =
  { kind: 'rename'; category: Category } | { kind: 'active'; category: Category } | null;

/**
 * Products > Categories (SRS 3.2, PROD-03). The Owner and Special Sales add; only the Owner
 * renames, deactivates or reactivates. Until approval requests exist (build step 3), Special
 * Sales asks the Owner for changes.
 */
export function CategoriesPage() {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const categories = useCategories();
  const rows = sortByActiveThenName(categories.data);

  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [pending, setPending] = useState<Pending>(null);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setAddError(null);
    setNotice(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setAddError('Enter a name.');
      return;
    }
    setAdding(true);
    try {
      await createCategory(trimmed);
      setName('');
      setAddOpen(false);
      setNotice(`Added “${trimmed}”.`);
    } catch (caught) {
      setAddError(describeCatalogError(caught, 'category'));
    } finally {
      setAdding(false);
    }
  };

  const open = (next: Pending) => {
    setDialogError(null);
    setNotice(null);
    if (next?.kind === 'rename') setNewName(next.category.name);
    setPending(next);
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setDialogError(null);
    try {
      if (pending.kind === 'rename') {
        const trimmed = newName.trim();
        if (!trimmed) {
          setDialogError('Enter a name.');
          return;
        }
        await updateCategory(pending.category.id, { name: trimmed });
        setNotice(`Renamed to “${trimmed}”.`);
      } else {
        const active = !pending.category.active;
        await updateCategory(pending.category.id, { active });
        setNotice(`“${pending.category.name}” is ${active ? 'active again' : 'deactivated'}.`);
      }
      setPending(null);
    } catch (caught) {
      setDialogError(describeCatalogError(caught, 'category'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-[14px]">
      <ListHead
        count={rows.filter((row) => row.active).length}
        one="category"
        many="categories"
        onAdd={() => {
          setAddError(null);
          setNotice(null);
          setName('');
          setAddOpen(true);
        }}
      />

      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      {!isOwner && (
        <p className="text-[13px] text-neutral-700">
          To rename or deactivate a category, ask the Owner.
        </p>
      )}

      {categories.error ? (
        <ReloadNotice>Couldn&apos;t load the categories</ReloadNotice>
      ) : categories.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="text-neutral-700">No categories yet.</p>
      ) : (
        <ul className="border-t border-divider">
          {rows.map((category) => (
            <EditRow
              key={category.id}
              label={`Edit ${category.name}`}
              name={category.name}
              active={category.active}
              onEdit={isOwner ? () => open({ kind: 'rename', category }) : undefined}
            />
          ))}
        </ul>
      )}

      <Dialog open={addOpen} onOpenChange={(next) => !next && !adding && setAddOpen(false)}>
        <DialogContent aria-describedby={undefined}>
          <form
            onSubmit={(event) => void add(event)}
            noValidate
            className="flex flex-col gap-[14px]"
          >
            <DialogTitle>New category</DialogTitle>
            <div>
              <Label htmlFor="new-category" className="text-[13px]">
                Name
              </Label>
              <Input
                id="new-category"
                value={name}
                maxLength={NAME_MAX}
                autoComplete="off"
                placeholder="For example Snacks"
                onChange={(event) => setName(event.target.value)}
                className="min-h-[48px] bg-surface text-[15px]"
                aria-invalid={!!addError || undefined}
              />
            </div>
            {addError && <Alert variant="danger">{addError}</Alert>}
            <DialogActions>
              <DialogClose asChild>
                <Button type="button" variant="secondary" disabled={adding}>
                  Cancel
                </Button>
              </DialogClose>
              <Button needsInternet type="submit" disabled={adding}>
                {adding ? 'Adding…' : 'Add category'}
              </Button>
            </DialogActions>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={pending !== null} onOpenChange={(next) => !next && !busy && setPending(null)}>
        {pending && (
          <DialogContent>
            {pending.kind === 'rename' ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void confirm();
                }}
                noValidate
                className="flex flex-col gap-[14px]"
              >
                <DialogTitle>Edit category</DialogTitle>
                <DialogDescription className="sr-only">Its products keep it.</DialogDescription>
                <div>
                  <Label htmlFor="rename-category" className="text-[13px]">
                    Name
                  </Label>
                  <Input
                    id="rename-category"
                    value={newName}
                    maxLength={NAME_MAX}
                    autoComplete="off"
                    onChange={(event) => setNewName(event.target.value)}
                    className="min-h-[48px] bg-bg text-[15px]"
                  />
                </div>
                {dialogError && <Alert variant="danger">{dialogError}</Alert>}
                <DialogActions>
                  <DialogClose asChild>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-[46px] px-[18px]"
                      disabled={busy}
                    >
                      Cancel
                    </Button>
                  </DialogClose>
                  <Button
                    needsInternet
                    type="submit"
                    className="min-h-[46px] px-[22px]"
                    disabled={busy}
                  >
                    {busy ? 'Saving…' : 'Save'}
                  </Button>
                </DialogActions>
                <Button
                  type="button"
                  variant="quiet"
                  size="touch"
                  className={pending.category.active ? 'text-danger-fg' : undefined}
                  disabled={busy}
                  onClick={() => open({ kind: 'active', category: pending.category })}
                >
                  {pending.category.active
                    ? 'Deactivate this category'
                    : 'Reactivate this category'}
                </Button>
              </form>
            ) : (
              <>
                <DialogTitle>
                  {pending.category.active ? 'Deactivate' : 'Reactivate'} “{pending.category.name}”?
                </DialogTitle>
                <DialogDescription>
                  {pending.category.active
                    ? 'Move its products to another category first.'
                    : 'It can be chosen for products again.'}
                </DialogDescription>
                {dialogError && <Alert variant="danger">{dialogError}</Alert>}
                <DialogActions>
                  <DialogClose asChild>
                    <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
                      Cancel
                    </Button>
                  </DialogClose>
                  <Button
                    needsInternet
                    className="min-h-[46px] px-[22px]"
                    disabled={busy}
                    onClick={() => void confirm()}
                  >
                    {busy ? 'Saving…' : pending.category.active ? 'Deactivate' : 'Reactivate'}
                  </Button>
                </DialogActions>
              </>
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
