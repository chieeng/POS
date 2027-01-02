import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Role } from '@/features/auth/roles';
import type { Product } from './data';
import { describePhotoError, removeProductPhoto, replaceProductPhoto } from './photos';
import { ProductPhoto } from './ProductPhoto';

/**
 * The product page's photo (PROD-07), which is itself the button. The Owner adds the first photo
 * with it, and later opens Change and Remove; Special Sales adds one to a product without a
 * photo (replacing or removing it goes through "Ask to change"). Sales see it only. "Photo
 * added." and the like go to the page's notice line (`onNotice`), so the page clears it with its
 * other notices.
 */
export function PhotoPanel({
  product,
  role,
  onNotice,
  onError,
}: {
  product: Product;
  role: Role | undefined;
  onNotice: (notice: string | null) => void;
  /** A photo error goes to the page's error line (the photo sits in a narrow column). */
  onError: (error: string | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'saving' | 'removing' | null>(null);
  // Change and Remove, once there is a photo.
  const [open, setOpen] = useState(false);
  const setError = onError;
  const canChoose = role === 'owner' || (role === 'special_sales' && !product.photoKey);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy('saving');
    setError(null);
    onNotice(null);
    try {
      await replaceProductPhoto(product.id, file, product.photoKey);
      onNotice(product.photoKey ? 'Photo replaced.' : 'Photo added.');
    } catch (caught) {
      setError(describePhotoError(caught));
    } finally {
      setOpen(false);
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    setBusy('removing');
    setError(null);
    onNotice(null);
    try {
      await removeProductPhoto(product.id, product.photoKey);
      onNotice('Photo removed.');
    } catch (caught) {
      setError(describePhotoError(caught));
    } finally {
      setOpen(false);
      setBusy(null);
    }
  };

  const picture = (
    <ProductPhoto
      productId={product.id}
      photoKey={product.photoKey}
      size={200}
      alt={canChoose ? '' : product.photoKey ? `Photo of ${product.name}` : 'No photo'}
      className={cn('aspect-square w-full bg-neutral-200', !canChoose && 'rounded-[12px]')}
    />
  );

  return (
    <section aria-label="Photo" className="flex flex-col">
      {!canChoose && picture}
      {canChoose && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={product.photoKey ? 'Replace photo' : 'Add photo'}
            onChange={(event) => void choose(event.target.files?.[0])}
          />
          {/* One button: the picture with what a tap does under it, so it takes no line of its own. */}
          <Button
            needsInternet
            variant="secondary"
            disabled={busy !== null}
            onClick={() => (product.photoKey ? setOpen(true) : input.current?.click())}
            className="h-auto min-h-0 w-full flex-col gap-0 overflow-hidden rounded-[12px] p-0 text-[13px]"
          >
            {picture}
            <span className="py-[5px] leading-[16px]">
              {busy === 'saving' ? 'Saving…' : product.photoKey ? 'Edit photo' : 'Add photo'}
            </span>
          </Button>
          <Dialog open={open} onOpenChange={(next) => busy === null && setOpen(next)}>
            <DialogContent aria-describedby={undefined}>
              <DialogTitle>Photo</DialogTitle>
              <ProductPhoto
                productId={product.id}
                photoKey={product.photoKey}
                size={800}
                className="aspect-square w-full rounded-[12px]"
              />
              <DialogActions className="grid-cols-2">
                <Button
                  needsInternet
                  variant="danger"
                  disabled={busy !== null}
                  onClick={() => void remove()}
                >
                  {busy === 'removing' ? 'Removing…' : 'Remove photo'}
                </Button>
                <Button
                  needsInternet
                  disabled={busy !== null}
                  onClick={() => input.current?.click()}
                >
                  {busy === 'saving' ? 'Saving…' : 'Change photo'}
                </Button>
              </DialogActions>
            </DialogContent>
          </Dialog>
        </>
      )}
    </section>
  );
}
