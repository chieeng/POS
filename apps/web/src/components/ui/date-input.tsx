import * as React from 'react';
import { shortDate } from '@/lib/short-date';
import { cn } from '@/lib/utils';

/**
 * A date box that shows its day as "Dec 21" (QA, Dec 21: phones showed "12/21/2026").
 * The phone's own date picker still opens on tap and the value stays yyyy-mm-dd; only the
 * words on the box change. The words sit on top with the box's own padding and type, so
 * every caller keeps its look.
 */
export const DateInput = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>
>(({ className, value, ...props }, ref) => {
  const words = typeof value === 'string' ? shortDate(value) : '';
  return (
    <span className="relative block min-w-0">
      <input
        ref={ref}
        type="date"
        value={value}
        className={cn(className, words && 'text-transparent')}
        {...props}
      />
      {words && (
        <span
          aria-hidden
          data-testid="date-words"
          className={cn(
            className,
            'pointer-events-none absolute inset-0 flex min-h-0 w-auto items-center border-transparent bg-transparent text-text shadow-none',
          )}
        >
          {words}
        </span>
      )}
    </span>
  );
});
DateInput.displayName = 'DateInput';
