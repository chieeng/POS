import { useSearchParams } from 'react-router-dom';
import type { ViewRange } from './data';

export const RANGES = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
] as const;

/** Today, Week or Month, kept in the address so a person's page and Back keep the choice. */
export function useRange(): [ViewRange, (range: ViewRange) => void] {
  const [params, setParams] = useSearchParams();
  const range = RANGES.find((r) => r.value === params.get('dates'))?.value ?? 'today';
  return [range, (next) => setParams(next === 'today' ? {} : { dates: next }, { replace: true })];
}
