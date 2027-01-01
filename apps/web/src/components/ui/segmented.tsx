import { useId } from 'react';
import { cn } from '@/lib/utils';

interface SegmentedProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Each choice as wide as its words, so a longer one ("Every product") stays on one line. */
  fit?: boolean;
  className?: string;
}

/** The design system's segmented control, built on native radio buttons. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled = false,
  fit = false,
  className,
}: SegmentedProps<T>) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        'flex overflow-hidden rounded-[10px] border border-neutral-600 bg-surface',
        disabled && 'opacity-45',
        className,
      )}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className={cn(
            'flex min-h-[46px] cursor-pointer items-center justify-center px-3 text-[14px]',
            fit ? 'flex-auto px-[10px] whitespace-nowrap' : 'flex-1',
            'border-l border-neutral-400 first:border-l-0',
            'has-[:checked]:bg-accent has-[:checked]:text-bg has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-accent',
            !disabled && 'not-has-[:checked]:hover:bg-text/7',
            disabled && 'cursor-not-allowed',
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
