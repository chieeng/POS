import { field } from '@/features/payroll/look';
import { cn } from '@/lib/utils';
import { MAIN_STORE, type WorkPlace } from './places';

/** The store box at the top of Attendance, Payroll and Settings > Attendance. */
export function StoreBox({
  places,
  value,
  onChange,
}: {
  places: readonly WorkPlace[];
  value: string | null;
  onChange: (placeId: string | null) => void;
}) {
  // One store: nothing to pick.
  if (places.length === 0) return null;
  return (
    <select
      aria-label="Store"
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value || null)}
      // 15 px, so its words line up with the words in the cards below.
      className={cn(field, 'pl-[15px]')}
    >
      <option value="">{MAIN_STORE}</option>
      {places.map((place) => (
        <option key={place.id} value={place.id}>
          {place.name}
        </option>
      ))}
    </select>
  );
}
