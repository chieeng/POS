import { useId } from 'react';
import { cn } from '@/lib/utils';
import { Label } from './label';

/** One choice out of a few, all in sight and one tap each (instead of a drop-down). */
export function ChoiceChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-[8px]">
      <Label asChild className="mb-0 text-[13px]">
        <span id={id}>{label}</span>
      </Label>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-[8px]">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              'flex h-11 cursor-pointer items-center rounded-[10px] px-[14px] text-[14px]',
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
              value === option.value
                ? 'bg-text font-semibold text-bg'
                : 'border border-divider hover:bg-text/7',
            )}
          >
            <input
              type="radio"
              name={id}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}
