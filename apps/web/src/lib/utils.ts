import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** The design system draws Lucide icons at a heavier, rounder stroke. */
export const ICON_STROKE = 2.75;

/**
 * Radix puts the cursor in a dialog's first field when it opens, which pops up the phone
 * keyboard over the sheet. Focus the dialog itself instead: the keyboard opens only when the
 * person taps a field (the owner, Dec 6, 2026).
 */
export function focusDialogItself(event: Event) {
  event.preventDefault();
  const dialog = event.currentTarget;
  if (dialog instanceof HTMLElement) dialog.focus({ preventScroll: true });
}
