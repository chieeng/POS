import type { Product } from '@/features/catalog/data';
import type { DealRule } from '@/features/deals/rules';
import type { DiscountRule } from '@/features/discounts/rules';
import type { BranchSettings, PaymentAccount, PaymentProvider } from '@/features/store/data';
import { CHECKOUT_SETTINGS_KEY } from '@/lib/deviceNotes';
import { addToOutbox, NotKept, sendFirst } from '@/lib/outbox';
import { callAs, SEND_LIMIT_MS } from '@/lib/sending';
import { vatPart } from '@/lib/money';
import { completeSale, receiptNumber, type SalePayload } from './data';
import { lineTotalCents, saleTotals, type SalePaymentInput } from './totals';

/**
 * Checkout on the device (POS-04, POS-06, POS-07, POS-13, POS-14): builds the sale from the
 * cart and the payments, sends it while online, and keeps it in the outbox otherwise. The
 * slip is drawn from what the device knows, so it shows the same either way.
 */

// ---- What the device remembers about the store, for offline sales ---------------------------
// Forgotten at sign-out (lib/deviceNotes.ts).
const STORE_KEY = CHECKOUT_SETTINGS_KEY;

/** The store settings a sale and its slip need. */
export interface CheckoutSettings {
  name: string;
  address: string | null;
  contact: string | null;
  tin: string | null;
  receiptFooter: string | null;
  roundCash: boolean;
  /** null when not VAT registered. */
  vatRate: number | null;
  accounts: Pick<PaymentAccount, 'id' | 'provider' | 'label' | 'number'>[];
  /** POS-03: the presets switched on, so staff can pick them offline too. */
  discounts: DiscountRule[];
  /** POS-03: the package deals switched on, likewise. */
  deals: DealRule[];
}

/**
 * Safe defaults for a device that has never been online: round cash, no VAT, no accounts and
 * no discounts or deals.
 */
export const DEFAULT_SETTINGS: CheckoutSettings = {
  name: 'Store',
  address: null,
  contact: null,
  tin: null,
  receiptFooter: null,
  roundCash: true,
  vatRate: null,
  accounts: [],
  discounts: [],
  deals: [],
};

export function settingsFrom(
  branch: BranchSettings,
  accounts: PaymentAccount[],
  discounts: DiscountRule[] = [],
  deals: DealRule[] = [],
): CheckoutSettings {
  return {
    name: branch.name,
    address: branch.address,
    contact: branch.contact,
    tin: branch.tin,
    receiptFooter: branch.receiptFooter,
    roundCash: branch.roundCash,
    vatRate: branch.vatRegistered ? branch.vatRate : null,
    accounts: accounts
      .filter((account) => account.active)
      .map(({ id, provider, label, number }) => ({ id, provider, label, number })),
    discounts: discounts.filter((rule) => rule.active),
    deals: deals.filter((rule) => rule.active),
  };
}

/** Kept on the device each time the settings load, for selling without a connection. */
export function rememberSettings(settings: CheckoutSettings): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked: offline sales fall back to the defaults.
  }
}

export function rememberedSettings(): CheckoutSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as CheckoutSettings | null;
    return saved && typeof saved.roundCash === 'boolean'
      ? {
          ...DEFAULT_SETTINGS,
          ...saved,
          discounts: Array.isArray(saved.discounts) ? saved.discounts : [],
          deals: Array.isArray(saved.deals) ? saved.deals : [],
        }
      : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

// ---- References already used on this device (POS-13) ---------------------------------------
const REFS_KEY = 'pos.usedReferences';
const REFS_KEPT = 1000;

/** "1012 345 678" and "1012345678" are the same reference, as the server keeps it. */
export const normalizeReference = (reference: string) => reference.replace(/\s/g, '').toUpperCase();

export const REFERENCE = /^[A-Z0-9-]{4,40}$/;

interface UsedReference {
  method: PaymentProvider;
  reference: string;
  receiptNo: string;
}

function usedReferences(): UsedReference[] {
  try {
    const saved = JSON.parse(localStorage.getItem(REFS_KEY) ?? '[]') as UsedReference[];
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

/** The receipt on this device that already used this reference, if any. */
export function referenceUsedOnDevice(method: PaymentProvider, reference: string): string | null {
  const ref = normalizeReference(reference);
  return (
    usedReferences().find((used) => used.method === method && used.reference === ref)?.receiptNo ??
    null
  );
}

function rememberReferences(receiptNo: string, payments: PaymentEntry[]): void {
  const added = payments.flatMap((payment) =>
    payment.method === 'cash' || payment.method === 'credit'
      ? []
      : [{ method: payment.method, reference: normalizeReference(payment.reference), receiptNo }],
  );
  if (added.length === 0) return;
  try {
    localStorage.setItem(
      REFS_KEY,
      JSON.stringify([...added, ...usedReferences()].slice(0, REFS_KEPT)),
    );
  } catch {
    // Storage blocked: the server still checks while online.
  }
}

// ---- The sale ----------------------------------------------------------------------------------
export type PaymentEntry =
  | { method: 'cash'; amount: number }
  | { method: 'credit'; amount: number }
  | { method: PaymentProvider; amount: number; reference: string; accountId: string | null };

export interface SoldLine {
  product: Pick<Product, 'id' | 'name' | 'unit' | 'sellPrice'>;
  qty: number;
  /** POS-03: the preset picked for the line and what it takes off, in pesos. */
  discount?: { kind: 'preset' | 'deal'; id: string; name: string; amount: number };
}

/** The lines as the totals take them. */
export const totalsLines = (lines: SoldLine[]) =>
  lines.map((line) => ({
    qty: line.qty,
    unitPrice: line.product.sellPrice,
    discount: line.discount?.amount ?? 0,
  }));

/** Everything the slip shows (POS-07). */
export interface Slip {
  id: string;
  /** The first try was saved after all, so this is that sale, as it was paid then. */
  firstTry?: boolean;
  receiptNo: string;
  madeAt: Date;
  store: Pick<CheckoutSettings, 'name' | 'address' | 'contact' | 'tin' | 'receiptFooter'>;
  salesperson: string;
  lines: {
    name: string;
    qty: number;
    unit: string;
    unitPrice: number;
    /** After its discount. */
    total: number;
    /** Kind since round 3 (Nov 2026); a slip saved before then has none (a preset). */
    discount?: { name: string; amount: number; kind?: 'preset' | 'deal' };
  }[];
  /** Before discounts. */
  subtotal: number;
  discountTotal: number;
  rounding: number;
  total: number;
  vatRate: number | null;
  vatAmount: number | null;
  /** Whose utang it is (POS-04). */
  customer?: string;
  payments: {
    method: 'cash' | 'credit' | PaymentProvider;
    amount: number;
    reference?: string;
    accountLabel?: string;
  }[];
  /** Cash handed over, and the change given back. */
  tendered: number | null;
  change: number;
  /** sent: the server has it. waiting: kept on this device until it can be sent. */
  status: 'sent' | 'waiting';
}

export class CheckoutError extends Error {
  constructor(
    readonly reason:
      | 'no_user_code'
      | 'storage'
      | 'server'
      | 'connection'
      // An earlier try has no answer yet, or turned out to be saved (`detail`: its receipt no.).
      | 'unanswered'
      | 'first_saved',
    readonly detail?: unknown,
  ) {
    super(reason);
  }
}

/**
 * The last sale nobody knows the end of: no answer came, and it is not waiting on the phone.
 * Pressing Complete sale again sends the very same sale, so the server records it once, whether
 * or not the first one arrived (POS-06). Either the phone couldn't keep it, or it is utang, which
 * never waits on the phone (the limit must be checked first).
 */
interface Unanswered {
  key: string;
  uid: string;
  /** What is sold, whoever pays and however. */
  goods: string;
  id: string;
  receiptNo: string;
  at: string;
  /** When it was last sent. */
  tried: number;
  slip: Slip;
}
// Beside the cart (sessionStorage), so it also holds when the page reloads while saving.
const UNANSWERED_KEY = 'pos.unanswered';
const UNANSWERED_MINUTES = 10;

function readUnanswered(): Unanswered | null {
  try {
    return JSON.parse(sessionStorage.getItem(UNANSWERED_KEY) ?? 'null') as Unanswered | null;
  } catch {
    return null;
  }
}

function setUnanswered(sale: Unanswered | null) {
  try {
    if (sale) sessionStorage.setItem(UNANSWERED_KEY, JSON.stringify(sale));
    else sessionStorage.removeItem(UNANSWERED_KEY);
  } catch {
    // No storage at all: nothing to remember it with.
  }
}

const goodsKey = (lines: SoldLine[]) => JSON.stringify(lines.map((l) => [l.product.id, l.qty]));

/**
 * Does the server have the first try? null: no answer to that either. The server may still be
 * busy with it, so "not there" only counts once a send can no longer be under way.
 */
async function firstTrySaved(first: Unanswered): Promise<boolean | null> {
  for (;;) {
    const asked = Date.now();
    try {
      await callAs(first.uid, 'sale_detail', { p_sale_id: first.id });
      return true;
    } catch (error) {
      if ((error as { message?: unknown } | null)?.message !== 'not_found') return null;
    }
    const left = first.tried + 2 * SEND_LIMIT_MS - asked;
    if (left <= 0) return false;
    await new Promise((resolve) => setTimeout(resolve, left));
  }
}

/** The same sale pressed again: who, what is sold, at what price, and how it is paid. Not the stock. */
const attemptKey = (input: {
  uid: string;
  customer?: { id: string };
  lines: SoldLine[];
  payments: PaymentEntry[];
}) =>
  JSON.stringify([
    input.uid,
    input.customer?.id,
    input.lines.map((line) => [line.product.id, line.qty, line.product.sellPrice, line.discount]),
    input.payments,
  ]);

/**
 * Records the sale: kept on the phone first, then online it goes straight to the server, so a
 * refusal (a reused reference) can be corrected with the customer still there. Without a
 * connection, or with no answer in time, it waits in the outbox and syncs later (NFR-02).
 * Utang is the one that is not kept on the phone.
 */
export async function checkout(input: {
  uid: string;
  branchId: string;
  userCode: string | undefined;
  salesperson: string;
  settings: CheckoutSettings;
  lines: SoldLine[];
  payments: PaymentEntry[];
  /** With a 'credit' payment only. */
  customer?: { id: string; name: string };
  online: boolean;
  now?: Date;
}): Promise<Slip> {
  if (!input.userCode) throw new CheckoutError('no_user_code');
  const onCredit = input.payments.some((payment) => payment.method === 'credit');
  if (onCredit && !input.online) throw new CheckoutError('connection');
  const clock = input.now ?? new Date();
  const key = attemptKey(input);
  const unanswered = readUnanswered();
  const again =
    unanswered?.key === key &&
    clock.getTime() - Date.parse(unanswered.at) < UNANSWERED_MINUTES * 60_000
      ? unanswered
      : null;
  // Anything else: first find out what became of that try, so one cart is never sold twice (as
  // utang, then in cash).
  if (unanswered && !again && unanswered.uid === input.uid) {
    const sameGoods = unanswered.goods === goodsKey(input.lines);
    const saved = input.online ? await firstTrySaved(unanswered) : null;
    if (saved === null) {
      if (sameGoods || onCredit) throw new CheckoutError('unanswered', unanswered.receiptNo);
    } else {
      setUnanswered(null);
      if (saved && !sameGoods) throw new CheckoutError('first_saved', unanswered.receiptNo);
      if (saved) {
        const { slip } = unanswered;
        return { ...slip, madeAt: new Date(slip.madeAt), status: 'sent', firstTry: true };
      }
    }
  }
  const now = again ? new Date(again.at) : clock;
  const { settings } = input;
  const totals = saleTotals(
    totalsLines(input.lines),
    input.payments as SalePaymentInput[],
    settings.roundCash,
  );
  const cash = input.payments.find((payment) => payment.method === 'cash');
  const payload: SalePayload = {
    id: again?.id ?? crypto.randomUUID(),
    receipt_no: again?.receiptNo ?? receiptNumber(input.userCode, now),
    made_at: now.toISOString(),
    offline: !input.online,
    round_cash: settings.roundCash,
    vat_rate: settings.vatRate,
    total: totals.total,
    lines: input.lines.map((line) => ({
      product_id: line.product.id,
      qty: line.qty,
      unit_price: line.product.sellPrice,
      ...(line.discount?.kind === 'preset'
        ? { discount_id: line.discount.id, discount: line.discount.amount }
        : line.discount?.kind === 'deal'
          ? { deal_id: line.discount.id, discount: line.discount.amount }
          : {}),
    })),
    payments: input.payments.map((payment) =>
      payment.method === 'cash' || payment.method === 'credit'
        ? { method: payment.method, amount: payment.amount }
        : {
            method: payment.method,
            amount: payment.amount,
            reference: normalizeReference(payment.reference),
            account_id: payment.accountId,
          },
    ),
    ...(onCredit && input.customer ? { customer_id: input.customer.id } : {}),
  };

  const accountLabel = (id: string | null) =>
    settings.accounts.find((account) => account.id === id)?.label;
  const slip: Slip = {
    id: payload.id,
    receiptNo: payload.receipt_no,
    madeAt: now,
    store: {
      name: settings.name,
      address: settings.address,
      contact: settings.contact,
      tin: settings.tin,
      receiptFooter: settings.receiptFooter,
    },
    salesperson: input.salesperson,
    lines: input.lines.map((line) => {
      const gross = lineTotalCents(line.qty, line.product.sellPrice);
      const off = Math.round((line.discount?.amount ?? 0) * 100);
      return {
        name: line.product.name,
        qty: line.qty,
        unit: line.product.unit,
        unitPrice: line.product.sellPrice,
        total: (gross - off) / 100,
        ...(line.discount && line.discount.amount > 0
          ? {
              discount: {
                name: line.discount.name,
                amount: line.discount.amount,
                kind: line.discount.kind,
              },
            }
          : {}),
      };
    }),
    subtotal: totals.subtotal,
    discountTotal: totals.discountTotal,
    rounding: totals.rounding,
    total: totals.total,
    vatRate: settings.vatRate,
    // POS-07: the VAT part of what the customer pays for the goods, after discounts.
    vatAmount:
      settings.vatRate === null
        ? null
        : vatPart(totals.subtotal - totals.discountTotal, settings.vatRate),
    ...(onCredit && input.customer ? { customer: input.customer.name } : {}),
    payments: input.payments.map((payment) =>
      payment.method === 'cash'
        ? { method: 'cash', amount: totals.cashDue }
        : payment.method === 'credit'
          ? { method: 'credit', amount: payment.amount }
          : {
              method: payment.method,
              amount: payment.amount,
              reference: normalizeReference(payment.reference),
              accountLabel: accountLabel(payment.accountId),
            },
    ),
    tendered: cash ? cash.amount : null,
    change: totals.change,
    status: 'sent',
  };

  const item = {
    id: payload.id,
    kind: 'sale' as const,
    uid: input.uid,
    branchId: input.branchId,
    // If the outbox has to send it, the customer is gone by then (see sendSale).
    payload: { ...payload, offline: true } as unknown as Record<string, unknown>,
  };
  const attempt: Unanswered = {
    key,
    uid: input.uid,
    goods: goodsKey(input.lines),
    tried: Date.now(),
    slip,
    id: payload.id,
    receiptNo: payload.receipt_no,
    at: now.toISOString(),
  };
  // Another try still waiting for its answer is not forgotten.
  const settled = () => {
    if (readUnanswered()?.id === attempt.id) setUnanswered(null);
  };
  let status: Slip['status'] = 'waiting';
  try {
    if (input.online) {
      if (onCredit) setUnanswered(attempt);
      status = await sendFirst(item, () => completeSale(payload, input.uid), {
        onPhone: !onCredit,
      });
    } else {
      await addToOutbox(item);
    }
  } catch (error) {
    if (!input.online) throw new CheckoutError('storage', error);
    if (error instanceof NotKept) {
      setUnanswered(attempt);
      throw new CheckoutError(onCredit ? 'connection' : 'storage');
    }
    settled();
    throw new CheckoutError('server', error);
  }
  settled();
  rememberReferences(slip.receiptNo, input.payments);
  return { ...slip, status };
}
