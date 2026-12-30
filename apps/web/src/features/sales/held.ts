import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Product } from '@/features/catalog/data';
import { HELD_SALES_KEY } from '@/lib/deviceNotes';
import { useSession } from '@/stores/session';
import type { CartLine } from './cart';

/**
 * POS-05: sales put on hold (the owner's decisions of Dec 7, 2026). Kept on this phone only and
 * never sent to the server, so stock is not set aside; at most 10; deleted on sign-out. A held
 * line remembers its name and price, only to say what changed when it is resumed: today's
 * prices and deals always apply.
 */
export const MAX_HELD = 10;

export interface HeldLine extends CartLine {
  name: string;
  /** The unit price when it was held. */
  price: number;
}

export interface HeldSale {
  id: string;
  heldAt: string;
  lines: HeldLine[];
  /** What the cart said to pay when it was held, before cash rounding. */
  total: number;
}

interface HeldState {
  uid: string | null;
  held: HeldSale[];
  /** False when the phone already holds 10; `replacing` is the held sale this one swaps with. */
  hold: (uid: string, lines: HeldLine[], total: number, replacing?: string) => boolean;
  remove: (id: string) => void;
}

/** This user's held sales: someone else's on a shared phone are never shown. */
export const heldFor = (state: Pick<HeldState, 'uid' | 'held'>, uid: string | undefined) =>
  uid && state.uid === uid ? state.held : [];

export const useHeldSales = create<HeldState>()(
  persist(
    (set, get) => ({
      uid: null,
      held: [],
      hold: (uid, lines, total, replacing) => {
        const mine = heldFor(get(), uid).filter((sale) => sale.id !== replacing);
        if (lines.length === 0 || mine.length >= MAX_HELD) return false;
        const sale = { id: crypto.randomUUID(), heldAt: new Date().toISOString(), lines, total };
        set({ uid, held: [...mine, sale] });
        return true;
      },
      remove: (id) => set((state) => ({ held: state.held.filter((sale) => sale.id !== id) })),
    }),
    {
      name: HELD_SALES_KEY,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ uid: state.uid, held: state.held }),
    },
  ),
);

// Signing out deletes them here too, not only in storage (forgetDeviceNotes).
useSession.subscribe((state) => {
  if (state.status !== 'signedOut' || useHeldSales.getState().uid === null) return;
  useHeldSales.setState({ uid: null, held: [] });
  useHeldSales.persist.clearStorage();
});

// The app open twice on one phone: each window sees what the other held.
window.addEventListener('storage', (event) => {
  if (event.key === HELD_SALES_KEY) void useHeldSales.persist.rehydrate();
});

/** What goes back in the cart, and the items that can't because they are no longer sold. */
export function resumeLines(sale: HeldSale, byId: Map<string, Product>) {
  const leftOut: string[] = [];
  const lines = sale.lines.flatMap((line): CartLine[] => {
    const product = byId.get(line.productId);
    if (!product?.active) {
      leftOut.push(line.name);
      return [];
    }
    return [
      {
        productId: line.productId,
        qty: line.qty,
        ...(line.discountId ? { discountId: line.discountId } : {}),
        ...(line.dealId ? { dealId: line.dealId } : {}),
        ...(product.sellPrice !== line.price ? { wasPrice: line.price } : {}),
      },
    ];
  });
  return { lines, leftOut };
}
