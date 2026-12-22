import { useCategories, useProducts } from '@/features/catalog/data';
import { useCheckoutSettings } from './useCheckoutSettings';

/**
 * NFR-01, NFR-02: when the app opens online, the product list, its categories and the
 * checkout settings are saved on the device straight away, so selling works offline even if
 * Sell was never opened before the connection dropped (for example while Sell still waited
 * for the first clock-in: the Nov 29, 2026 test). Each loads once, without Realtime; Sell keeps
 * its own live copy while it is open. Draws nothing.
 */
export function KeepSellReady() {
  useProducts();
  useCategories({ live: false });
  useCheckoutSettings({ live: false });
  return null;
}
