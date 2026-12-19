import type { Product } from '@/features/catalog/data';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import { getDeviceTag } from '@/lib/device';
import { formatPeso } from '@/lib/money';
import { supabase } from '@/lib/supabase';
import type { CartLine } from './cart';
import { METHOD_LABELS, type PayMethod, type SaleDetail } from './history';
import { priceCart, type LinePrice, type Pricing } from './pricing';

/**
 * POS-11: correcting a sale that was entered wrong. The phone edits the lines; the server works
 * out the new total and the money to collect or give back (plan_correction), so no amount shown
 * here is the phone's own guess. Original lines keep their price, added ones take today's.
 */
export interface EditLine extends CartLine {
  /** The original line, or none for a product added now. */
  lineNo?: number;
  name: string;
  unit: string;
  price: number;
}

type SaleLines = Pick<SaleDetail, 'lines'>;

export const editLines = (sale: SaleLines): EditLine[] =>
  sale.lines.map((line) => ({
    productId: line.productId,
    lineNo: line.lineNo,
    name: line.name,
    unit: line.unit,
    price: line.unitPrice,
    qty: line.qty,
    ...(line.discountId ? { discountId: line.discountId } : {}),
    ...(line.dealId ? { dealId: line.dealId } : {}),
  }));

const same = (sale: SaleLines, line: EditLine) => {
  const was = sale.lines.find((each) => each.lineNo === line.lineNo);
  return was !== undefined &&
    was.qty === line.qty &&
    (was.discountId ?? null) === (line.discountId ?? null) &&
    (was.dealId ?? null) === (line.dealId ?? null)
    ? was
    : null;
};

/**
 * What each line takes off now. A discount or deal nobody touched stays as it was given, even if
 * the Owner changed or switched it off since; everything else is worked out again like a cart.
 */
export function priceEdit(
  sale: SaleLines,
  lines: EditLine[],
  products: Map<string, Pick<Product, 'categoryId'>>,
  discounts: DiscountRule[],
  deals: DealRule[],
): Pricing {
  const dealKept = (dealId: string) =>
    sale.lines.filter((line) => line.dealId === dealId).length ===
      lines.filter((line) => line.dealId === dealId).length &&
    lines.every((line) => line.dealId !== dealId || same(sale, line));
  const kept = new Map<string, LinePrice>();
  for (const line of lines) {
    const was = same(sale, line);
    if (!was || (!line.discountId && !line.dealId)) continue;
    if (line.dealId && !dealKept(line.dealId)) continue;
    kept.set(line.productId, {
      kind: line.dealId ? 'deal' : 'preset',
      id: (line.dealId ?? line.discountId)!,
      name: was.discountName ?? '',
      amount: was.discount,
    });
  }
  const byId = new Map(
    lines.map((line) => [
      line.productId,
      {
        id: line.productId,
        unit: line.unit,
        sellPrice: line.price,
        categoryId: products.get(line.productId)?.categoryId ?? null,
      },
    ]),
  );
  const pricing = priceCart(
    lines.map((line) =>
      kept.has(line.productId) ? { productId: line.productId, qty: line.qty } : line,
    ),
    byId,
    discounts,
    deals.filter((deal) => ![...kept.values()].some((price) => price.id === deal.id)),
  );
  for (const [productId, price] of kept) {
    pricing.perLine.set(productId, price);
    pricing.discountCents += Math.round(price.amount * 100);
  }
  return {
    ...pricing,
    // A deal over a line that keeps its own discount can't be added on top.
    offers: pricing.offers.filter(
      ({ rule }) => ![...kept.keys()].some((productId) => rule.productIds.includes(productId)),
    ),
  };
}

export interface PayChoice {
  method: PayMethod;
  reference?: string;
  accountId?: string | null;
}

/** What the server is asked to work out. `paid`: the whole sale was really paid this way. */
export function toChange(
  lines: EditLine[],
  pricing: Pricing,
  money: { paid: PayChoice } | { difference: PayChoice },
  total?: number,
) {
  return {
    lines: lines.map((line) => {
      const off = pricing.perLine.get(line.productId);
      return {
        ...(line.lineNo === undefined ? { productId: line.productId } : { lineNo: line.lineNo }),
        qty: line.qty,
        ...(off
          ? {
              [off.kind === 'deal' ? 'dealId' : 'discountId']: off.id,
              discount: off.amount,
            }
          : {}),
      };
    }),
    ...money,
    ...(total === undefined ? {} : { total }),
  };
}

export type Change = ReturnType<typeof toChange>;

export interface ShownSale {
  total: number;
  discountTotal: number;
  lines: {
    name: string;
    unit: string;
    qty: number;
    unitPrice: number;
    discount: number;
    discountName: string | null;
    lineTotal: number;
  }[];
  payments: { method: PayMethod; amount: number; reference: string | null }[];
}

export interface CorrectionPlan extends ShownSale {
  /** Into today's drawer (+) or out of it (−). */
  cashChange: number;
  ewallet: { method: 'gcash' | 'maya'; amount: number; reference: string | null }[];
  /** GCash/Maya the Owner sends back outside the app. */
  ewalletBack: number;
}

type Json = Record<string, unknown>;
const rows = (value: unknown) => (Array.isArray(value) ? (value as Json[]) : []);

export const toShownSale = (raw: Json): ShownSale => ({
  total: Number(raw.total ?? 0),
  discountTotal: Number(raw.discountTotal ?? 0),
  lines: rows(raw.lines).map((line) => ({
    name: String(line.name ?? ''),
    unit: String(line.unit ?? ''),
    qty: Number(line.qty ?? 0),
    unitPrice: Number(line.unitPrice ?? 0),
    discount: Number(line.discount ?? 0),
    discountName: typeof line.discountName === 'string' ? line.discountName : null,
    lineTotal: Number(line.lineTotal ?? 0),
  })),
  payments: rows(raw.payments).map((payment) => ({
    method: (payment.method ?? 'cash') as PayMethod,
    amount: Number(payment.amount ?? 0),
    reference: typeof payment.reference === 'string' ? payment.reference : null,
  })),
});

export const toPlan = (raw: Json): CorrectionPlan => ({
  ...toShownSale(raw),
  cashChange: Number(raw.cashChange ?? 0),
  ewallet: rows(raw.ewallet).map((each) => ({
    method: each.method === 'maya' ? ('maya' as const) : ('gcash' as const),
    amount: Number(each.amount ?? 0),
    reference: typeof each.reference === 'string' ? each.reference : null,
  })),
  ewalletBack: Number(raw.ewalletBack ?? 0),
});

export interface MoneyMove {
  label: string;
  value: string;
  note: string;
}

const signed = (amount: number) => `${amount < 0 ? '−' : '+'}${formatPeso(Math.abs(amount))}`;

/**
 * The money of a correction, in words staff can act on. When only the way it was paid was wrong
 * (`methodFixed`), nobody hands anything over: the records move.
 */
export function moneyMoves(
  plan: Pick<CorrectionPlan, 'cashChange' | 'ewallet' | 'ewalletBack'>,
  methodFixed: boolean,
): MoneyMove[] {
  const moves: MoneyMove[] = [];
  if (methodFixed) {
    if (plan.cashChange !== 0) {
      moves.push({
        label: 'Drawer',
        value: signed(plan.cashChange),
        note: 'today’s expected cash',
      });
    }
    for (const { method, amount, reference } of plan.ewallet) {
      moves.push({
        label: METHOD_LABELS[method],
        value: signed(amount),
        note: reference ? `ref ${reference}` : 'was not paid this way',
      });
    }
    return moves;
  }
  if (plan.cashChange > 0) {
    moves.push({
      label: 'Collect',
      value: formatPeso(plan.cashChange),
      note: 'cash, into today’s drawer',
    });
  }
  if (plan.cashChange < 0) {
    moves.push({
      label: 'Cash back',
      value: formatPeso(-plan.cashChange),
      note: 'from today’s drawer',
    });
  }
  for (const { method, amount, reference } of plan.ewallet) {
    moves.push(
      amount > 0
        ? {
            label: 'Collect',
            value: formatPeso(amount),
            note: `${METHOD_LABELS[method]}, ref ${reference ?? ''}`,
          }
        : {
            label: 'Refund',
            value: formatPeso(-amount),
            note: `${METHOD_LABELS[method]}, sent back by the Owner`,
          },
    );
  }
  return moves;
}

export async function previewCorrection(saleId: string, change: Change): Promise<CorrectionPlan> {
  const { data, error } = await supabase.rpc('preview_sale_correction', {
    p_sale_id: saleId,
    p_change: change,
  });
  if (error) throw error;
  return toPlan(data as Json);
}

/** Special Sales and Sales: ask the Owner, with a reason. */
export async function requestCorrection(
  saleId: string,
  change: Change,
  reason: string,
): Promise<void> {
  const { error } = await supabase.rpc('request_sale_correction', {
    p_sale_id: saleId,
    p_change: change,
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

/** The Owner corrects directly; returns the new sale's id. */
export async function correctSale(
  saleId: string,
  change: Change,
  reason: string,
  refundReference: string | null,
): Promise<string> {
  const { data, error } = await supabase.rpc('correct_sale', {
    p_sale_id: saleId,
    p_change: change,
    p_reason: reason.trim(),
    p_refund_reference: refundReference?.trim() || null,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
  return String(data);
}

/** Why this sale can't be corrected now; a reason without words here isn't shown at all. */
export const CORRECTION_BLOCKED: Record<string, string> = {
  correction_window_passed: 'It is past the store’s return window.',
  drawer_waiting: 'This sale is waiting for today’s drawer. Open the drawer first.',
};

export function describeCorrectionError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  if (typeof message === 'string' && message in CORRECTION_BLOCKED) {
    return CORRECTION_BLOCKED[message]!;
  }
  switch (message) {
    case 'feature_off':
      return 'Sale corrections are off. The Owner turns them on in Settings > Features.';
    case 'correction_same':
      return 'Nothing is different from the sale. Change something first.';
    case 'sale_not_completed':
    case 'sale_corrected':
      return 'This sale was already voided or corrected.';
    case 'sale_has_returns':
      return 'Part of this sale was returned, so it can’t be corrected. Return the rest instead.';
    case 'refund_too_large':
      return 'That is more than was paid this way. Give it back the other way the customer paid.';
    case 'duplicate_reference':
      return 'That reference is already on another sale. Check it and type it again.';
    case 'discount_changed':
    case 'deal_changed':
      return 'A discount or deal changed just now. Pick it again.';
    case 'total_changed':
      return 'A price changed just now. Check the new total again.';
    case 'product_inactive':
    case 'not_found':
      return 'One of these products is no longer sold. Reload the page.';
    case 'drawer_not_open':
      return 'Cash moves in today’s drawer. Open today’s drawer first.';
    case 'refund_reference_required':
      return 'Type the reference of the GCash or Maya refund you sent.';
    case 'request_pending':
      return 'You already asked to correct this sale. Withdraw that request in My requests first.';
    case 'invalid_input':
      return 'Check the quantities, the reason and the reference (4 to 40 letters or digits).';
  }
  if (code === '42501') return 'This account cannot do that.';
  return 'It wasn’t sent. Check the connection and try again.';
}
