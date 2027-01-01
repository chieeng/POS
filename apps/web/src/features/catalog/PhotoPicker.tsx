import { Camera } from 'lucide-react';
import { useRef } from 'react';
import { Button } from '@/components/ui/button';
import { cn, ICON_STROKE } from '@/lib/utils';

/**
 * Chooses a photo to save later (Add product, a photo request), with the same button as the
 * product page's Add photo instead of the browser's own file field. Give it `id` for a visible
 * <Label htmlFor>, or `label` when there is none.
 */
export function PhotoPicker({
  id,
  label,
  file,
  onChange,
}: {
  id?: string;
  label?: string;
  file: File | null;
  onChange: (file: File | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="flex flex-col gap-[6px]">
      <input
        ref={input}
        id={id}
        type="file"
        accept="image/*"
        className="sr-only"
        aria-label={label}
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
      <div className={cn('grid gap-[8px]', file && 'grid-cols-2')}>
        <Button variant="secondary" className="min-h-[48px]" onClick={() => input.current?.click()}>
          <Camera size={17} strokeWidth={ICON_STROKE} aria-hidden />
          {file ? 'Change photo' : 'Choose photo'}
        </Button>
        {file && (
          <Button
            variant="secondary"
            className="min-h-[48px]"
            onClick={() => {
              if (input.current) input.current.value = '';
              onChange(null);
            }}
          >
            Remove
          </Button>
        )}
      </div>
      {file && (
        <span className="text-[13px] [overflow-wrap:anywhere] text-neutral-700">{file.name}</span>
      )}
    </div>
  );
}
