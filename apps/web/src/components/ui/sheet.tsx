import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as React from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn, focusDialogItself } from '@/lib/utils';
import { DialogContent } from './dialog';
import { OverlayNotices } from './overlay-notices';

const Sheet = DialogPrimitive.Root;
const SheetTrigger = DialogPrimitive.Trigger;
const SheetClose = DialogPrimitive.Close;

/**
 * The wide layout's query. Phone only (the owner, Nov 29, 2026): it never matches, like the
 * width breakpoints in the theme, so every screen keeps its phone layout.
 */
export const WIDE_QUERY = '(min-width: 200rem)';

/**
 * A bottom sheet on phones and a centered dialog from tablet width up, so one component
 * serves both layouts the screens show.
 */
const SheetContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => {
  const wide = useMediaQuery(WIDE_QUERY);
  if (wide) {
    return (
      <DialogContent ref={ref} className={className} {...props}>
        {children}
      </DialogContent>
    );
  }
  return (
    <DialogPrimitive.Portal>
      {/* Its own dimmed layer, under the sheet (z-50). Pop-ups and theirs sit above both, at
          z-[60] (Dec 22, 2026: sharing the pop-ups' layer covered the sheet and ate its taps). */}
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-scrim" />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          'fixed inset-x-0 bottom-0 z-50 mx-auto flex w-full max-w-[480px] max-h-[calc(100dvh-24px)] flex-col gap-[14px] overflow-y-auto rounded-t-[20px] border border-b-0 border-overlay-edge bg-bg px-[16px] pb-[22px] shadow-[var(--shadow-lg)]',
          className,
        )}
        {...props}
        onOpenAutoFocus={(event) => {
          focusDialogItself(event);
          props.onOpenAutoFocus?.(event);
        }}
      >
        <div
          aria-hidden
          className="mx-auto mt-[10px] h-[5px] w-[44px] flex-none rounded-full bg-neutral-400"
        />
        <OverlayNotices>{children}</OverlayNotices>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
});
SheetContent.displayName = 'SheetContent';

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('font-heading text-[24px] leading-[1.15]', className)}
    {...props}
  />
));
SheetTitle.displayName = 'SheetTitle';

export { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger };
export { DialogActions as SheetActions, DialogDescription as SheetDescription } from './dialog';
