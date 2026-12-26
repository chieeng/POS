import type { Product } from '@/features/catalog/data';
import { OFTEN_SOLD_KEY } from '@/lib/deviceNotes';

/** A short product list is faster to look through than a shortcut to part of it. */
const MIN_PRODUCTS = 20;
const MIN_OFTEN = 4;
const MAX_OFTEN = 12;
/** Old habits fade: once one product reaches this, every count is halved. */
const HALVE_AT = 200;

type Counts = Record<string, number>;

function read(): Counts {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(OFTEN_SOLD_KEY) ?? '{}');
    if (typeof saved !== 'object' || saved === null) return {};
    return Object.fromEntries(
      Object.entries(saved).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
      ),
    );
  } catch {
    return {};
  }
}

/** Counts one sale for each product in it, on this phone only. */
export function rememberSold(productIds: string[]): void {
  try {
    let counts = read();
    for (const id of new Set(productIds)) counts[id] = (counts[id] ?? 0) + 1;
    if (Object.values(counts).some((count) => count >= HALVE_AT)) {
      counts = Object.fromEntries(
        Object.entries(counts)
          .map(([id, count]): [string, number] => [id, Math.floor(count / 2)])
          .filter(([, count]) => count > 0),
      );
    }
    localStorage.setItem(OFTEN_SOLD_KEY, JSON.stringify(counts));
  } catch {
    // Storage blocked or full: selling goes on without the shortcut.
  }
}

/** The products sold most on this phone, most sold first; none while it would not save time. */
export function oftenSold(products: Product[]): Product[] {
  const active = products.filter((product) => product.active);
  if (active.length < MIN_PRODUCTS) return [];
  const counts = read();
  const often = active
    .filter((product) => (counts[product.id] ?? 0) > 0)
    .sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0))
    .slice(0, MAX_OFTEN);
  return often.length >= MIN_OFTEN ? often : [];
}
