/** The parts of a drawer's day, each on its own page (the owner, Dec 30, 2026: less at once). */
export const VIEW_TITLES = {
  check: 'Sales to check',
  sales: 'Sales',
  sellers: 'Sellers',
  discounts: 'Discounts',
  cash: 'Cash in and out',
  wallets: 'GCash and Maya',
  utang: 'Utang',
  back: 'Voids and returns',
  corrections: 'Corrections',
} as const;

export type DrawerView = keyof typeof VIEW_TITLES;

export const toView = (value: string | null): DrawerView | null =>
  value !== null && value in VIEW_TITLES ? (value as DrawerView) : null;

/** The address of a day's drawer, or of one part of it. */
export const drawerPath = (day: string, view?: DrawerView) =>
  `/drawer?date=${day}${view ? `&see=${view}` : ''}`;

/**
 * What a sale opened from here gets: its back arrow goes to `/drawer?date=<drawerDay>`, so the
 * part it was opened from goes along with the day.
 */
export const saleState = (day: string, view: DrawerView) => ({ drawerDay: `${day}&see=${view}` });
