import { Slot } from '@radix-ui/react-slot';
import { OfflineHintContext } from './offline-hint';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { useOnline } from '@/hooks/useOnline';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 rounded-[12px] border border-transparent font-body text-[14px] font-bold leading-[1.2] text-text no-underline disabled:cursor-not-allowed disabled:opacity-45',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-bg hover:bg-accent/88 active:bg-accent/78',
        // Lime, only for actions that move money: Pay, Complete sale, Open and Close drawer.
        money: 'bg-money text-on-money font-extrabold hover:brightness-95 active:brightness-90',
        // Grey fill and an edge: always reads as a button, never as a box to type in.
        secondary: 'border-neutral-400 bg-neutral-300 hover:bg-neutral-400 active:bg-neutral-400',
        ghost: 'text-accent hover:bg-accent/10 active:bg-accent/18',
        // Secondary with red text, for Reject. Quiet buttons take `text-danger-fg` instead.
        danger:
          'border-neutral-400 bg-neutral-300 text-danger-fg hover:bg-neutral-400 active:bg-neutral-400',
        // Text-style action in the body face, as used under the sign-in and lock forms.
        quiet:
          'font-body font-semibold text-accent-700 hover:bg-accent/10 active:bg-accent/18 text-[15px]',
      },
      size: {
        default: 'px-[15.84px] py-2',
        // The 44 px touch target the screens use for toolbar and row actions.
        md: 'min-h-11 px-4',
        lg: 'min-h-[56px] w-full px-6 text-[19px]',
        // Quiet text actions only: a 44 px target with almost no padding.
        touch: 'min-h-11 px-1',
        icon: 'size-11 p-0',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /**
   * The action needs the server (NFR-02: only checkout, clock-in and product search work
   * offline). Offline, the button is disabled and says "Needs internet" beside it.
   */
  needsInternet?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, needsInternet = false, type, ...props }, ref) => {
    const online = useOnline();
    const hintId = React.useId();
    const showHint = React.useContext(OfflineHintContext);
    if (needsInternet && !online) {
      // A link styled as a button becomes a disabled button with the same label.
      const { children, ...rest } = props;
      const label =
        asChild && React.isValidElement<{ children?: React.ReactNode }>(children)
          ? children.props.children
          : children;
      return (
        <span className="contents">
          <button
            ref={ref}
            {...(asChild ? {} : rest)}
            type="button"
            disabled
            aria-describedby={showHint ? hintId : undefined}
            className={cn(buttonVariants({ variant, size }), className)}
          >
            {label}
          </button>
          {showHint && (
            <span id={hintId} className="text-[12.5px] text-neutral-700">
              Needs internet
            </span>
          )}
        </span>
      );
    }
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        type={asChild ? undefined : (type ?? 'button')}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    );
  },
);
Button.displayName = 'Button';

export { Button };
