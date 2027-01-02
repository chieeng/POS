import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';
import { STOCK_FRACTIONAL, type Product } from '@/features/catalog/data';
import { deletePhotoFiles } from '@/features/catalog/photos';

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';
export type RequestType =
  | 'product_edit'
  | 'stock_adjustment'
  | 'stock_in_correction'
  | 'sale_void'
  | 'sale_return'
  | 'attendance_fix'
  | 'stock_count'
  | 'sale_correction'
  | 'credit_over_limit'
  | 'credit_refund';

/** SRS 3.9: one approval request. */
export interface ApprovalRequest {
  id: string;
  type: RequestType;
  /** The product (product_edit, stock_adjustment), stock-in (stock_in_correction) or sale (sale_void). */
  targetId: string;
  /** The product, for the types that target one; empty otherwise. */
  productId: string;
  /** The requested fields as they were when the request was made. */
  before: Record<string, unknown>;
  /** The same fields as requested. */
  after: Record<string, unknown>;
  reason: string;
  requestedBy: string;
  status: RequestStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  ownerNote: string | null;
  createdAt: Date;
}

type Row = Record<string, unknown>;

const toObject = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const TYPES: RequestType[] = [
  'product_edit',
  'stock_adjustment',
  'stock_in_correction',
  'sale_void',
  'sale_return',
  'attendance_fix',
  'stock_count',
  'sale_correction',
  'credit_over_limit',
  'credit_refund',
];

export const toRequest = (row: Row): ApprovalRequest => ({
  id: String(row.id ?? ''),
  type: TYPES.includes(row.type as RequestType) ? (row.type as RequestType) : 'product_edit',
  targetId: String(row.target_id ?? ''),
  productId: row.target_type === 'product' ? String(row.target_id ?? '') : '',
  before: toObject(row.before),
  after: toObject(row.after),
  reason: String(row.reason ?? ''),
  requestedBy: String(row.requested_by ?? ''),
  status: (row.status as RequestStatus) ?? 'pending',
  decidedBy: typeof row.decided_by === 'string' ? row.decided_by : null,
  decidedAt: typeof row.decided_at === 'string' ? new Date(row.decided_at) : null,
  ownerNote: typeof row.owner_note === 'string' ? row.owner_note : null,
  createdAt: new Date(String(row.created_at)),
});

/**
 * The requests this user may see, newest first: every request of the branch for the Owner,
 * their own for anyone else (Row Level Security decides). Pending ones are always loaded.
 * `off`: nothing is asked or watched, for the view-only Owner, who has none.
 */
export function useApprovalRequests(count = 100, off = false) {
  return useLiveRows({
    table: 'approval_requests',
    queryKey: `${count}|${off}`,
    live: !off,
    load: async () => {
      if (off) return { data: [], error: null };
      const columns =
        'id, type, target_type, target_id, before, after, reason, requested_by, status, decided_by, decided_at, owner_note, created_at';
      const pending = await supabase
        .from('approval_requests')
        .select(columns)
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(300);
      if (pending.error) return { data: null, error: pending.error };
      const decided = await supabase
        .from('approval_requests')
        .select(columns)
        .neq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(count);
      if (decided.error) return { data: null, error: decided.error };
      return { data: [...(pending.data as Row[]), ...(decided.data as Row[])], error: null };
    },
    map: toRequest,
  });
}

/** The product's value for a request field, in the same form the request stores it. */
export function currentValue(product: Product, key: string): unknown {
  switch (key) {
    case 'sku':
      return product.sku;
    case 'name':
      return product.name;
    case 'category_id':
      return product.categoryId;
    case 'unit':
      return product.unit;
    case 'sell_price':
      return product.sellPrice;
    case 'reorder_level':
      return product.reorderLevel;
    case 'active':
      return product.active;
    case 'photo_key':
      return product.photoKey;
    default:
      return undefined;
  }
}

const same = (a: unknown, b: unknown) =>
  typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : a === b;

/**
 * The Owner can only reject an outdated request. A product edit is outdated when a requested
 * field changed since; a stock-in correction when that stock-in was corrected since. An
 * adjustment never is (the server checks the stock again when it is approved).
 */
export function isOutdated(
  request: ApprovalRequest,
  product: Product | undefined,
  receiptCorrected = false,
): boolean {
  if (request.type === 'stock_in_correction') return receiptCorrected;
  if (request.type !== 'product_edit' || !product) return false;
  return Object.keys(request.before).some(
    (key) => !same(currentValue(product, key), request.before[key]),
  );
}

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.rpc(fn, { ...args, p_device_tag: getDeviceTag() });
  if (error) throw error;
  return data;
}

/** PROD-04: Special Sales asks the Owner to change a product. Nothing changes until decided. */
export const requestProductChange = (
  productId: string,
  changes: Record<string, unknown>,
  reason: string,
) =>
  call('request_product_change', {
    p_product_id: productId,
    p_changes: changes,
    p_reason: reason,
  });

export const withdrawRequest = (id: string) => call('withdraw_request', { p_id: id });

/**
 * APPR-03, APPR-04: the Owner approves (applies the change) or rejects, with a note. Approving a
 * void of a sale paid partly by GCash or Maya takes the reference of the refund sent (POS-10).
 */
export const decideApproval = (
  id: string,
  approve: boolean,
  note: string,
  refundReference: string | null = null,
) =>
  call('decide_approval', {
    p_id: id,
    p_approve: approve,
    p_note: note.trim() || null,
    p_refund_reference: refundReference?.trim() || null,
  });

/** What a void request gives back: cash out of today's drawer, GCash/Maya sent by the Owner. */
/** What a return request gives back, and how (POS-10). */
export const returnRefund = (request: ApprovalRequest) => ({
  refund: Number(request.after.refund ?? 0),
  cashRefund:
    request.after.cashRefund === null || request.after.cashRefund === undefined
      ? null
      : Number(request.after.cashRefund),
  method: String(request.after.method ?? 'cash') as 'cash' | 'gcash' | 'maya' | 'credit',
  defective: request.after.defective === true,
  late: request.after.late === true,
  items: (Array.isArray(request.after.items) ? request.after.items : []) as {
    name?: string;
    unit?: string;
    qty?: number;
    refund?: number;
    condition?: string;
  }[],
});

export const voidRefund = (request: ApprovalRequest) => ({
  cash: Number(request.after.cash ?? 0),
  ewallet: Number(request.after.ewallet ?? 0),
  /** Off what the customer owes; no money moves. */
  credit: Number(request.after.credit ?? 0),
  customer: typeof request.after.customer === 'string' ? request.after.customer : 'the customer',
});

/** CRED-02: one utang sale over a customer's limit, as it was when asked. */
export const overLimitRequest = (request: ApprovalRequest) => ({
  customer: String(request.after.customer ?? ''),
  balance: Number(request.before.balance ?? 0),
  limit: Number(request.before.creditLimit ?? 0),
  amount: Number(request.after.amount ?? 0),
});

/** Utang money given back: what the store owes the customer, and how (Dec 23, 2026). */
export const refundRequest = (request: ApprovalRequest) => ({
  customer: String(request.after.customer ?? ''),
  amount: Number(request.after.amount ?? 0),
  method: (['cash', 'gcash', 'maya'].includes(String(request.after.method))
    ? String(request.after.method)
    : 'cash') as 'cash' | 'gcash' | 'maya',
});

/** The money a request is about, shown on its row even when the details are closed (SRS 7.2). */
export function requestAmount(request: ApprovalRequest): number | null {
  switch (request.type) {
    case 'sale_void': {
      const back = voidRefund(request);
      return Math.round((back.cash + back.ewallet + back.credit) * 100) / 100;
    }
    case 'sale_return':
      // Cash is given in whole pesos: the amount that leaves the drawer.
      return returnRefund(request).method === 'cash'
        ? (returnRefund(request).cashRefund ?? returnRefund(request).refund)
        : returnRefund(request).refund;
    case 'credit_over_limit':
      return overLimitRequest(request).amount;
    case 'credit_refund':
      return refundRequest(request).amount;
    default:
      return null;
  }
}

/**
 * After a product change request is closed, deletes the photo files nothing shows any more:
 * the replaced photo when approved, the proposed one when rejected or withdrawn (PROD-07).
 */
export function cleanUpRequestPhoto(
  request: ApprovalRequest,
  outcome: 'approved' | 'rejected' | 'withdrawn',
): void {
  if (request.type !== 'product_edit' || !('photo_key' in request.after)) return;
  void deletePhotoFiles(
    request.productId,
    outcome === 'approved' ? request.before.photo_key : request.after.photo_key,
  );
}

export function describeApprovalError(error: unknown): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  switch (message) {
    case 'no_change':
      return 'Change at least one thing first.';
    case 'request_pending':
      return 'Withdraw your waiting request first.';
    case 'customer_inactive':
      return 'Customer is off for utang. Reject it.';
    case 'feature_off':
      return 'Turn it on in Features first, or reject.';
    case 'request_outdated':
      return 'It changed since. You can only reject it.';
    case 'duplicate_reference':
      return 'Reference is on another sale. Reject it.';
    case 'refund_reference_required':
      return 'Type the refund’s GCash/Maya reference.';
    case 'out_before_in':
      return 'The time out must be after the time in.';
    case 'payroll_locked':
      return 'Day is in a finalized pay run. Reopen it.';
    case 'drawer_not_open':
      return 'Open today’s drawer first.';
    case 'stock_negative':
      return 'Not enough stock. Reject it, or adjust.';
    case 'request_closed':
      return 'Already decided or withdrawn.';
    case 'sku_taken':
      return 'Another product already uses this SKU.';
    case 'category_inactive':
      return 'Inactive category. Choose another.';
    case 'stock_fractional':
      return STOCK_FRACTIONAL;
    case 'invalid_input':
      return 'Some details are not valid. Check them.';
    case 'photo_missing':
      return 'The photo didn’t upload. Try again.';
    case 'not_found':
      return 'No longer here. Reload the page.';
  }
  if (code === '42501') return 'This account cannot do that.';
  if (typeof message === 'string' && /failed to fetch|networkerror|load failed/i.test(message)) {
    return 'No internet. Connect and try again.';
  }
  return 'Something went wrong. Try again.';
}

export const formatWhen = (when: Date) =>
  when.toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** "Dec 22", for a row that only needs the day. */
export const formatDay = (when: Date) =>
  when.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });

/** One line at the top for the requests that can no longer be approved; each card is marked. */
export function outdatedNotice(outdated: ApprovalRequest[], act: 'Reject' | 'Withdraw') {
  if (outdated.length === 0) return null;
  if (outdated.length > 1) return `${outdated.length} requests are outdated. ${act} them.`;
  return outdated[0]!.type === 'stock_in_correction'
    ? `The stock-in changed since. ${act} it.`
    : `The product changed since. ${act} it.`;
}
