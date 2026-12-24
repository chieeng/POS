import { useCallback, useEffect, useState } from 'react';
import { BOM, csvCell } from '@/features/catalog/export';
import { roundToPesoCents } from '@/features/sales/totals';
import { getDeviceTag } from '@/lib/device';
import { formatPeso } from '@/lib/money';
import { supabase } from '@/lib/supabase';

/**
 * Utang (SRS CRED-01 to CRED-05), behind the "Utang (credit)" switch. Customers and their ledger
 * are read only through database functions, never as tables (NFR-11), and loaded once per screen:
 * no Realtime, because the server checks every limit and payment again anyway.
 */
export type CreditMethod = 'cash' | 'gcash' | 'maya';

/** What is owed by how old the sale is; payments cover the oldest first. */
export interface Aging {
  d30: number;
  d60: number;
  d90: number;
  over: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  creditLimit: number;
  /** What they owe; below 0 the store owes them. */
  balance: number;
  active: boolean;
  aging: Aging;
  /** The caller's own over-limit request: waiting, or approved for up to this much. */
  pending: boolean;
  approved: number | null;
}

export interface LedgerEntry {
  seq: number;
  at: Date;
  type: 'charge' | 'payment' | 'void' | 'return' | 'correction' | 'refund';
  amount: number;
  balanceAfter: number;
  receiptNo: string | null;
  saleId: string | null;
  method: CreditMethod | null;
  reference: string | null;
  accountLabel: string | null;
  cash: number | null;
  by: string;
}

export interface CreditPayment {
  customer: string;
  method: CreditMethod;
  /** Off the balance; `cash` is what was handed over. */
  paid: number;
  cash: number | null;
  reference: string | null;
  before: number;
  after: number;
  by: string;
  at: Date;
}

type Json = Record<string, unknown>;
const num = (value: unknown) => Number(value ?? 0);
const text = (value: unknown) => (typeof value === 'string' ? value : null);

export const toCustomer = (row: Json): Customer => {
  const aging = (row.aging ?? {}) as Json;
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    phone: text(row.phone),
    address: text(row.address),
    creditLimit: num(row.creditLimit),
    balance: num(row.balance),
    active: row.active !== false,
    aging: { d30: num(aging.d30), d60: num(aging.d60), d90: num(aging.d90), over: num(aging.over) },
    pending: row.pending === true,
    approved: row.approved === null || row.approved === undefined ? null : num(row.approved),
  };
};

const toEntry = (row: Json): LedgerEntry => ({
  seq: num(row.seq),
  at: new Date(String(row.at)),
  type: row.type as LedgerEntry['type'],
  amount: num(row.amount),
  balanceAfter: num(row.balanceAfter),
  receiptNo: text(row.receiptNo),
  saleId: text(row.saleId),
  method: text(row.method) as CreditMethod | null,
  reference: text(row.reference),
  accountLabel: text(row.accountLabel),
  cash: row.cash === null || row.cash === undefined ? null : num(row.cash),
  by: String(row.by ?? ''),
});

async function rpc<T>(name: string, params: Json = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, params);
  if (error) throw error;
  return data as T;
}

export const fetchCustomers = async () =>
  (((await rpc<Json | null>('credit_customers'))?.customers ?? []) as Json[]).map(toCustomer);

/** Every customer, loaded when the screen opens (`on`) and again on `reload`. */
export function useCustomers(on = true) {
  const [state, setState] = useState<{ data: Customer[]; loading: boolean; error: boolean }>({
    data: [],
    loading: true,
    error: false,
  });
  const reload = useCallback(
    () =>
      fetchCustomers().then(
        (data) => setState({ data, loading: false, error: false }),
        () => setState((was) => ({ ...was, loading: false, error: true })),
      ),
    [],
  );
  useEffect(() => {
    if (on) void reload();
  }, [on, reload]);
  return { ...state, reload };
}

/** A request to give the store's money back to the customer, waiting for the Owner. */
export interface RefundPending {
  amount: number;
  method: CreditMethod;
  /** Asked by whoever is signed in. */
  mine: boolean;
}

export async function fetchCustomer(id: string, before: number | null = null) {
  const row = await rpc<Json>('credit_customer', { p_id: id, p_before: before, p_limit: 50 });
  const pending = row.refundPending as Json | null | undefined;
  return {
    customer: toCustomer(row.customer as Json),
    entries: ((row.entries ?? []) as Json[]).map(toEntry),
    hasMore: row.hasMore === true,
    refundPending: pending
      ? {
          amount: num(pending.amount),
          method: pending.method as CreditMethod,
          mine: pending.mine === true,
        }
      : null,
  };
}

export interface CustomerForm {
  name: string;
  phone: string;
  address: string;
  creditLimit: number;
}

/** All roles add customers; a limit other than 0 is the Owner's (CRED-02). */
export const createCustomer = (form: CustomerForm) =>
  rpc<string>('create_customer', {
    p_name: form.name.trim(),
    p_phone: form.phone.trim() || null,
    p_address: form.address.trim() || null,
    p_credit_limit: form.creditLimit,
    p_device_tag: getDeviceTag(),
  });

/** The Owner only. */
export const updateCustomer = (id: string, form: CustomerForm & { active: boolean }) =>
  rpc<null>('update_customer', {
    p_id: id,
    p_name: form.name.trim(),
    p_phone: form.phone.trim() || null,
    p_address: form.address.trim() || null,
    p_credit_limit: form.creditLimit,
    p_active: form.active,
    p_device_tag: getDeviceTag(),
  });

/** CRED-03. The same id sent twice is taken once. */
export async function recordPayment(input: {
  id: string;
  customerId: string;
  method: CreditMethod;
  amount: number;
  reference: string;
  accountId: string | null;
}): Promise<CreditPayment> {
  const row = await rpc<Json>('record_credit_payment', {
    p_id: input.id,
    p_customer_id: input.customerId,
    p_method: input.method,
    p_amount: input.amount,
    p_reference: input.method === 'cash' ? null : input.reference,
    p_account_id: input.method === 'cash' ? null : input.accountId,
    p_device_tag: getDeviceTag(),
  });
  return {
    customer: String(row.customer ?? ''),
    method: row.method as CreditMethod,
    paid: num(row.paid),
    cash: row.cash === null || row.cash === undefined ? null : num(row.cash),
    reference: text(row.reference),
    before: num(row.before),
    after: num(row.after),
    by: String(row.by ?? ''),
    at: new Date(String(row.at)),
  };
}

/** Money the store gave back to a customer it owed (CRED-03, Dec 23, 2026). */
export interface CreditRefund {
  customer: string;
  method: CreditMethod;
  /** Off what the store owes; `cash` is what was handed over. */
  amount: number;
  cash: number | null;
  reference: string | null;
  before: number;
  after: number;
  by: string;
  at: Date;
}

/**
 * The Owner gives back everything the store owes now. `amount` is what the Owner saw: if it
 * changed meanwhile nothing happens. The same id sent twice is taken once.
 */
export async function giveRefund(input: {
  id: string;
  customerId: string;
  method: CreditMethod;
  amount: number;
  reference: string;
}): Promise<CreditRefund> {
  const row = await rpc<Json>('give_credit_refund', {
    p_id: input.id,
    p_customer_id: input.customerId,
    p_method: input.method,
    p_amount: input.amount,
    p_reference: input.method === 'cash' ? null : input.reference,
    p_device_tag: getDeviceTag(),
  });
  return {
    customer: String(row.customer ?? ''),
    method: row.method as CreditMethod,
    amount: num(row.amount),
    cash: row.cash === null || row.cash === undefined ? null : num(row.cash),
    reference: text(row.reference),
    before: num(row.before),
    after: num(row.after),
    by: String(row.by ?? ''),
    at: new Date(String(row.at)),
  };
}

/** Staff ask the Owner to give back everything the store owes the customer. */
export const requestRefund = (customerId: string, method: CreditMethod, reason: string) =>
  rpc<string>('request_credit_refund', {
    p_customer_id: customerId,
    p_method: method,
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });

/** APPR-01: staff ask the Owner to let one sale go over the limit. */
export const requestOverLimit = (
  customerId: string,
  amount: number,
  total: number,
  reason: string,
) =>
  rpc<string>('request_credit_over_limit', {
    p_customer_id: customerId,
    p_amount: amount,
    p_total: total,
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });

export interface CreditSummary {
  total: number;
  customers: number;
  over90: number;
}

/** REP-01, the Owner only. */
export async function fetchCreditSummary(): Promise<CreditSummary> {
  const row = await rpc<Json>('credit_summary');
  return { total: num(row.total), customers: num(row.customers), over90: num(row.over90) };
}

const cents = (pesos: number) => Math.round(pesos * 100);

/** What the customer can still buy on utang; never below 0. */
export const roomLeft = (customer: Pick<Customer, 'balance' | 'creditLimit'>) =>
  Math.max(0, cents(customer.creditLimit) - cents(customer.balance)) / 100;

/** By how much this sale would go over the limit; 0 within it. */
export const overBy = (customer: Pick<Customer, 'balance' | 'creditLimit'>, amount: number) =>
  Math.max(0, cents(customer.balance) + cents(amount) - cents(customer.creditLimit)) / 100;

/**
 * Where the balance stands against the limit; null while the store owes them, because "₱700.00
 * left of the ₱500.00 limit" makes no sense (the #243 test, Dec 23, 2026).
 */
export const limitWords = (customer: Pick<Customer, 'balance' | 'creditLimit'>) =>
  customer.balance < 0
    ? null
    : overBy(customer, 0) > 0
      ? `${formatPeso(overBy(customer, 0))} over the ${formatPeso(customer.creditLimit)} limit`
      : `${formatPeso(roomLeft(customer))} left of the ${formatPeso(customer.creditLimit)} limit`;

/** What the store owes once this much comes off the utang; 0 while the customer still owes. */
export const storeOwesAfter = (balance: number, amount: number) =>
  Math.max(0, cents(amount) - cents(balance)) / 100;

/** CRED-02: may this sale go on the customer's utang now? The server checks it again. */
export const utangAllowed = (customer: Customer, amount: number, isOwner: boolean) =>
  customer.active &&
  (isOwner ||
    overBy(customer, amount) === 0 ||
    (customer.approved !== null && customer.approved >= amount));

/** Paying everything: cash is rounded to the peso, GCash and Maya exact. */
export const fullPayment = (balance: number, method: CreditMethod) =>
  (method === 'cash' ? roundToPesoCents(cents(balance)) : cents(balance)) / 100;

/** "Owes ₱1,240.00", "Owes nothing", "The store owes ₱50.00". */
export const balanceWords = (balance: number) =>
  balance > 0
    ? `Owes ${formatPeso(balance)}`
    : balance < 0
      ? `The store owes ${formatPeso(-balance)}`
      : 'Owes nothing';

export const AGING_LABELS: { key: keyof Aging; label: string; short: string }[] = [
  { key: 'd30', label: '0–30 days', short: '0–30 d' },
  { key: 'd60', label: '31–60 days', short: '31–60 d' },
  { key: 'd90', label: '61–90 days', short: '61–90 d' },
  { key: 'over', label: 'Over 90 days', short: '90+ d' },
];

/** CRED-05: what everyone owes together, by age. */
export function totalAging(customers: Customer[]): Aging {
  const sum = (key: keyof Aging) =>
    customers.reduce((all, each) => all + cents(each.aging[key]), 0) / 100;
  return { d30: sum('d30'), d60: sum('d60'), d90: sum('d90'), over: sum('over') };
}

/** REP-06: the aging report as a CSV file that opens in Excel. */
export function agingCsv(customers: Customer[], day: string): string {
  const owing = customers.filter((customer) => customer.balance > 0);
  const total = totalAging(owing);
  const rows: (string | number | null)[][] = [
    ['Utang aging', day],
    [],
    ['Customer', 'Phone', 'Limit', 'Owes', ...AGING_LABELS.map((each) => each.label)],
    ...owing.map((c) => [
      c.name,
      c.phone,
      c.creditLimit,
      c.balance,
      ...AGING_LABELS.map((each) => c.aging[each.key]),
    ]),
    [
      'Total',
      null,
      null,
      owing.reduce((sum, c) => sum + cents(c.balance), 0) / 100,
      ...AGING_LABELS.map((each) => total[each.key]),
    ],
  ];
  return `${BOM}${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

export const matchesCustomer = (customer: Customer, search: string) => {
  const wanted = search.trim().toLowerCase();
  const digits = wanted.replace(/\D/g, '');
  return (
    customer.name.toLowerCase().includes(wanted) ||
    (digits.length >= 3 && (customer.phone ?? '').replace(/\D/g, '').includes(digits))
  );
};

export function describeCreditError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  switch (message) {
    case 'feature_off':
      return 'Utang is off. Ask the Owner.';
    case 'name_taken':
      return 'Name is taken. Add a last name.';
    case 'whole_pesos':
      return 'Cash is in whole pesos, no centavos.';
    case 'payment_too_large':
      return 'That is more than the customer owes.';
    case 'drawer_not_open':
      return 'Open today’s drawer first.';
    case 'duplicate_reference':
      return 'Reference already used. Check it again.';
    case 'request_pending':
      return 'Already asked. Wait for the Owner.';
    case 'nothing_owed':
      return 'The store owes this customer nothing now.';
    case 'balance_changed':
    case 'refund_too_large':
      return 'The amount changed. Close and look again.';
    case 'within_limit':
      return 'Within the limit now. Complete the sale.';
    case 'customer_inactive':
      return 'This customer is switched off for new utang.';
    case 'customer_not_found':
    case 'not_found':
      return 'This customer no longer exists.';
    case 'invalid_input':
      return 'Some details are not valid. Check them.';
  }
  if (code === '42501') return 'This account cannot do that.';
  return 'It didn’t go through. Try again.';
}
