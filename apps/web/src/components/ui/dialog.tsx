import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as React from 'react';
import { cn, focusDialogItself } from '@/lib/utils';
import { OverlayNotices } from './overlay-notices';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

/**
 * The scrim behind dialogs and sheets: black at 55% in both themes, as every screen shows.
 * Tokens only: the theme removes Tailwind's own colors, so its black would draw nothing.
 */
function DialogOverlay() {
  return <DialogPrimitive.Overlay className="fixed inset-0 z-[60] bg-scrim" />;
}

// Overlays sit on the page color so the surface-colored inputs and cards inside stay visible.
const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        'fixed top-1/2 left-1/2 z-[60] flex max-h-[calc(100dvh-32px)] w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col gap-[14px] overflow-y-auto rounded-card border border-overlay-edge bg-bg p-[22px] shadow-[var(--shadow-lg)]',
        className,
      )}
      {...props}
      onOpenAutoFocus={(event) => {
        focusDialogItself(event);
        props.onOpenAutoFocus?.(event);
      }}
    >
      <OverlayNotices>{children}</OverlayNotices>
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = 'DialogContent';

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn('font-heading text-[22px] leading-[1.15]', className)}
    {...props}
  />
));
DialogTitle.displayName = 'DialogTitle';

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn('text-[14.5px] leading-[1.5] text-neutral-800', className)}
    {...props}
  />
));
DialogDescription.displayName = 'DialogDescription';

function DialogActions({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'mt-[6px] grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-[10px] [&>*]:min-h-[52px] [&>*]:w-full [&>*]:px-[8px] [&>*]:text-[16px] [&>*:only-child]:col-span-2',
        className,
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogTitle,
  DialogTrigger,
};
