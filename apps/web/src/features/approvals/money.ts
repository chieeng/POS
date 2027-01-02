import { fullPayment } from '@/features/credit/data';
import { moneyMoves, toPlan, type MoneyMove } from '@/features/sales/correction';
import { formatPeso } from '@/lib/money';
import { refundRequest, returnRefund, voidRefund, type ApprovalRequest } from './data';

const METHODS = { cash: 'cash', gcash: 'GCash', maya: 'Maya' } as const;

const cashBack = (amount: number): MoneyMove => ({
  label: 'Cash back',
  note: 'from today’s drawer',
  value: formatPeso(amount),
});
const sentBack = (amount: number, how: string): MoneyMove => ({
  label: 'Send back',
  note: `by ${how}, by the Admin`,
  value: formatPeso(amount),
});
const offUtang = (amount: number, who: string): MoneyMove => ({
  label: 'Off the utang',
  note: `${who} owes less; no cash moves`,
  value: `−${formatPeso(amount)}`,
});

/**
 * The money that moves when a waiting request is approved, one line for each way: the first
 * thing on its card and in the Approve pop-up, in the same words. Empty when none moves.
 */
export function requestMoney(request: ApprovalRequest): MoneyMove[] {
  if (request.type === 'sale_void') {
    const { cash, ewallet, credit, customer } = voidRefund(request);
    return [
      ...(cash > 0 ? [cashBack(cash)] : []),
      ...(ewallet > 0 ? [sentBack(ewallet, 'GCash/Maya')] : []),
      ...(credit > 0 ? [offUtang(credit, customer)] : []),
    ];
  }
  if (request.type === 'sale_return') {
    const { method, refund, cashRefund } = returnRefund(request);
    if (method === 'cash') return [cashBack(cashRefund ?? refund)];
    return [
      method === 'credit' ? offUtang(refund, 'the customer') : sentBack(refund, METHODS[method]),
    ];
  }
  if (request.type === 'credit_refund') {
    const { customer, amount, method } = refundRequest(request);
    return [
      {
        label: method === 'cash' ? 'Cash back' : 'Send back',
        note:
          method === 'cash'
            ? `to ${customer}, from today’s drawer`
            : `to ${customer}, by ${METHODS[method]}`,
        value: formatPeso(fullPayment(amount, method)),
      },
    ];
  }
  if (request.type === 'sale_correction') {
    return moneyMoves(toPlan(request.after), request.after.methodFixed === true);
  }
  return [];
}
