import { fullPayment, useCustomers } from '@/features/credit/data';
import { ADJUSTMENT_LABELS, type AdjustmentType } from '@/features/stock/data';
import { CountDetails } from '@/features/stock/CountDetails';
import { toPlan, toShownSale } from '@/features/sales/correction';
import { CorrectionCompare, CorrectionMoney } from '@/features/sales/CorrectionCompare';
import { MoneyLine } from '@/features/sales/MoneyLine';
import { InfoRow } from '@/components/ui/info-list';
import { formatPeso } from '@/lib/money';
import { formatQty, qtyWithUnit, signedQty } from '@/lib/quantity';
import type { RequestContext } from './context';
import {
  overLimitRequest,
  refundRequest,
  returnRefund,
  voidRefund,
  type ApprovalRequest,
} from './data';
import { requestMoney } from './money';
import { RequestChanges } from './RequestChanges';

interface LineValue {
  product_id?: string;
  qty?: number;
  unit_cost?: number;
}

const lines = (value: unknown): LineValue[] => (Array.isArray(value) ? (value as LineValue[]) : []);

const HOW = { cash: 'cash', gcash: 'GCash', maya: 'Maya', credit: 'off the utang' } as const;

/** Answered: "Asked" (rejected, withdrawn) or "Paid back" (approved; the owner, Dec 6, 2026). */
function AnsweredMoney({
  request,
  amount,
  how,
}: {
  request: ApprovalRequest;
  amount: number;
  how: string;
}) {
  return (
    <InfoRow label={request.status === 'approved' ? 'Paid back' : 'Asked'}>
      {formatPeso(amount)} {how}
    </InfoRow>
  );
}

/** Waiting: the money that moves, the card's first and biggest thing. */
function Money({ request }: { request: ApprovalRequest }) {
  return (
    <div className="col-span-2 pb-[4px]">
      <CorrectionMoney moves={requestMoney(request)} />
    </div>
  );
}

/** CRED-02. While it waits: what the customer owes now, so the Owner decides on today's figure. */
function OverLimitRows({ request }: { request: ApprovalRequest }) {
  const pending = request.status === 'pending';
  const asked = overLimitRequest(request);
  const now = useCustomers(pending).data.find((each) => each.id === request.targetId);
  const balance = pending && now ? now.balance : asked.balance;
  const limit = pending && now ? now.creditLimit : asked.limit;
  const over = Math.round((balance + asked.amount - limit) * 100) / 100;
  const overText = over > 0 ? `${formatPeso(over)} over the limit` : 'within the limit now';
  return (
    <>
      {pending ? (
        <div className="col-span-2 pb-[4px]">
          <MoneyLine label="This sale" note={overText} value={formatPeso(asked.amount)} />
        </div>
      ) : (
        <InfoRow label="This sale">
          {formatPeso(asked.amount)}
          {over > 0 && `, ${overText}`}
        </InfoRow>
      )}
      {balance < 0 && <InfoRow label="Store owes">{formatPeso(-balance)}</InfoRow>}
      <InfoRow label={pending && now ? 'Owes now' : 'Owed then'}>
        {formatPeso(Math.max(balance, 0))} of the {formatPeso(limit)} limit
      </InfoRow>
    </>
  );
}

/**
 * What a request asks for, whatever its type: the money first, then rows of the aligned grid
 * (InfoList), the same rows in the same order for the same kind of request.
 */
export function RequestDetails({
  request,
  context,
  outdated,
}: {
  request: ApprovalRequest;
  context: RequestContext;
  outdated: boolean;
}) {
  const pending = request.status === 'pending';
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
      <div className="col-span-2 flex flex-col gap-[14px]">
        <CorrectionMoney moves={requestMoney(request)} />
        <CorrectionCompare before={toShownSale(request.before)} after={plan} />
      </div>
    );
  }

  if (request.type === 'credit_over_limit') {
    return <OverLimitRows request={request} />;
  }

  if (request.type === 'credit_refund') {
    const { amount, method } = refundRequest(request);
    const given = fullPayment(amount, method);
    return (
      <>
        {request.status === 'pending' ? (
          <Money request={request} />
        ) : (
          <AnsweredMoney request={request} amount={given} how={HOW[method]} />
        )}
        {/* Cash is given in whole pesos, so it can differ from what is owed. */}
        {given !== amount && <InfoRow label="Store owes">{formatPeso(amount)}</InfoRow>}
      </>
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
    return (
      <>
        {timeIn && (
          <InfoRow label="Time in">
            {recorded(day.in)} → <b>{timeIn}</b>
          </InfoRow>
        )}
        {timeOut && (
          <InfoRow label="Time out">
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
        {pending && <Money request={request} />}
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
        {!pending && (
          <AnsweredMoney
            request={request}
            amount={ret.method === 'cash' ? (ret.cashRefund ?? ret.refund) : ret.refund}
            how={HOW[ret.method]}
          />
        )}
      </>
    );
  }

  if (request.type === 'sale_void') {
    const { cash, ewallet, credit } = voidRefund(request);
    const total = Number(request.after.total ?? 0);
    return (
      <>
        {pending && <Money request={request} />}
        {/* The sale's total only when it isn't the amount already said. */}
        {!(pending && [cash, ewallet, credit].includes(total)) && (
          <InfoRow label="Sale">{formatPeso(total)}</InfoRow>
        )}
        <InfoRow label="Stock">
          {pending || request.status === 'approved' ? 'Back to stock' : 'No change'}
        </InfoRow>
        {!pending && (
          <>
            {cash > 0 && <AnsweredMoney request={request} amount={cash} how={HOW.cash} />}
            {ewallet > 0 && <AnsweredMoney request={request} amount={ewallet} how="GCash/Maya" />}
            {credit > 0 && <AnsweredMoney request={request} amount={credit} how={HOW.credit} />}
          </>
        )}
      </>
    );
  }

  if (request.type === 'stock_adjustment') {
    const product = context.productById.get(request.productId);
    const qty = Number(request.after.qty);
    const type = String(request.after.type) as AdjustmentType;
    return (
      <>
        <InfoRow label={ADJUSTMENT_LABELS[type] ?? type}>
          <b className={qty < 0 ? 'text-danger-fg' : 'text-accent-2-800'}>
            {signedQty(qty)} {product?.unit}
          </b>
        </InfoRow>
        <InfoRow label="In stock">{product ? formatQty(product.stockQty) : '—'} now</InfoRow>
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

  // Only what changes: the supplier, the reference, and each product with another quantity or cost.
  const changes: { key: string; label: string; was: string; now: string }[] = [];
  if (!deleting && request.before.supplier_id !== request.after.supplier_id) {
    changes.push({
      key: 'supplier',
      label: 'Supplier',
      was: supplierName(request.before.supplier_id),
      now: supplierName(request.after.supplier_id),
    });
  }
  if (!deleting && (request.before.reference ?? null) !== (request.after.reference ?? null)) {
    changes.push({
      key: 'reference',
      label: 'Reference',
      was: String(request.before.reference ?? '—'),
      now: String(request.after.reference ?? '—'),
    });
  }
  for (const line of before) {
    const product = context.productById.get(line.product_id ?? '');
    const id = String(line.product_id);
    const label = product?.name ?? 'Product';
    const count = (qty: unknown) =>
      product ? qtyWithUnit(Number(qty), product.unit) : formatQty(Number(qty));
    const wanted = deleting ? undefined : after.get(line.product_id);
    if (!wanted || wanted.qty === 0) {
      changes.push({
        key: id,
        label,
        was: `${count(line.qty)} @ ${formatPeso(Number(line.unit_cost))}`,
        now: 'removed',
      });
      continue;
    }
    if (wanted.qty !== line.qty) {
      changes.push({ key: id, label, was: count(line.qty), now: count(wanted.qty) });
    }
    if (wanted.unit_cost !== line.unit_cost) {
      changes.push({
        key: `${id}-cost`,
        label: `${label}, cost each`,
        was: formatPeso(Number(line.unit_cost)),
        now: formatPeso(Number(wanted.unit_cost)),
      });
    }
  }

  return (
    <div className="col-span-2 flex flex-col">
      {deleting && (
        <p className="m-0 pb-[4px] font-semibold text-danger-fg">Its stock comes back out.</p>
      )}
      <ul aria-label="What changes" className="m-0 flex list-none flex-col p-0">
        {changes.map(({ key, label, was, now }) => (
          <li
            key={key}
            className="flex justify-between gap-[16px] border-b border-divider py-[9px] first:pt-0"
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
            <span className="max-w-[62%] flex-none text-right [overflow-wrap:anywhere]">
              <span className="text-neutral-700">{was}</span>
              <span aria-hidden className="text-neutral-700">
                {' → '}
              </span>
              <span className="sr-only">to</span>
              <b>{now}</b>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
