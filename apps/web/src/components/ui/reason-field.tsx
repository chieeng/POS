import { cn } from '@/lib/utils';
import { choiceClass, choiceGrid } from './choice';
import { ChoiceDot } from './choice-dot';
import { Input } from './input';
import { Label } from './label';

/**
 * A reason: the usual ones as chips, one tap each, and a box for any other. A chip fills the
 * box, so what is saved is always what the box shows.
 */
export function ReasonField({
  id,
  label = 'Reason',
  options,
  value,
  onChange,
  maxLength = 200,
  placeholder = 'Other reason',
  className,
  inputClassName,
}: {
  id: string;
  label?: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-[8px]', className)}>
      <Label htmlFor={id} className="mb-0 text-[13px]">
        {label}
      </Label>
      <div role="group" aria-label={`${label}: the usual ones`} className={choiceGrid}>
        {options.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={value === option}
            className={choiceClass(value === option)}
            onClick={() => onChange(value === option ? '' : option)}
          >
            <ChoiceDot on={value === option} />
            {option}
          </button>
        ))}
      </div>
      <Input
        id={id}
        value={value}
        maxLength={maxLength}
        autoComplete="off"
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={inputClassName}
      />
    </div>
  );
}
