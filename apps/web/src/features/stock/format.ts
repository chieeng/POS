import type { StockReceipt } from './data';

/** "Dec 14, 7:10 AM"; the year only when it is not this year. */
export const formatWhen = (when: Date, today = new Date()) =>
  when.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: when.getFullYear() === today.getFullYear() ? undefined : 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** What a stock-in cost: the sum of quantity x unit cost over its lines. */
export const receiptTotal = (receipt: StockReceipt) =>
  receipt.lines.reduce((sum, line) => sum + line.qty * line.unitCost, 0);
