import { useId } from 'react';
import { cn } from '@/lib/utils';
import { choiceClass, choiceGrid } from './choice';
import { ChoiceDot } from './choice-dot';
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
      <div role="radiogroup" aria-labelledby={id} className={choiceGrid}>
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              choiceClass(value === option.value),
              'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent',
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
            <ChoiceDot on={value === option.value} />
            {option.label}
          </label>
        ))}
      </div>
    </div>
  );
}
