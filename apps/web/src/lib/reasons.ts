/**
 * The usual reasons for each change, one tap each (the owner's request of Dec 26, 2026: fewer
 * steps in every flow). The words are what the audit log and the Owner read, so each one says
 * what happened by itself. Any other reason can still be typed.
 */
export const REASONS = {
  void: ['Wrong item', 'Wrong quantity', 'Cancelled', 'Entered twice'],
  return: ['Defective', 'Wrong item', 'Changed mind', 'Expired'],
  correction: ['Wrong item', 'Wrong quantity', 'Wrong payment', 'Wrong discount'],
  stockInCorrection: ['Wrong quantity', 'Wrong cost', 'Wrong product', 'Entered twice'],
  productChange: ['Supplier raised', 'New price', 'Wrong details', 'No longer sold'],
  ownTimes: ['Forgot time in', 'Forgot time out', 'Phone problem'],
  times: ['Forgot time in', 'Forgot time out', 'Phone problem'],
  absent: ['No show', 'Sick', 'On leave'],
  rest: ['Day off', 'Swapped day off'],
  clear: ['By mistake'],
  overLimit: ['Pays on payday', 'Regular customer'],
  utangRefund: ['Customer asked'],
  openingDifference: ['Took change', 'Added change', 'Wrong last count'],
  reopenDrawer: ['Wrong count', 'Closed early', 'Missed a sale'],
  resolveUnsent: ['Entered by hand', 'Not needed'],
  cancelAdvance: ['Not given', 'Wrong amount', 'Entered twice'],
  reopenPayRun: ['Wrong days', 'Wrong rate', 'Missed advance'],
  undoPaid: ['By mistake'],
  rejected: ['See me first', 'Wrong details', 'Not allowed', 'Not now'],
} as const satisfies Record<string, readonly string[]>;

/** Goods returned for these reasons can't be sold again, so they never go back to stock. */
export const cannotResell = (reason: string) =>
  ['defective', 'expired'].includes(reason.trim().toLowerCase());
