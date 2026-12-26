import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Role } from '@/features/auth/roles';
import type { Product } from './data';
import { describePhotoError, removeProductPhoto, replaceProductPhoto } from './photos';
import { ProductPhoto } from './ProductPhoto';

/**
 * The product page's photo (PROD-07). The Owner adds, replaces and removes it. Special Sales
 * adds one to a product without a photo; replacing or removing it goes through "Ask to change".
 * Sales see it only. "Photo added." and the like go to the page's notice line (`onNotice`), so
 * the page clears it with its other notices.
 */
/**
 * The photo's small text buttons, close under it (the owner, Dec 6, 2026): each tap area is
 * 44 px high, pulled together by negative margins so the text lines sit tight.
 */
const PHOTO_LINK =
  'h-auto min-h-[44px] -my-[8px] justify-start px-0 py-0 text-[13px] leading-[18px] font-bold text-text underline underline-offset-[3px] hover:bg-transparent';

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
      setBusy(null);
    }
  };

  return (
    <section aria-label="Photo" className="flex flex-col items-start">
      <ProductPhoto
        productId={product.id}
        photoKey={product.photoKey}
        size={200}
        alt={product.photoKey ? `Photo of ${product.name}` : 'No photo'}
        className="size-[96px] rounded-[14px] bg-neutral-200"
      />
      {canChoose && (
        <div className="flex flex-col items-start">
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={product.photoKey ? 'Replace photo' : 'Add photo'}
            onChange={(event) => void choose(event.target.files?.[0])}
          />
          <Button
            needsInternet
            variant="ghost"
            disabled={busy !== null}
            onClick={() => input.current?.click()}
            className={PHOTO_LINK}
          >
            {busy === 'saving' ? 'Saving…' : product.photoKey ? 'Change photo' : 'Add photo'}
          </Button>
          {role === 'owner' && product.photoKey && (
            <Button
              needsInternet
              variant="ghost"
              disabled={busy !== null}
              onClick={() => void remove()}
              className={PHOTO_LINK}
            >
              {busy === 'removing' ? 'Removing…' : 'Remove photo'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
