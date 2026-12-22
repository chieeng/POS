import { describe, expect, it } from 'vitest';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import { personDays, toDayRow, totalsFor, type Person } from '@/features/attendance/report';
import type { CartLine } from './cart';
import { cartSummary, priceCart } from './pricing';
import { saleTotals } from './totals';

/**
 * Money flows on the device, start to finish (the owner's request of Nov 29, 2026): the same
 * cart as supabase/tests/390_money_flows.sql, so the cart, the Pay screen and the server always
 * agree. SRS POS-03, POS-04, ATT-06, PAY-02 (P6).
 */

const CHIPS = { id: 'chips', unit: 'pack', sellPrice: 45, categoryId: 'grocery' };
const COFFEE = { id: 'coffee', unit: 'sachet', sellPrice: 14, categoryId: 'grocery' };
const RICE = { id: 'rice', unit: 'kg', sellPrice: 90.5, categoryId: 'grocery' };
const byId = new Map([CHIPS, COFFEE, RICE].map((product) => [product.id, product]));

const DEAL: DealRule = {
  id: 'deal-2-for-80',
  name: 'Chips 2 for 80',
  kind: 'quantity',
  price: 80,
  setSize: 2,
  productIds: ['chips'],
  qtys: [],
  active: true,
};
const SUKI: DiscountRule = {
  id: 'suki-10',
  name: 'Suki 10%',
  kind: 'percent',
  value: 10,
  appliesTo: 'products',
  categoryIds: [],
  productIds: ['coffee'],
  active: true,
};

const CART: CartLine[] = [
  { productId: 'chips', qty: 2, dealId: DEAL.id },
  { productId: 'coffee', qty: 1, discountId: SUKI.id },
  { productId: 'rice', qty: 0.4 },
];

describe('a cart with a deal, a preset discount and cash rounding (POS-03, POS-04)', () => {
  const pricing = priceCart(CART, byId, [SUKI], [DEAL]);

  it('prices each line and shows Deals and Discount apart', () => {
    expect(pricing.perLine.get('chips')).toMatchObject({ kind: 'deal', amount: 10 });
    expect(pricing.perLine.get('coffee')).toMatchObject({ kind: 'preset', amount: 1.4 });
    expect(pricing.perLine.has('rice')).toBe(false);
    expect(cartSummary(pricing, true)).toEqual({
      dealsCents: 1000,
      presetCents: 140,
      totalCents: 12880, // ₱140.20 - ₱11.40
      cashRoundingCents: 20, // ₱128.80 rounds to ₱129.00 in cash
    });
  });

  it('charges ₱129.00 cash and gives ₱21.00 change from ₱150', () => {
    const lines = CART.map((line) => {
      const product = byId.get(line.productId)!;
      return {
        qty: line.qty,
        unitPrice: product.sellPrice,
        discount: pricing.perLine.get(line.productId)?.amount ?? 0,
      };
    });
    expect(saleTotals(lines, [{ method: 'cash', amount: 150 }], true)).toMatchObject({
      subtotal: 140.2,
      discountTotal: 11.4,
      cashDue: 129,
      rounding: 0.2,
      total: 129,
      change: 21,
      problem: null,
    });
  });

  it('keeps GCash exact: no rounding', () => {
    const lines = [{ qty: 0.4, unitPrice: 90.5 }];
    expect(saleTotals(lines, [{ method: 'gcash', amount: 36.2 }], true)).toMatchObject({
      total: 36.2,
      rounding: 0,
      change: 0,
      problem: null,
    });
  });

  it('refuses too little cash: nothing to record', () => {
    const lines = [{ qty: 1, unitPrice: 14 }];
    expect(saleTotals(lines, [{ method: 'cash', amount: 10 }], true).problem).toBe('cash_short');
  });
});

describe('late deductions over a period (ATT-06, PAY-02 / P6)', () => {
  const TODAY = '2026-11-29';
  const person: Person = {
    id: 'five',
    name: 'Test Special 5',
    active: true,
    restWeekday: null,
    since: '2026-11-01',
  };
  // The owner's Nov 29 check: three late days under "None" and one under a flat ₱50: 875 min
  // late in all, ₱50 deducted.
  const day = (date: string, late: number, rule: 'none' | 'flat', out: string | null) =>
    toDayRow({
      id: `${date}-five`,
      user_id: 'five',
      user_name: 'Test Special 5',
      work_date: date,
      kind: 'worked',
      in_at: `${date}T09:00:00+08:00`,
      out_at: out ? `${date}T${out}:00+08:00` : null,
      late_minutes: late,
      day_type: out ? 'whole' : null,
      day_credit: out ? 1 : null,
      flags: [],
      rules: { lateRule: rule, lateFlat: 50 },
    });
  const rows = [
    day('2026-11-19', 200, 'none', '18:00'),
    day('2026-11-23', 209, 'none', '19:38'),
    day('2026-11-27', 200, 'none', '18:00'),
    day(TODAY, 266, 'flat', '17:31'),
  ];
  const days = personDays(
    [person],
    rows,
    { from: '2026-11-15', to: TODAY },
    TODAY,
    new Map([['five', '2026-11-19']]),
  );

  it('adds the minutes of every closed day, and deducts only under a flat rule', () => {
    expect(totalsFor(person, days)).toMatchObject({
      lateCount: 4,
      lateMinutes: 875,
      openLateMinutes: 0,
      flatDeductions: 50,
      minutesToPrice: 0,
    });
  });

  it('never deducts for a day that is still open', () => {
    const open = [...rows.slice(0, 3), day(TODAY, 266, 'flat', null)];
    const openDays = personDays(
      [person],
      open,
      { from: '2026-11-15', to: TODAY },
      TODAY,
      new Map([['five', '2026-11-19']]),
    );
    expect(totalsFor(person, openDays)).toMatchObject({
      lateMinutes: 609,
      openLateMinutes: 266,
      flatDeductions: 0,
    });
  });
});
