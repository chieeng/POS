/**
 * Minutes in plain words (QA rows 32 and 39, Dec 21): "45 min", "2 h", "10 h 42 min".
 * Long stretches read faster in hours than as "642 min".
 */
export function minutesText(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
