import { DoneNotice } from '@/components/page-chrome';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { CheckboxField } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Segmented } from '@/components/ui/segmented';
import type { Category, Product } from '@/features/catalog/data';
import { toFields } from '@/features/catalog/helpers';
import { deletePhotoFiles, describePhotoError, uploadPhoto } from '@/features/catalog/photos';
import { PhotoPicker } from '@/features/catalog/PhotoPicker';
import { ProductForm } from '@/features/catalog/ProductForm';
import {
  cleanUpRequestPhoto,
  currentValue,
  describeApprovalError,
  isOutdated,
  requestProductChange,
  useApprovalRequests,
  withdrawRequest,
} from './data';
import { RequestChanges } from './RequestChanges';

const REASON_MAX = 200;

const PHOTO_OPTIONS = [
  { value: 'keep', label: 'Keep' },
  { value: 'replace', label: 'Replace' },
  { value: 'remove', label: 'Remove' },
] as const;

/**
 * PROD-04: on a product's page, Special Sales asks the Owner for a change instead of making it.
 * With a pending request of theirs for this product, the page shows it and Withdraw instead.
 * `onStart` runs when they open a request or withdraw one, so the page can clear its own notice
 * (such as "Photo added.").
 */
export function RequestChangePanel({
  product,
  categories,
  onStart,
}: {
  product: Product;
  categories: Category[];
  onStart?: () => void;
}) {
  const requests = useApprovalRequests(20);
  const pending = requests.data.find(
    (request) =>
      request.type === 'product_edit' &&
      request.productId === product.id &&
      request.status === 'pending',
  );

  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [toggleActive, setToggleActive] = useState(false);
  // PROD-07: replacing or removing the photo is part of the request (adding the first photo
  // is done directly on the product page).
  const [photo, setPhoto] = useState<'keep' | 'replace' | 'remove'>('keep');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The request just sent. "Request sent…" shows only until it appears in the list (as pending,
  // or already decided): from then on the request itself, or its outcome, speaks for itself.
  const [sentId, setSentId] = useState<string | null>(null);
  const showSent = sentId !== null && !requests.data.some((request) => request.id === sentId);

  if (requests.loading) return null;

  const withdraw = async () => {
    if (!pending) return;
    onStart?.();
    setBusy(true);
    setError(null);
    try {
      await withdrawRequest(pending.id);
      cleanUpRequestPhoto(pending, 'withdrawn');
      setNotice('Request withdrawn.');
    } catch (caught) {
      setError(describeApprovalError(caught));
    } finally {
      setBusy(false);
    }
  };

  if (pending) {
    const outdated = isOutdated(pending, product);
    return (
      <Card asChild size="panel" className="gap-[10px] py-[16px]">
        <section aria-label="Your request">
          <p className="text-[15px] font-semibold">Your request is waiting for the Owner.</p>
          {outdated && (
            <Alert variant="warn">
              <span>
                <b>Outdated:</b> the product changed since you asked. Withdraw this request and make
                a new one if the change is still needed.
              </span>
            </Alert>
          )}
          <RequestChanges
            request={pending}
            product={product}
            categories={categories}
            outdated={outdated}
          />
          <p className="text-[14px]">
            <span className="text-neutral-700">Your reason: </span>
            {pending.reason}
          </p>
          {error && <Alert variant="danger">{error}</Alert>}
          <div className="flex flex-wrap items-center gap-[12px]">
            <Button
              needsInternet
              variant="secondary"
              size="md"
              disabled={busy}
              onClick={() => void withdraw()}
            >
              {busy ? 'Withdrawing…' : 'Withdraw'}
            </Button>
            <Link to="/requests" className="text-[14px]">
              All my requests
            </Link>
          </div>
        </section>
      </Card>
    );
  }

  if (!open) {
    return (
      <div className="flex flex-col gap-[8px]">
        {(showSent || notice) && (
          <DoneNotice
            onGone={() => {
              setSentId(null);
              setNotice(null);
            }}
          >
            {showSent
              ? 'Request sent. The Owner will decide; you can follow it in My requests.'
              : notice}
          </DoneNotice>
        )}
        <div className="flex">
          <Button
            needsInternet
            size="md"
            className="min-h-[46px] w-full"
            onClick={() => {
              onStart?.();
              setNotice(null);
              setError(null);
              setReason('');
              setToggleActive(false);
              setPhoto('keep');
              setPhotoFile(null);
              setOpen(true);
            }}
          >
            Request a change
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[10px]">
      <h2 className="px-[4px] text-[18px]">Request a change</h2>
      <p className="px-[4px] text-[13.5px] text-neutral-700">
        Change what should be different. Nothing changes until the Owner approves.
      </p>
      {error && <Alert variant="danger">{error}</Alert>}
      <ProductForm
        defaultValues={{
          sku: product.sku,
          name: product.name,
          categoryId: product.categoryId,
          unit: product.unit,
          sellPrice: String(product.sellPrice),
          reorderLevel: String(product.reorderLevel),
        }}
        categories={categories}
        currentCategoryId={product.categoryId}
        submitLabel="Send request"
        submittingLabel="Sending…"
        onEdit={() => setError(null)}
        onCancel={() => setOpen(false)}
        onSubmit={async (values) => {
          const fields: Record<string, unknown> = { ...toFields(values) };
          const changes = Object.fromEntries(
            Object.entries(fields).filter(([key, value]) => {
              const now = currentValue(product, key);
              return typeof value === 'number' ? Number(now) !== value : now !== value;
            }),
          );
          if (toggleActive) changes.active = !product.active;
          if (photo === 'remove') changes.photo_key = null;
          if (photo === 'replace' && !photoFile) {
            setError('Choose the new photo, or keep the current one.');
            return;
          }
          if (Object.keys(changes).length === 0 && photo !== 'replace') {
            setError('Change at least one thing, or close the form.');
            return;
          }
          if (!reason.trim()) {
            setError('Give a reason for the Owner.');
            return;
          }
          setBusy(true);
          let newKey: string | null = null;
          try {
            if (photo === 'replace' && photoFile) {
              try {
                newKey = await uploadPhoto(product.id, photoFile);
              } catch (caught) {
                setError(describePhotoError(caught));
                return;
              }
              changes.photo_key = newKey;
            }
            const id = await requestProductChange(product.id, changes, reason.trim());
            setOpen(false);
            setNotice(null);
            setSentId(String(id));
          } catch (caught) {
            await deletePhotoFiles(product.id, newKey);
            setError(describeApprovalError(caught));
          } finally {
            setBusy(false);
          }
        }}
      >
        <CheckboxField
          label={product.active ? 'Deactivate this product' : 'Reactivate this product'}
          checked={toggleActive}
          onCheckedChange={(checked) => setToggleActive(checked === true)}
        />
        {product.photoKey && (
          <div className="flex flex-col gap-[10px]">
            <Label asChild>
              <span>Photo</span>
            </Label>
            <Segmented
              label="Photo"
              options={PHOTO_OPTIONS}
              value={photo}
              onChange={(value) => {
                setPhoto(value);
                setError(null);
              }}
            />
            {photo === 'replace' && (
              <PhotoPicker label="New photo" file={photoFile} onChange={setPhotoFile} />
            )}
          </div>
        )}
        <div>
          <Label htmlFor="request-reason">Reason for the Owner</Label>
          <Input
            id="request-reason"
            value={reason}
            maxLength={REASON_MAX}
            autoComplete="off"
            placeholder="For example: the supplier raised the price"
            onChange={(event) => setReason(event.target.value)}
            size="touch"
            className="bg-bg"
          />
        </div>
      </ProductForm>
    </div>
  );
}
