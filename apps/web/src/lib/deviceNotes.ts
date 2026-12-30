/**
 * Notes the app keeps on the device for working offline, and which of them sign-out forgets
 * (the security review's finding L3; the owner's decision of Dec 3, 2026: staff sometimes
 * borrow another person's phone, for example to clock in).
 *
 * Forgotten at sign-out: the store's name, its checkout notes (store details, GCash/Maya account labels
 * and numbers, presets and deals), each person's last attendance day, and the sales on hold
 * (POS-05, the owner's decision of Dec 7, 2026).
 *
 * Kept on purpose: the outbox (sign-out is refused while anything is unsent, and nothing
 * unsent is ever cleared), the receipt counter (clearing it would repeat receipt numbers that
 * day, POS-08), the device tag (SYS-02), how often each product is sold here (product ids and counts
 * only, no names or amounts), and the references already used on this device (they
 * stop a GCash or Maya reference being used twice on the next sale, POS-13).
 */

/** The store's checkout notes (POS-04, POS-07); written by sales/checkout.ts. */
export const CHECKOUT_SETTINGS_KEY = 'pos.checkoutSettings';

/** The store's name, for the menu while offline (SYS-01); written by components/AppShell.tsx. */
export const STORE_NAME_KEY = 'pos.storeName';

/** One person's last attendance day (ATT-12); written by attendance/clock.ts. */
export const CLOCK_KEY_PREFIX = 'pos.clock.';

/** The sales on hold on this phone (POS-05); written by sales/held.ts. */
export const HELD_SALES_KEY = 'pos.heldSales';

/** How often each product is sold on this phone; written by sales/often.ts. */
export const OFTEN_SOLD_KEY = 'pos.oftenSold';

/** The physical count being typed (INV-07); written by stock/count.ts. */
export const STOCK_COUNT_KEY = 'pos.stockCount';

/** Forgets the notes listed above. Every failure is ignored (storage blocked or empty). */
export function forgetDeviceNotes(): void {
  try {
    localStorage.removeItem(CHECKOUT_SETTINGS_KEY);
    localStorage.removeItem(STORE_NAME_KEY);
    localStorage.removeItem(HELD_SALES_KEY);
    localStorage.removeItem(STOCK_COUNT_KEY);
    const clockKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(CLOCK_KEY_PREFIX)) clockKeys.push(key);
    }
    for (const key of clockKeys) localStorage.removeItem(key);
  } catch {
    // Nothing to forget.
  }
}
