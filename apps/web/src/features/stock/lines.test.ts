import { expect, test } from 'vitest';
import type { StockReceipt } from './data';
import { lastUnitCost } from './lines';

const receipt = (id: string, day: number, unitCost: number, more: Partial<StockReceipt> = {}) =>
  ({
    id,
    createdAt: new Date(2026, 11, day),
    correctsReceiptId: null,
    isDeletion: false,
    lines: [{ lineNo: 1, productId: 'chips', qty: 5, unitCost }],
    ...more,
  }) as StockReceipt;

test('the last cost comes from the newest stock-in that still counts', () => {
  const old = receipt('a', 1, 10);
  const newer = receipt('b', 5, 12);
  expect(lastUnitCost([old, newer], 'chips')).toBe(12);
  expect(lastUnitCost([old, newer], 'soda')).toBeNull();
  // Corrected: the correction's cost, not the wrong one.
  const fixed = receipt('c', 6, 11, { correctsReceiptId: 'b' });
  expect(lastUnitCost([old, newer, fixed], 'chips')).toBe(11);
  // Deleted: back to the one before it.
  const gone = receipt('d', 7, 12, { correctsReceiptId: 'b', isDeletion: true });
  expect(lastUnitCost([old, newer, gone], 'chips')).toBe(10);
});
