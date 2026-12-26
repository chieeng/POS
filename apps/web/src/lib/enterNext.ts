import type { KeyboardEvent } from 'react';

/**
 * In a list of number boxes, Enter (the phone keyboard's Next) goes to the next box, and closes
 * the keyboard after the last. It never sends the form: a drawer half counted stays open.
 */
export function enterNext(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
  event.preventDefault();
  const boxes = [
    ...event.currentTarget.querySelectorAll<HTMLInputElement>('input:not([disabled])'),
  ];
  const next = boxes[boxes.indexOf(event.target) + 1];
  if (next) next.focus();
  else event.target.blur();
}
