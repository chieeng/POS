/**
 * The parts built early behind Owner switches (the owner's decision of Nov 29, 2026). Each is
 * OFF until the Owner turns it on in Settings > Features; with it off the app looks and
 * behaves exactly as before. The server keeps the same list (private.feature_keys).
 */
export const FEATURE_KEYS = [
  'ownClockIn',
  'heldSales',
  'reports',
  'physicalCount',
  'saleCorrections',
  'credit',
  'payroll',
] as const;

export type FeatureKey = (typeof FEATURE_KEYS)[number];

export const FEATURES: Record<FeatureKey, { label: string; detail: string; srs: string }> = {
  ownClockIn: {
    label: 'Own clock-in times',
    detail: 'A different start for one person',
    srs: 'ATT-08',
  },
  heldSales: {
    label: 'Held sales',
    detail: 'Pause a sale, finish it later',
    srs: 'POS-05',
  },
  reports: {
    label: 'Reports',
    detail: 'Sales, profit, best sellers',
    srs: 'REP-01 to REP-06',
  },
  physicalCount: {
    label: 'Physical count',
    detail: 'Staff count, you approve',
    srs: 'INV-07',
  },
  saleCorrections: {
    label: 'Sale corrections',
    detail: 'Staff ask, you approve',
    srs: 'POS-11, POS-12',
  },
  credit: {
    label: 'Utang (credit)',
    detail: 'Buy now, pay later',
    srs: 'CRED-01 to CRED-05',
  },
  payroll: {
    label: 'Payroll',
    detail: 'Pay runs and payslips',
    srs: 'PAY-01 to PAY-09',
  },
};

/** The branch row's `features` as the app reads it: only `true` turns a part on. */
export function toFeatures(value: unknown): Partial<Record<FeatureKey, boolean>> {
  const out: Partial<Record<FeatureKey, boolean>> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const key of FEATURE_KEYS) {
    if ((value as Record<string, unknown>)[key] === true) out[key] = true;
  }
  return out;
}
