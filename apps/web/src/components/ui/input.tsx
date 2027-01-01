import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '@/lib/utils';
import { DateInput } from './date-input';

const inputVariants = cva(
  [
    'w-full rounded-[12px] border border-neutral-600 bg-surface text-text caret-accent',
    'hover:border-text/45 focus-visible:border-accent focus-visible:outline-offset-0',
    'aria-invalid:border-2 aria-invalid:border-danger disabled:cursor-not-allowed disabled:opacity-45',
  ],
  {
    variants: {
      size: {
        // Phone only (SRS 7.2): every input is 48 px with 15 px text (QA, Dec 21).
        default: 'min-h-[48px] px-4 py-[6px] text-[15px]',
        // The same; older forms still pass it.
        touch: 'min-h-[48px] px-4 py-[6px] text-[15px]',
      },
    },
    defaultVariants: { size: 'default' },
  },
);

export interface InputProps
  extends
    Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>,
    VariantProps<typeof inputVariants> {}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', size, ...props }, ref) =>
    // A date box says "Dec 21", not the phone's "12/21/2026" (QA, Dec 21).
    type === 'date' ? (
      <DateInput ref={ref} className={cn(inputVariants({ size }), className)} {...props} />
    ) : (
      <input ref={ref} type={type} className={cn(inputVariants({ size }), className)} {...props} />
    ),
);
Input.displayName = 'Input';

export { Input };
