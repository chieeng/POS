/**
 * The usual reasons for each change, one tap each (the owner's request of Dec 26, 2026: fewer
 * steps in every flow). The words are what the audit log and the Owner read, so each one says
 * what happened by itself. Any other reason can still be typed.
 */
export const REASONS = {
  void: ['Wrong item', 'Wrong quantity', 'Customer cancelled', 'Entered twice'],
  return: ['Defective', 'Wrong item', 'Changed their mind', 'Expired'],
  correction: ['Wrong item', 'Wrong quantity', 'Wrong payment', 'Wrong discount'],
  stockInCorrection: ['Wrong quantity', 'Wrong cost', 'Wrong product', 'Entered twice'],
  productChange: ['Supplier raised the price', 'New price', 'Wrong details', 'No longer sold'],
  ownTimes: ['Forgot to clock in', 'Forgot to clock out', 'Phone problem'],
  times: ['Forgot to clock in', 'Forgot to clock out', 'Phone problem'],
  absent: ['No show', 'Sick', 'On leave'],
  rest: ['Day off', 'Swapped day off'],
  clear: ['Marked by mistake'],
  overLimit: ['Pays on payday', 'Regular customer'],
  utangRefund: ['Customer asked for it'],
  openingDifference: ['Change taken out', 'Change added', 'Last count was wrong'],
  reopenDrawer: ['Counted wrong', 'Closed too early', 'Missed a sale'],
  resolveUnsent: ['Entered by hand', 'Not needed'],
  cancelAdvance: ['Not given', 'Wrong amount', 'Entered twice'],
  reopenPayRun: ['Wrong attendance', 'Wrong rate', 'Missed an advance'],
  undoPaid: ['Marked by mistake'],
  rejected: ['See me first', 'Wrong details', 'Not allowed'],
} as const satisfies Record<string, readonly string[]>;

/** Goods returned for these reasons can't be sold again, so they never go back to stock. */
export const cannotResell = (reason: string) =>
  ['defective', 'expired'].includes(reason.trim().toLowerCase());
