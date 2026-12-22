import { useCustomers } from '@/features/credit/data';
import { ADJUSTMENT_LABELS, type AdjustmentType } from '@/features/stock/data';
import { CountDetails } from '@/features/stock/CountDetails';
import { moneyMoves, toPlan, toShownSale } from '@/features/sales/correction';
import { CorrectionCompare, CorrectionMoney } from '@/features/sales/CorrectionCompare';
import { InfoRow } from '@/components/ui/info-list';
import { formatPeso } from '@/lib/money';
import { formatQty, signedQty } from '@/lib/quantity';
import type { RequestContext } from './context';
import {
  overLimitRequest,
  refundRequest,
  returnRefund,
  voidRefund,
  type ApprovalRequest,
} from './data';
import { RequestChanges } from './RequestChanges';

interface LineValue {
  product_id?: string;
  qty?: number;
  unit_cost?: number;
}

const lines = (value: unknown): LineValue[] => (Array.isArray(value) ? (value as LineValue[]) : []);

const METHODS = { cash: 'cash', gcash: 'GCash', maya: 'Maya', credit: 'off the utang' } as const;

/**
 * The money row of a void or return. Waiting: the amount is the card's big number, with where
 * it comes from under it. Answered: "Asked" (pending, rejected, withdrawn) or "Paid back"
 * (approved), never "from today's drawer" when nothing was paid (the owner, Dec 6, 2026).
 */
function MoneyRow({
  request,
  amount,
  method,
}: {
  request: ApprovalRequest;
  amount: number;
  method: keyof typeof METHODS;
}) {
  if (method === 'credit') {
    return (
      <InfoRow
        label="Utang"
        big={request.status === 'pending'}
        note={
          request.status === 'approved'
            ? 'taken off what the customer owes'
            : 'off what the customer owes; no cash moves'
        }
      >
        −{formatPeso(amount)}
      </InfoRow>
    );
  }
  if (request.status === 'pending') {
    return method === 'cash' ? (
      <InfoRow label="Cash back" big note="from today’s drawer">
        {formatPeso(amount)}
      </InfoRow>
    ) : (
      <InfoRow label="Refund" big note={`${METHODS[method]}, sent back by the Owner`}>
        {formatPeso(amount)}
      </InfoRow>
    );
  }
  return (
    <InfoRow label={request.status === 'approved' ? 'Paid back' : 'Asked'}>
      {formatPeso(amount)} {METHODS[method]}
    </InfoRow>
  );
}

/**
 * What a request asks for, whatever its type, as rows of the aligned grid (InfoList): the
 * same rows in the same order for the same kind of request.
 */
/** CRED-02. While it waits: what the customer owes now, so the Owner decides on today's figure. */
function OverLimitRows({ request }: { request: ApprovalRequest }) {
  const pending = request.status === 'pending';
  const asked = overLimitRequest(request);
  const now = useCustomers(pending).data.find((each) => each.id === request.targetId);
  const balance = pending && now ? now.balance : asked.balance;
  const limit = pending && now ? now.creditLimit : asked.limit;
  const over = Math.round((balance + asked.amount - limit) * 100) / 100;
  return (
    <>
      <InfoRow
        label="This sale"
        big={pending}
        note={over > 0 ? `${formatPeso(over)} over the limit` : 'within the limit now'}
      >
        {formatPeso(asked.amount)}
      </InfoRow>
      <InfoRow label="Owed" note={pending && now ? undefined : 'when they asked'}>
        {formatPeso(balance)} of the {formatPeso(limit)} limit
      </InfoRow>
    </>
  );
}

export function RequestDetails({
  request,
  context,
  outdated,
}: {
  request: ApprovalRequest;
  context: RequestContext;
  outdated: boolean;
}) {
  if (request.type === 'product_edit') {
    return (
      <RequestChanges
        request={request}
        product={context.productById.get(request.productId)}
        categories={context.categories}
        outdated={outdated}
      />
    );
  }

  if (request.type === 'stock_count') {
    return <CountDetails countId={request.targetId} total={Number(request.after.products ?? 0)} />;
  }

  if (request.type === 'sale_correction') {
    const plan = toPlan(request.after);
    return (
      <div className="col-span-2 flex flex-col gap-[10px]">
        <CorrectionCompare before={toShownSale(request.before)} after={plan} />
        <CorrectionMoney moves={moneyMoves(plan, request.after.methodFixed === true)} />
      </div>
    );
  }

  if (request.type === 'credit_over_limit') {
    return <OverLimitRows request={request} />;
  }

  if (request.type === 'credit_refund') {
    const refund = refundRequest(request);
    return (
      <InfoRow
        label="Give back"
        big={request.status === 'pending'}
        note={
          refund.method === 'cash'
            ? 'in cash, from today’s drawer'
            : `by ${refund.method === 'gcash' ? 'GCash' : 'Maya'}, not from the drawer`
        }
      >
        {formatPeso(refund.amount)}
      </InfoRow>
    );
  }

  if (request.type === 'attendance_fix') {
    const day = (request.before.day ?? {}) as Record<string, unknown>;
    const recorded = (value: unknown) =>
      typeof value === 'string'
        ? new Date(value).toLocaleTimeString('en-PH', {
            hour: 'numeric',
            minute: '2-digit',
            timeZone: 'Asia/Manila',
          })
        : 'none';
    const asked = (value: unknown) => {
      if (typeof value !== 'string' || value === '') return null;
      const [h, m] = value.split(':').map(Number);
      return `${h! % 12 || 12}:${String(m).padStart(2, '0')} ${h! < 12 ? 'AM' : 'PM'}`;
    };
    const timeIn = asked(request.after.in);
    const timeOut = asked(request.after.out);
    const note = 'Late, early and overtime are worked out again.';
    return (
      <>
        {timeIn && (
          <InfoRow label="Time in" note={timeOut ? undefined : note}>
            {recorded(day.in)} → <b>{timeIn}</b>
          </InfoRow>
        )}
        {timeOut && (
          <InfoRow label="Time out" note={note}>
            {recorded(day.out)} → <b>{timeOut}</b>
          </InfoRow>
        )}
      </>
    );
  }

  if (request.type === 'sale_return') {
    const ret = returnRefund(request);
    const unit = (item: (typeof ret.items)[number]) =>
      item.unit === 'kg' || item.unit === 'L' ? ` ${item.unit}` : '';
    const conditions = new Set(ret.items.map((item) => item.condition === 'damaged'));
    const stockText = (damaged: boolean) => (damaged ? 'Damaged' : 'Back to stock');
    return (
      <>
        <InfoRow
          label={ret.items.length > 1 ? 'Items' : 'Item'}
          note={
            ret.late || ret.defective
              ? ret.late
                ? 'Past the return window · defective'
                : 'Defective'
              : undefined
          }
        >
          {ret.items.map((item, index) => (
            <span key={index} className="block">
              {String(item.name ?? '')} × {formatQty(Number(item.qty ?? 0))}
              {unit(item)}
              {ret.items.length > 1 && (
                <span className="text-neutral-700"> · {formatPeso(Number(item.refund ?? 0))}</span>
              )}
            </span>
          ))}
        </InfoRow>
        <InfoRow label="Stock">
          {conditions.size <= 1
            ? stockText(conditions.has(true))
            : ret.items.map((item, index) => (
                <span key={index} className="block">
                  {String(item.name ?? '')}: {stockText(item.condition === 'damaged').toLowerCase()}
                </span>
              ))}
        </InfoRow>
        <MoneyRow
          request={request}
          amount={ret.method === 'cash' ? (ret.cashRefund ?? ret.refund) : ret.refund}
          method={ret.method}
        />
      </>
    );
  }

  if (request.type === 'sale_void') {
    const { cash, ewallet, credit } = voidRefund(request);
    return (
      <>
        <InfoRow label="Sale">
          {formatPeso(Number(request.after.total ?? 0))} · every item back to stock
        </InfoRow>
        {cash > 0 && <MoneyRow request={request} amount={cash} method="cash" />}
        {ewallet > 0 &&
          (request.status === 'pending' ? (
            <InfoRow label="Refund" big={cash === 0} note="GCash/Maya, sent back by the Owner">
              {formatPeso(ewallet)}
            </InfoRow>
          ) : (
            <InfoRow label={request.status === 'approved' ? 'Paid back' : 'Asked'}>
              {formatPeso(ewallet)} GCash/Maya
            </InfoRow>
          ))}
        {credit > 0 && <MoneyRow request={request} amount={credit} method="credit" />}
      </>
    );
  }

  if (request.type === 'stock_adjustment') {
    const product = context.productById.get(request.productId);
    const qty = Number(request.after.qty);
    const type = String(request.after.type) as AdjustmentType;
    return (
      <>
        <InfoRow label="Change">
          <b>{ADJUSTMENT_LABELS[type] ?? type}</b>:{' '}
          <b className={qty < 0 ? 'text-danger-fg' : 'text-accent-2-800'}>
            {signedQty(qty)} {product?.unit}
          </b>
        </InfoRow>
        <InfoRow label="Stock">now {product ? formatQty(product.stockQty) : '—'} in stock</InfoRow>
      </>
    );
  }

  // A stock-in correction or deletion: the lines as recorded and as requested.
  const before = lines(request.before.lines);
  const after = new Map(lines(request.after.lines).map((line) => [line.product_id, line]));
  const supplierName = (id: unknown) =>
    typeof id === 'string'
      ? (context.suppliers.find((supplier) => supplier.id === id)?.name ?? '—')
      : '—';
  const deleting = request.after.delete === true;

  return (
    <div className="col-span-2 flex flex-col gap-[8px] text-[14px]">
      {deleting && (
        <p className="text-[15px] font-semibold text-danger-fg">
          Delete this stock-in: every quantity on it comes back out of stock.
        </p>
      )}
      {!deleting && request.before.supplier_id !== request.after.supplier_id && (
        <p>
          <span className="text-neutral-700">Supplier: </span>
          {supplierName(request.before.supplier_id)} →{' '}
          <b>{supplierName(request.after.supplier_id)}</b>
        </p>
      )}
      {!deleting && (request.before.reference ?? null) !== (request.after.reference ?? null) && (
        <p>
          <span className="text-neutral-700">Reference: </span>
          {String(request.before.reference ?? '—')} →{' '}
          <b>{String(request.after.reference ?? '—')}</b>
        </p>
      )}
      <table className="w-full border-collapse text-left">
        <thead>
          <tr className="text-[12px] text-neutral-700">
            <th scope="col" className="py-[4px] pr-[10px] font-semibold">
              Product
            </th>
            <th scope="col" className="py-[4px] pr-[10px] font-semibold">
              Recorded
            </th>
            <th scope="col" className="py-[4px] font-semibold">
              Requested
            </th>
          </tr>
        </thead>
        <tbody>
          {before.map((line) => {
            const product = context.productById.get(line.product_id ?? '');
            const wanted = deleting
              ? { qty: 0, unit_cost: line.unit_cost }
              : after.get(line.product_id);
            const changed = wanted?.qty !== line.qty || wanted?.unit_cost !== line.unit_cost;
            // "10 pc @ ₱30.00", "1.25 kg @ ₱120.00".
            const lineText = (qty: unknown, cost: unknown) =>
              `${formatQty(Number(qty))}${product ? ` ${product.unit}` : ''} @ ${formatPeso(Number(cost))}`;
            return (
              <tr key={line.product_id} className="border-t border-text/8 align-top">
                <th scope="row" className="py-[6px] pr-[10px] font-normal">
                  {product?.name ?? 'Product'}
                </th>
                <td className="py-[6px] pr-[10px]">{lineText(line.qty, line.unit_cost)}</td>
                <td className={changed ? 'py-[6px] font-semibold' : 'py-[6px] text-neutral-700'}>
                  {wanted?.qty === 0 ? 'removed' : lineText(wanted?.qty, wanted?.unit_cost)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
