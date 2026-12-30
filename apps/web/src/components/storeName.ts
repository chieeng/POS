import { STORE_NAME_KEY } from '@/lib/deviceNotes';

/** The store's name as this device last saw it, so the menu isn't just "POS" offline. */
export function rememberedStoreName(): string | null {
  try {
    return localStorage.getItem(STORE_NAME_KEY) || null;
  } catch {
    return null;
  }
}

export function rememberStoreName(name: string): void {
  try {
    localStorage.setItem(STORE_NAME_KEY, name);
  } catch {
    // Storage blocked: the build's name shows offline.
  }
}
