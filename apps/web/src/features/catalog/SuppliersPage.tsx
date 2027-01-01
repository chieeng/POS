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
import { OpenMore } from '@/components/ui/open-more';
import { EditRow, ListHead } from './ListParts';
import { useSession } from '@/stores/session';
import {
  createSupplier,
  describeCatalogError,
  sortByActiveThenName,
  updateSupplier,
  useSuppliers,
  type Supplier,
  type SupplierFields,
} from './data';
import { DoneNotice, ReloadNotice } from '@/components/page-chrome';

const EMPTY: SupplierFields = { name: '', contact_person: '', phone: '', address: '' };

const FIELDS: { key: keyof SupplierFields; label: string; max: number; type?: string }[] = [
  { key: 'name', label: 'Name', max: 120 },
  { key: 'contact_person', label: 'Contact person', max: 80 },
  { key: 'phone', label: 'Phone', max: 40, type: 'tel' },
  { key: 'address', label: 'Address', max: 200 },
];

/** The name first; the contact details, rarely needed for a new one, behind one row. */
function SupplierFieldset({
  idPrefix,
  values,
  onChange,
  fold = false,
}: {
  idPrefix: string;
  values: SupplierFields;
  onChange: (values: SupplierFields) => void;
  fold?: boolean;
}) {
  const field = ({ key, label, max, type }: (typeof FIELDS)[number]) => (
    <div key={key}>
      <Label htmlFor={`${idPrefix}-${key}`}>{label}</Label>
      <Input
        id={`${idPrefix}-${key}`}
        type={type ?? 'text'}
        inputMode={type === 'tel' ? 'tel' : undefined}
        value={values[key]}
        maxLength={max}
        autoComplete="off"
        onChange={(event) => onChange({ ...values, [key]: event.target.value })}
      />
    </div>
  );
  const [name, ...contact] = FIELDS.map(field);
  return (
    <>
      {name}
      {fold ? (
        <OpenMore title="Contact details" value="Optional">
          {contact}
        </OpenMore>
      ) : (
        contact
      )}
    </>
  );
}

const fieldsOf = (supplier: Supplier): SupplierFields => ({
  name: supplier.name,
  contact_person: supplier.contactPerson ?? '',
  phone: supplier.phone ?? '',
  address: supplier.address ?? '',
});

/**
 * Products > Suppliers (SRS 3.2, PROD-03). The Owner and Special Sales add and read them; only
 * the Owner edits, deactivates or reactivates. Sales do not see suppliers at all.
 */
export function SuppliersPage() {
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const suppliers = useSuppliers();
  const rows = sortByActiveThenName(suppliers.data);

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<SupplierFields>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState<Supplier | null>(null);
  const [edit, setEdit] = useState<SupplierFields>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setAddError(null);
    setNotice(null);
    if (!draft.name.trim()) {
      setAddError('Enter the supplier name.');
      return;
    }
    setSaving(true);
    try {
      await createSupplier(draft);
      setNotice(`Added “${draft.name.trim()}”.`);
      setDraft(EMPTY);
      setAdding(false);
    } catch (caught) {
      setAddError(describeCatalogError(caught, 'supplier'));
    } finally {
      setSaving(false);
    }
  };

  const openEdit = (supplier: Supplier) => {
    setNotice(null);
    setEditError(null);
    setEdit(fieldsOf(supplier));
    setEditing(supplier);
  };

  const save = async (changes: Partial<SupplierFields> & { active?: boolean }, done: string) => {
    if (!editing) return;
    setBusy(true);
    setEditError(null);
    try {
      await updateSupplier(editing.id, changes);
      setNotice(done);
      setEditing(null);
    } catch (caught) {
      setEditError(describeCatalogError(caught, 'supplier'));
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = (event: FormEvent) => {
    event.preventDefault();
    if (!edit.name.trim()) {
      setEditError('Enter the supplier name.');
      return;
    }
    void save(edit, `Saved “${edit.name.trim()}”.`);
  };

  return (
    <div className="flex flex-col gap-[14px]">
      <ListHead
        count={suppliers.error ? null : rows.filter((row) => row.active).length}
        one="supplier"
        many="suppliers"
        onAdd={() => {
          setNotice(null);
          setAddError(null);
          setDraft(EMPTY);
          setAdding(true);
        }}
      />

      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}

      {suppliers.error ? (
        <ReloadNotice>Couldn&apos;t load the suppliers</ReloadNotice>
      ) : suppliers.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p className="text-neutral-700">No suppliers yet.</p>
      ) : (
        <ul className="border-t border-divider">
          {rows.map((supplier) => (
            <EditRow
              key={supplier.id}
              label={`Edit ${supplier.name}`}
              name={supplier.name}
              sub={[supplier.contactPerson, supplier.phone].filter(Boolean).join(' · ')}
              active={supplier.active}
              onEdit={isOwner ? () => openEdit(supplier) : undefined}
            />
          ))}
        </ul>
      )}

      <Dialog open={adding} onOpenChange={(next) => !next && !saving && setAdding(false)}>
        <DialogContent aria-describedby={undefined}>
          <form
            onSubmit={(event) => void add(event)}
            noValidate
            aria-label="New supplier"
            className="flex flex-col gap-[12px]"
          >
            <DialogTitle>New supplier</DialogTitle>
            <SupplierFieldset fold idPrefix="new-supplier" values={draft} onChange={setDraft} />
            {addError && <Alert variant="danger">{addError}</Alert>}
            <DialogActions>
              <DialogClose asChild>
                <Button type="button" variant="secondary" disabled={saving}>
                  Cancel
                </Button>
              </DialogClose>
              <Button needsInternet type="submit" disabled={saving}>
                {saving ? 'Adding…' : 'Add supplier'}
              </Button>
            </DialogActions>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(next) => !next && !busy && setEditing(null)}>
        {editing && (
          <DialogContent>
            <form onSubmit={saveEdit} noValidate className="flex flex-col gap-[12px]">
              <DialogTitle>Edit supplier</DialogTitle>
              <DialogDescription className="sr-only">
                Change {editing.name}&apos;s details, or deactivate it.
              </DialogDescription>
              <SupplierFieldset idPrefix="edit-supplier" values={edit} onChange={setEdit} />
              {editError && <Alert variant="danger">{editError}</Alert>}
              <DialogActions>
                <DialogClose asChild>
                  <Button type="button" variant="secondary" disabled={busy}>
                    Cancel
                  </Button>
                </DialogClose>
                <Button needsInternet type="submit" disabled={busy}>
                  {busy ? 'Saving…' : 'Save'}
                </Button>
              </DialogActions>
              <Button
                needsInternet
                type="button"
                variant={editing.active ? 'danger' : 'secondary'}
                className="min-h-[48px]"
                disabled={busy}
                onClick={() =>
                  void save(
                    { active: !editing.active },
                    `“${editing.name}” is ${editing.active ? 'deactivated' : 'active again'}.`,
                  )
                }
              >
                {editing.active ? 'Deactivate supplier' : 'Reactivate supplier'}
              </Button>
            </form>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
