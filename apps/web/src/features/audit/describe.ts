import {
  CircleAlert,
  CircleCheck,
  ClipboardCheck,
  FileDown,
  KeyRound,
  LockKeyhole,
  LogIn,
  LogOut,
  ScrollText,
  ShieldCheck,
  Package,
  PackagePlus,
  ShieldPlus,
  Percent,
  Smartphone,
  Tags,
  Truck,
  Store,
  UserPen,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { ROLE_LABELS, type Role } from '@/features/auth/roles';
import type { EntryReason } from '@/features/drawer/data';
import { REASON_LABELS, shortDay } from '@/features/drawer/format';
import { FEATURES, type FeatureKey } from '@/features/switches/keys';
import type { AuditRecord } from '@/features/users/data';
import { formatPeso } from '@/lib/money';
import { formatQty, signedQty } from '@/lib/quantity';

export interface AuditLine {
  icon: LucideIcon;
  /** Reads after the actor's name: "<Rosario> added Jun Reyes". */
  what: string;
  change: string;
}

export const ACTION_LABELS: Record<string, string> = {
  'auth.signIn': 'Sign-ins',
  'auth.passwordSet': 'Passwords set',
  'auth.twoStepOn': 'Two-step sign-in turned on',
  'user.create': 'Users added',
  'user.update': 'User edits',
  'user.setRole': 'Role changes',
  'user.setOwnClockIn': 'Own latest time in changes',
  'user.setPlace': 'Store changes of people',
  'user.deactivate': 'Deactivations',
  'user.reactivate': 'Reactivations',
  'user.signOutEverywhere': 'Sign-outs of all devices',
  'user.passwordResetLink': 'Password reset links',
  'branch.update': 'Store settings changes',
  'place.create': 'Second store added',
  'place.update': 'Second store changes',
  'branch.setFeature': 'Features turned on or off',
  'category.create': 'Categories added',
  'category.update': 'Category changes',
  'supplier.create': 'Suppliers added',
  'supplier.update': 'Supplier changes',
  'product.create': 'Products added',
  'product.update': 'Product changes',
  'products.export': 'Product list exports',
  'stock.in': 'Stock-ins',
  'stock.adjust': 'Stock adjustments',
  'stock.correct': 'Stock-in corrections',
  'stock.count': 'Physical counts',
  'approval.request': 'Change requests',
  'approval.withdraw': 'Requests withdrawn',
  'approval.approve': 'Requests approved',
  'approval.reject': 'Requests rejected',
  'outbox.rejected': 'Offline entries not saved',
  'outbox.resolved': 'Offline entries resolved',
  'drawer.open': 'Drawer opened',
  'drawer.close': 'Drawer counted and closed',
  'drawer.notCounted': 'Drawer not counted',
  'drawer.reopen': 'Drawer reopened',
  'drawer.cashIn': 'Cash put in the drawer',
  'drawer.cashOut': 'Cash taken out of the drawer',
  'payment.accountCreate': 'GCash/Maya accounts added',
  'payment.accountUpdate': 'GCash/Maya account changes',
  'discount.create': 'Discounts added',
  'discount.update': 'Discount changes',
  'deal.create': 'Deals added',
  'deal.update': 'Deal changes',
  'sale.void': 'Sales voided',
  'sale.return': 'Returns and refunds',
  'sale.correct': 'Sale corrections',
  'customer.create': 'Customers added',
  'customer.edit': 'Customer and limit changes',
  'credit.payment': 'Utang payments',
  'credit.refund': 'Utang money given back',
  'sale.duplicateReference': 'GCash/Maya references used twice',
  'attendance.fix': 'Attendance fixes',
  'attendance.mark': 'Days marked absent or rest',
  'attendance.restDay': 'Rest day changes',
  'payroll.rate': 'Daily rate changes',
  'payroll.advance': 'Cash advances added',
  'payroll.advanceCancel': 'Cash advances cancelled',
  'payroll.runCreate': 'Pay runs started',
  'payroll.runDelete': 'Pay run drafts deleted',
  'payroll.lineAdd': 'Payslip lines added',
  'payroll.lineRemove': 'Payslip lines removed',
  'payroll.runFinalize': 'Pay runs finalized',
  'payroll.runReopen': 'Pay runs reopened',
  'payroll.paid': 'Payslips marked paid',
  'payroll.paidUndo': 'Paid marks undone',
};

const GROUPS: [string, string[]][] = [
  ['Sales', ['sale', 'payment', 'discount', 'deal']],
  ['Drawer', ['drawer']],
  ['Requests', ['approval', 'outbox']],
  ['Products and stock', ['product', 'products', 'category', 'supplier', 'stock']],
  ['Customers', ['customer', 'credit']],
  ['Attendance', ['attendance']],
  ['Payroll', ['payroll']],
  ['Users and sign-ins', ['auth', 'user']],
  ['Settings', ['branch', 'place']],
];

/** The actions of the filter under short headings, so one is found without reading them all. */
export const ACTION_GROUPS = GROUPS.map(([label, prefixes]) => ({
  label,
  actions: Object.entries(ACTION_LABELS).filter(([action]) =>
    prefixes.includes(action.split('.')[0] ?? ''),
  ),
}));

/** "3 for ₱100.00", "a bundle of 2 items for ₱20.00", from an audit line. */
const dealText = (kind: unknown, setSize: unknown, productIds: unknown, price: unknown) =>
  kind === 'bundle'
    ? `a bundle of ${Array.isArray(productIds) ? productIds.length : 0} items for ${formatPeso(Number(price))}`
    : `${Number(setSize)} for ${formatPeso(Number(price))}`;

/** "10% off" or "₱5.00 off each", from an audit line's kind and value. */
const discountAmount = (kind: unknown, value: unknown) =>
  kind === 'fixed' ? `${formatPeso(Number(value))} off each` : `${Number(value)}% off`;

/** "Every product", "2 categories", "5 products". */
const discountTarget = (appliesTo: unknown, categoryIds: unknown, productIds: unknown) => {
  const count = (ids: unknown) => (Array.isArray(ids) ? ids.length : 0);
  if (appliesTo === 'categories') {
    const n = count(categoryIds);
    return `${n} ${n === 1 ? 'category' : 'categories'}`;
  }
  if (appliesTo === 'products') {
    const n = count(productIds);
    return `${n} ${n === 1 ? 'product' : 'products'}`;
  }
  return 'Every product';
};

/** "GCash", "Maya". */
const providerText = (value: unknown) =>
  value === 'gcash' ? 'GCash' : value === 'maya' ? 'Maya' : 'payment';

export const FIELD_LABELS: Record<string, string> = {
  displayName: 'Name',
  userCode: 'Code',
  name: 'Store name',
  address: 'Address',
  contact: 'Contact',
  tin: 'TIN',
  receipt_footer: 'Receipt footer',
  // Removed in step 9 (POS-03); kept so older entries still read.
  sales_discount_limit: 'Discount limit',
  vat_registered: 'VAT registered',
  vat_rate: 'VAT rate',
  round_cash: 'Round cash to the peso',
  idle_lock_minutes: 'Lock after (min)',
  return_window_days: 'Returns allowed (days)',
  store_lat: 'Latitude',
  store_lng: 'Longitude',
  radius_m: 'Radius (m)',
  morning_clock_in: 'Morning clock-in',
  afternoon_clock_in: 'Afternoon clock-in',
  grace_minutes: 'Grace (min)',
  late_deduction: 'Late deduction',
  late_penalty: 'Flat amount',
  paid_minutes_per_day: 'Paid minutes per day',
  afternoon_day_credit: 'Afternoon-start day',
  owner_clocks_in: 'Admin clocks in',
  earliest_out: 'Earliest time out',
  afternoon_line: 'Afternoon half day if in at or after',
  morning_out_line: 'Morning half day if out before',
};

const CATALOG_LABELS: Record<string, string> = {
  name: 'Name',
  contact_person: 'Contact person',
  phone: 'Phone',
  address: 'Address',
};

const PRODUCT_LABELS: Record<string, string> = {
  sku: 'SKU',
  name: 'Name',
  unit: 'Unit',
  sell_price: 'Price',
  reorder_level: 'Low stock at',
};

const ADJUSTMENT_WORDS: Record<string, string> = {
  damage: 'Damage',
  loss: 'Loss',
  expiry: 'Expiry',
  found: 'Found',
  store_use: 'Store use',
  other: 'Other',
};

/** "1 line", "2 lines". */
function plural(value: unknown, word: string): string {
  const count = Number(value);
  return `${text(value)} ${count === 1 ? word : `${word}s`}`;
}

const LATE_DEDUCTION_LABELS: Record<string, string> = {
  none: 'None',
  minutes: 'Minutes late',
  flat: 'Flat amount',
};

/** "06:00:00" as "6:00 AM". */
function clockTime(value: string): string {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  const suffix = hours < 12 ? 'AM' : 'PM';
  return `${hours % 12 || 12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

// Amounts in pesos: shown as "₱25.50", not "25.5" as the database sends them.
const MONEY_KEYS = new Set(['late_penalty', 'sales_discount_limit', 'sell_price']);

/** A settings value as the Owner would say it. */
const TIME_KEYS = new Set([
  'morning_clock_in',
  'afternoon_clock_in',
  'earliest_out',
  'afternoon_line',
  'morning_out_line',
]);

function settingText(key: string, value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (TIME_KEYS.has(key) && typeof value === 'string') return clockTime(value);
  if (key === 'late_deduction' && typeof value === 'string')
    return LATE_DEDUCTION_LABELS[value] ?? value;
  if (key === 'afternoon_day_credit') return Number(value) === 1 ? 'Full day' : 'Half day';
  if (key === 'vat_rate' && Number.isFinite(Number(value))) return `${Number(value)}%`;
  if (MONEY_KEYS.has(key) && Number.isFinite(Number(value))) return formatPeso(Number(value));
  return text(value);
}

type Json = Record<string, unknown>;

/** "+₱20.00", "−₱140.00". */
function signedPeso(amount: number): string {
  return `${amount < 0 ? '−' : '+'}${formatPeso(Math.abs(amount))}`;
}

/** "over ₱20.00", "short ₱10.00", "exact". */
function overShortText(amount: number): string {
  if (amount === 0) return 'exact';
  return `${amount > 0 ? 'over' : 'short'} ${formatPeso(Math.abs(amount))}`;
}

/** A drawer's business day, "2026-10-31", as the app shows days: "Oct 31". */
function drawerDay(value: unknown): string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? shortDay(value)
    : text(value);
}

const asObject = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};

/** A quantity from the database ("2.5", 12) as the app writes it, or "—". */
const qtyText = (value: unknown) =>
  (typeof value === 'number' || typeof value === 'string') &&
  value !== '' &&
  Number.isFinite(Number(value))
    ? formatQty(Number(value))
    : '—';

/** "Expiry −2 pack", "Damage −0.25 kg". */
function adjustmentText(type: unknown, qty: unknown, unit: unknown): string {
  return `${ADJUSTMENT_WORDS[String(type)] ?? text(type)} ${signedQty(Number(qty))}${unit ? ` ${text(unit)}` : ''}`;
}

interface LineValue {
  name: string;
  qty: number;
  cost: number;
}

/**
 * A stock-in correction in plain words: "Soda 1 L: 12 → 10", "Chips Classic: ₱34.00 → ₱32.00",
 * "Water 500 ml: 5 @ ₱8.00 → 6 @ ₱9.00", "Supplier: ABC Trading → XYZ Foods". `before` holds
 * the stock-in as recorded ({supplier_id, reference, lines: [{product_id, qty, unit_cost,
 * name?}]}); `wanted` the lines as corrected, as an array or keyed by product id.
 */
function correctionChanges(
  before: Json,
  after: { supplierId: unknown; reference: unknown; lines: unknown; deleted: boolean },
  names: Json,
  products: Json,
): string[] {
  const nameOf = (id: unknown) => text(names[String(id)] ?? (id ? 'Unknown' : '—'));
  const wanted = new Map<string, Json>();
  if (Array.isArray(after.lines)) {
    for (const line of after.lines) wanted.set(String(asObject(line).product_id), asObject(line));
  } else {
    for (const [id, line] of Object.entries(asObject(after.lines))) wanted.set(id, asObject(line));
  }
  const lines = (Array.isArray(before.lines) ? before.lines : []).map((raw) => {
    const line = asObject(raw);
    const id = String(line.product_id);
    const old: LineValue = {
      name: text(line.name ?? asObject(products[id]).name ?? 'Product'),
      qty: Number(line.qty),
      cost: Number(line.unit_cost),
    };
    const next = wanted.get(id);
    const qty = after.deleted ? 0 : Number(next?.qty ?? old.qty);
    const cost = Number(next?.unit_cost ?? old.cost);
    if (qty === old.qty && cost === old.cost) return '';
    const [was, now] = [formatQty(old.qty), formatQty(qty)];
    if (cost === old.cost || qty === 0) return `${old.name}: ${was} → ${now}`;
    if (qty === old.qty) return `${old.name}: ${formatPeso(old.cost)} → ${formatPeso(cost)}`;
    return `${old.name}: ${was} @ ${formatPeso(old.cost)} → ${now} @ ${formatPeso(cost)}`;
  });
  if (after.deleted) return lines.filter(Boolean);
  return [
    ...(before.supplier_id !== after.supplierId
      ? [`Supplier: ${nameOf(before.supplier_id)} → ${nameOf(after.supplierId)}`]
      : []),
    ...((before.reference ?? null) !== (after.reference ?? null)
      ? [`Reference: ${text(before.reference)} → ${text(after.reference)}`]
      : []),
    ...lines.filter(Boolean),
  ];
}

/** "Chips Classic × 1 back to stock, Rice × 1.25 kg damaged". */
function returnItemsText(items: unknown): string {
  return (Array.isArray(items) ? (items as Json[]) : [])
    .map((item) => {
      const unit = item.unit === 'kg' || item.unit === 'L' ? ` ${String(item.unit)}` : '';
      const where = item.condition === 'damaged' ? 'damaged' : 'back to stock';
      return `${text(item.name)} × ${text(item.qty)}${unit} ${where}`;
    })
    .join(', ');
}

/** "Refund ₱40.00 cash (₱40.00 from the drawer)", "Refund ₱45.00 GCash, ref GC777". */
function refundText(value: Json): string {
  const method = { cash: 'cash', gcash: 'GCash', maya: 'Maya' }[String(value.method)] ?? '';
  const refund = formatPeso(Number(value.refund ?? 0));
  if (value.method === 'credit') return `${refund} off the utang`;
  if (value.method === 'cash') {
    return `Refund ${refund} cash (${formatPeso(Number(value.cashRefund ?? value.refund ?? 0))} from the drawer)`;
  }
  return `Refund ${refund} ${method}${typeof value.refundReference === 'string' ? `, ref ${value.refundReference}` : ''}`;
}

/** "Utang ₱100.00 (Aling Nena) → ₱80.00 (Aling Nena)". */
const creditText = (credit: Json): string => {
  const part = (amount: unknown, who: unknown) =>
    `${formatPeso(Number(amount ?? 0))}${typeof who === 'string' ? ` (${who})` : ''}`;
  return `Utang ${part(credit.before, credit.customerBefore)} → ${part(credit.after, credit.customerAfter)}`;
};

/** A photo change in plain words (the keys themselves mean nothing to a person). */
function photoText(old: unknown, next: unknown): string {
  if (typeof next !== 'string') return 'Remove the photo';
  return typeof old === 'string' ? 'Replace the photo' : 'Add a photo';
}

/** "Nov 24" for "2026-11-24". */
const dayText = (value: unknown) =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? shortDay(value) : text(value);

/** What a request asks for, in plain words. */
function requestChanges(after: Json): string[] {
  const changes = asObject(after.changes);
  const before = asObject(after.before);
  const names = asObject(after.names);
  switch (after.type) {
    case 'stock_count':
      return [];
    case 'sale_correction':
      return [
        `${formatPeso(Number(before.total ?? 0))} → ${formatPeso(Number(changes.total ?? 0))}`,
      ];
    case 'credit_refund':
      return [
        `Give back ${formatPeso(Number(changes.amount ?? 0))} ${changes.method === 'cash' ? 'in cash' : `by ${providerText(changes.method)}`}`,
      ];
    case 'credit_over_limit':
      return [
        `${formatPeso(Number(changes.amount ?? 0))} on top of ${formatPeso(Number(before.balance ?? 0))}, limit ${formatPeso(Number(before.creditLimit ?? 0))}`,
      ];
    case 'sale_void':
      return [`Void the sale of ${formatPeso(Number(changes.total ?? 0))}`];
    case 'sale_return':
      return [returnItemsText(changes.items), refundText(changes)];
    case 'attendance_fix':
      return [
        [
          changes.in ? `in ${clockTime(String(changes.in))}` : null,
          changes.out ? `out ${clockTime(String(changes.out))}` : null,
        ]
          .filter(Boolean)
          .join(', '),
      ];
    case 'stock_adjustment':
      return [adjustmentText(changes.type, changes.qty, after.unit)];
    case 'stock_in_correction':
      if (changes.delete === true) return ['Delete the stock-in'];
      return correctionChanges(
        before,
        {
          supplierId: changes.supplier_id,
          reference: changes.reference,
          lines: changes.lines,
          deleted: false,
        },
        names,
        asObject(after.products),
      );
    default:
      return Object.keys(changes).map((key) => {
        if (key === 'active') return changes.active === false ? 'Deactivate' : 'Reactivate';
        if (key === 'photo_key') return photoText(before.photo_key, changes.photo_key);
        if (key === 'category_id')
          return key in before
            ? `Category: ${text(names[String(before.category_id)])} → ${text(names[String(changes.category_id)])}`
            : 'Category';
        const label = PRODUCT_LABELS[key] ?? key;
        return key in before
          ? `${label}: ${settingText(key, before[key])} → ${settingText(key, changes[key])}`
          : `${label}: ${settingText(key, changes[key])}`;
      });
  }
}

function roleLabel(value: unknown): string {
  return typeof value === 'string' && value in ROLE_LABELS ? ROLE_LABELS[value as Role] : '—';
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '—';
}

/** Turns an auditLogs entry (SYS-03) into a readable line. `target` is the affected user. */
export function describeAudit(entry: AuditRecord, target: string): AuditLine {
  const before = entry.before ?? {};
  const after = entry.after ?? {};
  switch (entry.action) {
    case 'auth.signIn':
      return { icon: LogIn, what: 'signed in', change: '' };
    case 'auth.passwordSet':
      return { icon: LockKeyhole, what: 'set their password', change: '' };
    case 'auth.twoStepOn':
      return { icon: ShieldPlus, what: 'turned on two-step sign-in', change: '' };
    case 'user.create':
      return { icon: UserPlus, what: `added ${target}`, change: roleLabel(after.role) };
    case 'user.update':
      return {
        icon: UserPen,
        what: `edited ${target}`,
        change: Object.keys(after)
          .map((key) => `${FIELD_LABELS[key] ?? key}: ${text(before[key])} → ${text(after[key])}`)
          .join(' · '),
      };
    case 'user.setRole':
      return {
        icon: ShieldCheck,
        what: `changed the role of ${target}`,
        change: `${roleLabel(before.role)} → ${roleLabel(after.role)}`,
      };
    case 'branch.update':
      return {
        icon: Store,
        what: 'changed store settings',
        change: Object.keys(after)
          .map(
            (key) =>
              `${FIELD_LABELS[key] ?? key}: ${settingText(key, before[key])} → ${settingText(key, after[key])}`,
          )
          .join(' · '),
      };
    case 'place.create':
      return { icon: Store, what: `added the store ${text(after.store)}`, change: '' };
    case 'place.update':
      return {
        icon: Store,
        what: `changed the settings of ${text(after.store)}`,
        change: Object.keys(after)
          .filter((key) => key !== 'store')
          .map(
            (key) =>
              `${FIELD_LABELS[key] ?? key}: ${settingText(key, before[key])} → ${settingText(key, after[key])}`,
          )
          .join(' · '),
      };
    case 'branch.setFeature': {
      const key = Object.keys(after)[0] ?? '';
      const on = after[key] === true;
      return {
        icon: Store,
        what: `turned ${FEATURES[key as FeatureKey]?.label ?? key} ${on ? 'on' : 'off'}`,
        change: on ? 'Off → On' : 'On → Off',
      };
    }
    case 'user.setOwnClockIn': {
      const time = (value: unknown, none: string) =>
        typeof value === 'string' ? clockTime(value) : none;
      return {
        icon: UserPen,
        what: `set ${target}’s own latest time in`,
        change: `${time(before.clockIn, 'none')} → ${time(after.clockIn, 'back to the store’s time')}`,
      };
    }
    case 'user.setPlace':
      return {
        icon: UserPen,
        what: `changed the store of ${target}`,
        change: `${text(before.store ?? 'Main store')} → ${text(after.store ?? 'Main store')}`,
      };
    case 'stock.in': {
      const reference = typeof after.reference === 'string' ? ` “${after.reference}”` : '';
      const supplier = typeof after.supplier === 'string' ? ` from ${after.supplier}` : '';
      return {
        icon: PackagePlus,
        what: `recorded a stock-in${reference}${supplier}`,
        change: `${plural(after.lines, 'line')} · ${plural(qtyText(after.units), 'unit')} · ${settingText('sell_price', after.value)}`,
      };
    }
    case 'stock.adjust':
      return {
        icon: PackagePlus,
        what:
          `adjusted the stock of “${text(after.label)}”` +
          (after.via === 'approval' ? ' (approved request)' : ''),
        change: `${adjustmentText(after.type, after.qty, after.unit)} · now ${qtyText(after.stock_after)}${entry.reason && entry.reason !== ADJUSTMENT_WORDS[String(after.type)] ? ` · ${entry.reason}` : ''}`,
      };
    case 'stock.correct': {
      const reference = typeof before.reference === 'string' ? ` “${before.reference}”` : '';
      const deleted = after.deleted === true;
      return {
        icon: PackagePlus,
        what:
          `${deleted ? 'deleted' : 'corrected'} the stock-in${reference}` +
          (after.via === 'approval' ? ' (approved request)' : ''),
        change: [
          ...correctionChanges(
            before,
            {
              supplierId: after.supplier_id,
              reference: after.reference,
              lines: after.lines,
              deleted,
            },
            asObject(after.names),
            {},
          ),
          entry.reason,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'stock.count': {
      const items = (Array.isArray(after.items) ? after.items : []) as Record<string, unknown>[];
      return {
        icon: PackagePlus,
        what: `corrected the stock from ${text(after.by)}’s count of ${plural(after.products, 'product')}`,
        change: [
          ...items.map((item) => `${text(item.name)} ${signedQty(Number(item.qty))}`),
          items.length === 0 ? 'Nothing was different' : null,
          entry.reason,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'approval.request':
    case 'approval.withdraw':
    case 'approval.approve':
    case 'approval.reject': {
      const product = `“${text(after.label)}”`;
      // Sales are named by their receipt: "asked to void sale TT-…", "asked for a return on …".
      const receipt = String(after.label ?? '').replace(/^sale /, '');
      const customer = text(asObject(after.changes).customer);
      const asked =
        after.type === 'sale_void'
          ? `asked to void sale ${receipt}`
          : after.type === 'sale_return'
            ? `asked for a return on sale ${receipt}`
            : after.type === 'attendance_fix'
              ? `asked to fix attendance (${text(after.label)})`
              : after.type === 'sale_correction'
                ? `asked to correct sale ${receipt}`
                : after.type === 'credit_over_limit'
                  ? `asked for ${text(after.label)} over the limit`
                  : after.type === 'credit_refund'
                    ? `asked to give utang money back to ${customer}`
                    : after.type === 'stock_count'
                      ? `sent ${text(after.label)}`
                      : `requested a change to ${product}`;
      const subject =
        after.type === 'sale_void'
          ? `the void of sale ${receipt}`
          : after.type === 'sale_return'
            ? `the return on sale ${receipt}`
            : after.type === 'attendance_fix'
              ? `the attendance fix (${text(after.label)})`
              : after.type === 'sale_correction'
                ? `the correction of sale ${receipt}`
                : after.type === 'credit_over_limit'
                  ? `${text(after.label)} over the limit`
                  : after.type === 'credit_refund'
                    ? `giving utang money back to ${customer}`
                    : after.type === 'stock_count'
                      ? text(after.label)
                      : `a request for ${product}`;
      const what = {
        'approval.request': asked,
        'approval.withdraw': `withdrew ${subject}`,
        'approval.approve': `approved ${subject}`,
        'approval.reject': `rejected ${subject}`,
      }[entry.action];
      return {
        icon: ClipboardCheck,
        what,
        change: [...requestChanges(after), entry.reason].filter(Boolean).join(' · '),
      };
    }
    case 'product.create':
      return {
        icon: Package,
        what: `added product “${text(after.name)}” (${text(after.sku)})`,
        change: `${settingText('sell_price', after.sell_price)} / ${text(after.unit)}`,
      };
    case 'product.update': {
      const fields = Object.keys(after).filter((key) => key !== 'active');
      const status =
        after.active === false ? 'Deactivated' : after.active === true ? 'Reactivated' : '';
      return {
        icon: Package,
        what:
          (status && fields.length === 0
            ? `${status.toLowerCase()} product “${text(before.label)}”`
            : `changed product “${text(before.label)}”`) +
          (before.via === 'approval' ? ' (approved request)' : ''),
        change: [
          ...fields.map((key) =>
            key === 'category_id'
              ? 'Category changed'
              : key === 'photo_key'
                ? ({ 'Remove the photo': 'Photo removed', 'Replace the photo': 'Photo replaced' }[
                    photoText(before.photo_key, after.photo_key)
                  ] ?? 'Photo added')
                : `${PRODUCT_LABELS[key] ?? key}: ${settingText(key, before[key])} → ${settingText(key, after[key])}`,
          ),
          ...(status && fields.length > 0 ? [status] : []),
        ].join(' · '),
      };
    }
    case 'outbox.rejected':
      // NFR-02: made offline, refused when it was sent; kept on the device that made it.
      return {
        icon: CircleAlert,
        what:
          after.kind === 'clock_in'
            ? 'made a clock-in offline that could not be saved'
            : after.kind === 'clock_out'
              ? 'made a clock-out offline that could not be saved'
              : 'made a sale offline that could not be saved',
        change: `${text(entry.reason)} Kept on device ${text(entry.deviceTag ?? '—')}.`,
      };
    case 'outbox.resolved':
      return {
        icon: CircleCheck,
        what: `resolved ${
          after.kind === 'clock_in'
            ? 'a clock-in'
            : after.kind === 'clock_out'
              ? 'a clock-out'
              : 'a sale'
        } made offline that could not be saved`,
        change: `Reason: ${text(entry.reason)}`,
      };
    case 'drawer.open':
      return {
        icon: Wallet,
        what: `opened the drawer for ${drawerDay(after.businessDate)}`,
        change:
          after.lastCount === null ||
          after.lastCount === undefined ||
          Number(after.difference) === 0
            ? formatPeso(Number(after.opening))
            : `${formatPeso(Number(after.opening))} (last count ${formatPeso(Number(after.lastCount))}, ${signedPeso(Number(after.difference))})`,
      };
    case 'drawer.close':
      return {
        icon: Wallet,
        what: `counted and closed the drawer for ${drawerDay(after.businessDate)}`,
        change: `Counted ${formatPeso(Number(after.counted))}, expected ${formatPeso(Number(after.expected))}, ${overShortText(Number(after.overShort))}`,
      };
    case 'drawer.notCounted':
      return {
        icon: Wallet,
        what: `opened today's drawer; the drawer for ${drawerDay(after.businessDate)} was closed without a count`,
        change: `Expected ${formatPeso(Number(after.expected))}`,
      };
    case 'drawer.reopen':
      return {
        icon: Wallet,
        what: `reopened the drawer for ${drawerDay(before.businessDate)}`,
        change:
          (before.counted === null || before.counted === undefined
            ? 'It was not counted'
            : `It was counted at ${formatPeso(Number(before.counted))}, ${overShortText(Number(before.overShort))}`) +
          (entry.reason ? ` · Reason: ${entry.reason}` : ''),
      };
    case 'drawer.cashIn':
    case 'drawer.cashOut': {
      const amount = formatPeso(Number(after.amount));
      return {
        icon: Wallet,
        what:
          entry.action === 'drawer.cashIn'
            ? `put ${amount} into the drawer for ${drawerDay(after.businessDate)}`
            : `took ${amount} out of the drawer for ${drawerDay(after.businessDate)}`,
        change: [
          REASON_LABELS[after.reason as EntryReason] ?? text(after.reason),
          typeof after.note === 'string' && after.note !== '' ? after.note : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'attendance.fix':
      return {
        icon: ClipboardCheck,
        what: `fixed attendance for ${text(after.name)}, ${dayText(after.day)}`,
        change: [
          after.dayType ? String(after.dayType).replace('_', ' ') : 'no time out yet',
          Number(after.lateMinutes) > 0 ? `${text(after.lateMinutes)} min late` : null,
          after.requestId ? 'approved request' : 'by the Admin directly',
          entry.reason ? `Reason: ${entry.reason}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'attendance.mark':
      return {
        icon: ClipboardCheck,
        what:
          after.kind === 'clear'
            ? `cleared the mark on ${text(after.name)}, ${dayText(after.day)}`
            : after.kind === 'replaced'
              ? `clocked in on ${dayText(after.day)}, replacing the ${after.was === 'rest' ? 'Rest day' : 'Absent'} mark`
              : `marked ${text(after.name)} ${after.kind === 'rest' ? 'on a rest day' : 'absent'}, ${dayText(after.day)}`,
        change: entry.reason
          ? `${after.kind === 'replaced' ? 'The mark’s reason' : 'Reason'}: ${entry.reason}`
          : '',
      };
    case 'attendance.restDay': {
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const name = (value: unknown) =>
        value === null || value === undefined ? 'none' : (days[Number(value)] ?? '—');
      return {
        icon: ClipboardCheck,
        what: `changed ${text(after.name)}'s usual rest day`,
        change: `${name(before.weekday)} → ${name(after.weekday)}`,
      };
    }
    case 'sale.return':
      return {
        icon: Wallet,
        what: `took back items from sale ${text(after.receiptNo)} by ${text(after.salesperson)}`,
        change: [
          returnItemsText(after.items),
          refundText(after),
          after.defective === true ? 'defective' : null,
          after.requestId ? 'approved request' : 'by the Admin directly',
          entry.reason ? `Reason: ${entry.reason}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'customer.create':
      return {
        icon: Users,
        what: `added customer “${text(after.name)}”`,
        change: `Utang limit ${formatPeso(Number(after.creditLimit ?? 0))}`,
      };
    case 'customer.edit':
      return {
        icon: Users,
        what: `changed customer “${text(after.name)}”`,
        change: [
          before.name !== after.name ? `Name: ${text(before.name)} → ${text(after.name)}` : null,
          Number(before.creditLimit ?? 0) !== Number(after.creditLimit ?? 0)
            ? `Utang limit: ${formatPeso(Number(before.creditLimit ?? 0))} → ${formatPeso(Number(after.creditLimit ?? 0))}`
            : null,
          before.active !== after.active
            ? after.active === false
              ? 'Switched off for new utang'
              : 'Switched on for new utang'
            : null,
          after.contactChanged === true ? 'Phone or address' : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'credit.refund':
      return {
        icon: Wallet,
        what: `gave utang money back to ${text(after.name)}`,
        change: [
          `${formatPeso(Number(after.cash ?? after.amount ?? 0))} ${after.method === 'cash' ? 'cash, out of today’s drawer' : providerText(after.method)}`,
          after.reference ? `ref ${text(after.reference)}` : null,
          `the store owed ${formatPeso(-Number(after.balanceBefore ?? 0))} → ${formatPeso(Math.max(0, -Number(after.balanceAfter ?? 0)))}`,
          after.request ? 'approved request' : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'credit.payment':
      return {
        icon: Wallet,
        what: `took a utang payment from ${text(after.name)}`,
        change: [
          `${formatPeso(Number(after.paid ?? 0))} ${after.method === 'cash' ? 'cash, today’s drawer' : providerText(after.method)}`,
          after.reference ? `ref ${text(after.reference)}` : null,
          `owed ${formatPeso(Number(after.balanceBefore ?? 0))} → ${formatPeso(Number(after.balanceAfter ?? 0))}`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'sale.correct': {
      const items = (Array.isArray(after.items) ? after.items : []) as Record<string, unknown>[];
      const ewallet = (Array.isArray(after.ewallet) ? after.ewallet : []) as Record<
        string,
        unknown
      >[];
      const signed = (amount: number) => `${amount < 0 ? '−' : '+'}${formatPeso(Math.abs(amount))}`;
      const cash = Number(after.cash ?? 0);
      return {
        icon: Wallet,
        what: `corrected sale ${text(after.receiptNo)} by ${text(after.salesperson)}`,
        change: [
          `${formatPeso(Number(after.totalBefore ?? 0))} → ${formatPeso(Number(after.totalAfter ?? 0))}`,
          ...items.map((item) => `${text(item.name)} ${qtyText(item.from)} → ${qtyText(item.to)}`),
          cash !== 0 ? `${signed(cash)} cash, today’s drawer` : null,
          ...ewallet.map(
            (each) =>
              `${signed(Number(each.amount ?? 0))} ${providerText(each.method)}${each.reference ? `, ref ${text(each.reference)}` : ''}`,
          ),
          after.credit ? creditText(asObject(after.credit)) : null,
          after.requestId ? 'approved request' : 'by the Admin directly',
          entry.reason ? `Reason: ${entry.reason}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'sale.duplicateReference': {
      const others = Array.isArray(after.others) ? after.others.map(text).join(', ') : '';
      return {
        icon: CircleAlert,
        what: `sent offline sale ${text(after.receiptNo)} with a ${providerText(after.method)} reference already used`,
        change: [
          `Reference ${text(after.reference)}`,
          formatPeso(Number(after.amount ?? 0)),
          others && `also on sale ${others}`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'sale.void': {
      const cash = Number(after.cash ?? 0);
      const ewallet = Number(after.ewallet ?? 0);
      return {
        icon: Wallet,
        what: `voided sale ${text(after.receiptNo)} by ${text(after.salesperson)}`,
        change: [
          `Total ${formatPeso(Number(after.total ?? 0))}`,
          cash > 0 ? `${formatPeso(cash)} cash out of the drawer` : null,
          ewallet > 0
            ? `${formatPeso(ewallet)} GCash/Maya sent back, ref ${text(after.refundReference)}`
            : null,
          Number(after.credit ?? 0) > 0
            ? `${formatPeso(Number(after.credit))} off what ${text(after.customer)} owes`
            : null,
          after.requestId ? 'approved request' : 'by the Admin directly',
          entry.reason ? `Reason: ${entry.reason}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'products.export':
      return {
        icon: FileDown,
        what: 'exported the product list (CSV)',
        change: plural(after.rows, 'product'),
      };
    case 'category.create':
      return { icon: Tags, what: `added category “${text(after.name)}”`, change: '' };
    case 'supplier.create':
      return { icon: Truck, what: `added supplier “${text(after.name)}”`, change: '' };
    case 'payment.accountCreate':
      return {
        icon: Smartphone,
        what: `added ${providerText(after.provider)} account “${text(after.label)}”`,
        change: text(after.number),
      };
    case 'payment.accountUpdate': {
      const label = text(before.label);
      const fields = Object.keys(after).filter((key) => key !== 'active');
      const status =
        after.active === false ? 'deactivated' : after.active === true ? 'reactivated' : '';
      return {
        icon: Smartphone,
        what:
          status && fields.length === 0
            ? `${status} ${providerText(before.provider)} account “${label}”`
            : `changed ${providerText(before.provider)} account “${label}”`,
        change: [
          ...fields.map(
            (key) =>
              `${key === 'number' ? 'Number' : 'Label'}: ${text(before[key])} → ${text(after[key])}`,
          ),
          ...(status && fields.length > 0
            ? [status === 'deactivated' ? 'Deactivated' : 'Reactivated']
            : []),
        ].join(' · '),
      };
    }
    case 'deal.create':
      return {
        icon: Tags,
        what: `added deal “${text(after.name)}”`,
        change: dealText(after.kind, after.setSize, after.productIds, after.price),
      };
    case 'deal.update': {
      const name = text(before.name);
      const fields = Object.keys(after).filter((key) => key !== 'active');
      const status =
        after.active === false ? 'switched off' : after.active === true ? 'switched on' : '';
      const parts: string[] = [];
      if ('name' in after) parts.push(`Name: ${text(before.name)} → ${text(after.name)}`);
      if ('price' in after)
        parts.push(
          `Price: ${formatPeso(Number(before.price))} → ${formatPeso(Number(after.price))}`,
        );
      if ('setSize' in after) parts.push(`Set: ${text(before.setSize)} → ${text(after.setSize)}`);
      if ('productIds' in after || 'qtys' in after) parts.push('Products changed');
      if (status && fields.length > 0)
        parts.push(status === 'switched off' ? 'Switched off' : 'Switched on');
      return {
        icon: Tags,
        what: status && fields.length === 0 ? `${status} deal “${name}”` : `changed deal “${name}”`,
        change: parts.join(' · '),
      };
    }
    case 'discount.create':
      return {
        icon: Percent,
        what: `added discount “${text(after.name)}”`,
        change: `${discountAmount(after.kind, after.value)} · ${discountTarget(after.appliesTo, after.categoryIds, after.productIds)}`,
      };
    case 'discount.update': {
      const name = text(before.name);
      const fields = Object.keys(after).filter((key) => key !== 'active');
      const status =
        after.active === false ? 'switched off' : after.active === true ? 'switched on' : '';
      const parts: string[] = [];
      if ('name' in after) parts.push(`Name: ${text(before.name)} → ${text(after.name)}`);
      if ('kind' in after || 'value' in after) {
        parts.push(
          `Amount: ${discountAmount(before.kind ?? after.kind, before.value ?? after.value)} → ${discountAmount(after.kind ?? before.kind, after.value ?? before.value)}`,
        );
      }
      if ('appliesTo' in after || 'categoryIds' in after || 'productIds' in after) {
        parts.push(
          `Applies to: ${discountTarget(after.appliesTo ?? before.appliesTo, after.categoryIds ?? before.categoryIds, after.productIds ?? before.productIds)}`,
        );
      }
      if (status && fields.length > 0)
        parts.push(status === 'switched off' ? 'Switched off' : 'Switched on');
      return {
        icon: Percent,
        what:
          status && fields.length === 0
            ? `${status} discount “${name}”`
            : `changed discount “${name}”`,
        change: parts.join(' · '),
      };
    }
    case 'category.update':
    case 'supplier.update': {
      const kind = entry.action === 'category.update' ? 'category' : 'supplier';
      const label = text(before.label ?? after.name);
      const fields = Object.keys(after).filter((key) => key !== 'active');
      const status =
        after.active === false ? 'deactivated' : after.active === true ? 'reactivated' : '';
      return {
        icon: kind === 'category' ? Tags : Truck,
        what:
          status && fields.length === 0
            ? `${status} ${kind} “${label}”`
            : `changed ${kind} “${label}”`,
        change: [
          ...fields.map(
            (key) => `${CATALOG_LABELS[key] ?? key}: ${text(before[key])} → ${text(after[key])}`,
          ),
          ...(status && fields.length > 0
            ? [status === 'deactivated' ? 'Deactivated' : 'Reactivated']
            : []),
        ].join(' · '),
      };
    }
    case 'user.deactivate':
      return { icon: UserX, what: `deactivated ${target}`, change: entry.reason ?? '' };
    case 'user.reactivate':
      return { icon: UserCheck, what: `reactivated ${target}`, change: '' };
    case 'user.signOutEverywhere':
      return { icon: LogOut, what: `signed ${target} out of all devices`, change: '' };
    case 'user.passwordResetLink':
      return { icon: KeyRound, what: `made a password reset link for ${target}`, change: '' };
    case 'payroll.rate':
      return {
        icon: Wallet,
        what: `set ${text(after.name)}'s daily rate`,
        change: `${before.dailyRate == null ? 'none' : formatPeso(Number(before.dailyRate))} → ${formatPeso(Number(after.dailyRate))}`,
      };
    case 'payroll.advance':
      return {
        icon: Wallet,
        what: `recorded a cash advance of ${formatPeso(Number(after.amount))} for ${text(after.name)}`,
        change: [
          `Given ${shortDay(String(after.givenOn))}`,
          after.perRun == null
            ? 'all in the next pay run'
            : `${formatPeso(Number(after.perRun))} each pay run`,
          text(after.note),
        ].join(' · '),
      };
    case 'payroll.advanceCancel':
      return {
        icon: Wallet,
        what: `cancelled ${text(before.name)}'s cash advance of ${formatPeso(Number(before.amount))}`,
        change: entry.reason ? `Reason: ${entry.reason}` : '',
      };
    case 'payroll.runCreate':
      return {
        icon: Wallet,
        what: `started a pay run for ${shortDay(String(after.start))} – ${shortDay(String(after.end))}`,
        change: `${text(after.people)} people · net ${formatPeso(Number(after.net))}`,
      };
    case 'payroll.runDelete':
      return {
        icon: Wallet,
        what: `deleted the draft pay run for ${shortDay(String(before.start))} – ${shortDay(String(before.end))}`,
        change: '',
      };
    case 'payroll.lineAdd':
    case 'payroll.lineRemove': {
      const line = entry.action === 'payroll.lineAdd' ? after : before;
      const kind = line.kind === 'addition' ? 'an addition' : 'a deduction';
      return {
        icon: Wallet,
        what: `${entry.action === 'payroll.lineAdd' ? 'added' : 'removed'} ${kind} of ${formatPeso(Number(line.amount))} ${entry.action === 'payroll.lineAdd' ? 'to' : 'from'} ${text(line.name)}'s payslip`,
        change: [text(line.note), `${shortDay(String(line.start))} – ${shortDay(String(line.end))}`]
          .filter(Boolean)
          .join(' · '),
      };
    }
    case 'payroll.runFinalize':
      return {
        icon: Wallet,
        what: `finalized the pay run for ${shortDay(String(after.start))} – ${shortDay(String(after.end))}`,
        change: `${text(after.people)} people · net ${formatPeso(Number(after.net))}`,
      };
    case 'payroll.paid':
      return {
        icon: Wallet,
        what: `marked ${text(after.name)}'s payslip of ${formatPeso(Number(after.net))} paid`,
        change: [
          shortDay(String(after.paidOn)),
          after.method === 'gcash' ? 'GCash' : 'Cash',
          after.reference ? text(after.reference) : '',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'payroll.paidUndo':
      return {
        icon: Wallet,
        what: `took back the paid mark on ${text(before.name)}'s payslip of ${formatPeso(Number(before.net))}`,
        change: entry.reason ? `Reason: ${entry.reason}` : '',
      };
    case 'payroll.runReopen':
      return {
        icon: Wallet,
        what: `reopened the pay run for ${shortDay(String(before.start))} – ${shortDay(String(before.end))}`,
        change: entry.reason ? `Reason: ${entry.reason}` : '',
      };
    default:
      return { icon: ScrollText, what: entry.action, change: '' };
  }
}
