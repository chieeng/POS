import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import {
  CircleAlert,
  CircleCheck,
  CloudOff,
  Info,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import * as React from 'react';
import { cn, ICON_STROKE } from '@/lib/utils';

const alertVariants = cva(
  // One style for every notice (the owner, Dec 6, 2026): a line with its action at the right.
  'flex min-h-[44px] items-center gap-[10px] rounded-[12px] px-[12px] py-[8px] text-[13.5px] leading-[1.4]',
  {
    variants: {
      variant: {
        // Green is done: something was saved, sent or removed (the owner, Dec 20, 2026).
        done: 'bg-accent-2-100 text-accent-2-800',
        danger: 'bg-danger-bg text-danger-fg',
        warn: 'bg-warn-bg text-warn-fg',
        // Grey is information: offline, a new version ready, a neutral note.
        offline: 'bg-neutral-200 text-text',
        info: 'bg-neutral-200 text-text',
      },
    },
    defaultVariants: { variant: 'danger' },
  },
);

const icons = {
  done: CircleCheck,
  danger: CircleAlert,
  warn: TriangleAlert,
  offline: CloudOff,
  info: Info,
};

export interface AlertProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof alertVariants> {
  /** Replaces the variant's icon. */
  icon?: LucideIcon;
  /** The notice's action, at the right end: Retry, Show, Open. */
  action?: React.ReactNode;
}

export function Alert({ className, variant, icon, action, children, ...props }: AlertProps) {
  const Icon = icon ?? icons[variant ?? 'danger'];
  // Info and done notices are not urgent, so they are not announced as alerts.
  const role = variant === 'info' || variant === 'done' ? 'status' : 'alert';
  return (
    <div role={role} className={cn(alertVariants({ variant }), className)} {...props}>
      <Icon size={17} strokeWidth={ICON_STROKE} className="flex-none" aria-hidden />
      <span className="min-w-0 flex-1">{children}</span>
      {action && <span className="-my-[6px] flex flex-none items-center">{action}</span>}
    </div>
  );
}

/**
 * The action at the right of a notice (Retry, Show): bold underlined text in the notice's own
 * colour, so it reads as tappable. With `asChild` it styles a link, such as "Open".
 */
export function AlertAction({
  className,
  type = 'button',
  asChild = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : type}
      className={cn(
        'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-[8px] bg-transparent px-[6px] font-body text-[13.5px] font-bold whitespace-nowrap text-current underline underline-offset-[3px] hover:bg-text/7 disabled:cursor-not-allowed disabled:opacity-45',
        className,
      )}
      {...props}
    />
  );
}
