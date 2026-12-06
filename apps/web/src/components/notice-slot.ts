import { useSyncExternalStore } from 'react';

// The app shell's notice area, for the one notice that lives outside the shell's tree: the
// "New version ready" line from UpdateBanner.
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

export function setNoticeSlot(element: HTMLElement | null) {
  slot = element;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNoticeSlot() {
  return useSyncExternalStore(
    subscribe,
    () => slot,
    () => null,
  );
}
