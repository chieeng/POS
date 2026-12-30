import Dexie, { liveQuery, type Table } from 'dexie';
import { isNetworkError } from '@/features/auth/authErrors';
import { getDeviceTag } from '@/lib/device';
import { callAs } from '@/lib/sending';

/**
 * The device outbox (SRS 2, NFR-02): what was made offline waits here until the server has
 * it: sales (build step 9), clock-ins and clock-outs (step 11). Each item keeps the id the
 * device gave it, so sending it twice is safe (POS-06).
 *
 * A sale made online is kept here too while it is on its way (`sendFirst`), so it is never lost
 * if the app closes or the answer never comes (the review of Dec 19, 2026, A5).
 *
 * Its own database, apart from the saved product list: signing out clears that list, never
 * this. Nothing in here is ever dropped (the Owner's decision of Oct 31, 2026): an item the
 * server refused leaves when a retry works, or when the Owner marks it resolved, with a reason.
 */
export type OutboxKind = 'sale' | 'clock_in' | 'clock_out';

export interface OutboxItem {
  /** The client-generated id of the sale or clock-in, also its key on the server. */
  id: string;
  kind: OutboxKind;
  /** Who made it: only their own session sends it. */
  uid: string;
  branchId: string;
  payload: Record<string, unknown>;
  madeAt: number;
  /**
   * waiting: not on the server yet. needsAttention: the server refused it; it stays on this
   * device until a retry works or the Owner marks it resolved, and the Owner is told through
   * the audit log (`reported`).
   */
  status: 'waiting' | 'needsAttention';
  attempts: number;
  /** Until then the payment screen is sending it itself, so the outbox leaves it alone. */
  busyUntil?: number;
  /** How often the server gave an answer nobody knows (see ODD_LIMIT). */
  oddAnswers?: number;
  error?: string;
  reported?: boolean;
}

class OutboxDb extends Dexie {
  items!: Table<OutboxItem, string>;

  constructor() {
    super('pos-outbox');
    this.version(1).stores({ items: 'id, uid, status, madeAt' });
  }
}

let db: OutboxDb | null = null;

function open(): OutboxDb {
  if (typeof indexedDB === 'undefined') throw new Error('This browser cannot keep data offline.');
  db ??= new OutboxDb();
  return db;
}

/**
 * Keeps something made offline until it is sent. Throws if the device cannot store it, so
 * the screen can say so instead of losing it.
 */
export async function addToOutbox(
  item: Pick<OutboxItem, 'id' | 'kind' | 'uid' | 'branchId' | 'payload'>,
): Promise<void> {
  await open().items.add({ ...item, madeAt: Date.now(), status: 'waiting', attempts: 0 });
  void syncOutbox(item.uid);
}

/**
 * What the server said to one item. `odd`: an answer this app doesn't know, so it is tried
 * again, but not for ever.
 */
export type SendResult = { sent: true } | { retry: true; odd?: string } | { rejected: string };

type Sender = (item: OutboxItem) => Promise<SendResult>;

const senders = new Map<OutboxKind, Sender>();

/** How one kind of item is sent; registered by the feature that makes them (checkout). */
export function registerSender(kind: OutboxKind, send: Sender): () => void {
  senders.set(kind, send);
  return () => {
    if (senders.get(kind) === send) senders.delete(kind);
  };
}

/**
 * The server's refusals that trying again cannot change. Everything else is tried again: a
 * server that is down or busy, a lost connection, two sales in each other's way, an ended
 * session, and 42501 (nobody was signed in when it arrived).
 */
const FINAL = new Set([
  // Sales (complete_sale)
  'invalid_input',
  'not_found',
  'cash_short',
  'receipt_taken',
  'duplicate_reference',
  // Only with internet (POS-14): from the outbox a sale goes as offline and is never refused so.
  'price_changed',
  'discount_changed',
  'deal_changed',
  // Clock-ins and clock-outs
  'tap_too_old',
  'already_clocked_in',
  'already_clocked_out',
  'not_clocked_in',
  'out_before_in',
  'outside_radius',
  'past_midnight',
  // Utang (CRED-01, CRED-02)
  'over_limit',
  'customer_not_found',
  'customer_inactive',
  'customer_required',
  'credit_offline',
  'feature_off',
]);

/** Sorts a failed send: refused for good (a known refusal), or to be tried again. */
export function sendFailure(error: unknown): SendResult {
  const { status, code, message } = (error ?? {}) as {
    status?: number;
    code?: string;
    message?: string;
  };
  const text = typeof message === 'string' ? message.trim() : '';
  if (FINAL.has(text)) return { rejected: text };
  const answered = status !== undefined && status >= 400 && status < 500;
  const passing =
    isNetworkError(error) ||
    status === 401 ||
    status === 408 ||
    status === 429 ||
    code === '42501' ||
    code?.startsWith('PGRST30') === true;
  return answered && !passing
    ? { retry: true, odd: (text || `Error ${status}`).slice(0, 200) }
    : { retry: true };
}

/**
 * After this many unknown answers (about 10 minutes), an item counts as refused: otherwise it
 * would keep the person from signing out, and the phone from updating, for ever. It stays on
 * the phone and can be tried again.
 */
export const ODD_LIMIT = 20;

/** How long the payment screen may take to send a sale itself before the outbox takes over. */
const BUSY_MS = 30_000;

/** The phone can't keep anything, and the server didn't answer: nobody knows if it was saved. */
export class NotKept extends Error {}

/**
 * Sends something with the customer still there: kept on the phone first, then sent, and gone
 * from the phone once the server has it. 'waiting': no answer, so the outbox goes on with it.
 * Throws the server's own error when it was refused (nothing is kept: the person can correct it
 * and try again), and NotKept when the phone can't keep it and no answer came. `onPhone: false`:
 * it may not wait on the phone (utang), so no answer is NotKept too.
 */
export async function sendFirst(
  item: Pick<OutboxItem, 'id' | 'kind' | 'uid' | 'branchId' | 'payload'>,
  send: () => Promise<unknown>,
  { onPhone = true }: { onPhone?: boolean } = {},
): Promise<'sent' | 'waiting'> {
  const now = Date.now();
  sendingHere.add(item.id);
  const kept = await (async () => {
    if (!onPhone) return false;
    await open().items.put({
      ...item,
      madeAt: now,
      status: 'waiting',
      attempts: 1,
      busyUntil: now + BUSY_MS,
    });
    return true;
  })().catch(() => false);
  // If this fails the outbox sends it once more, which is safe.
  const forget = async () => {
    if (kept) await open().items.delete(item.id);
  };
  try {
    await send();
  } catch (error) {
    if ('rejected' in sendFailure(error)) {
      await forget().catch(() => undefined);
      throw error;
    }
    if (!kept) throw new NotKept();
    await open()
      .items.update(item.id, { busyUntil: 0 })
      .catch(() => undefined);
    void syncOutbox(item.uid);
    return 'waiting';
  } finally {
    sendingHere.delete(item.id);
  }
  await forget().catch(() => undefined);
  return 'sent';
}

// Being sent by this page right now; anything else still marked busy was cut off (the app closed
// or was reloaded while it said "Saving").
const sendingHere = new Set<string>();
const cutOff = new Set<string>();

/**
 * True, once, if this person's last sale was cut off while it was being saved. It is safe in the
 * outbox, so the cart must not be rung up again.
 */
export async function takeCutOffSale(uid: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  try {
    const items = open().items;
    const found = (await items.where('uid').equals(uid).toArray()).filter(
      (item) => item.kind === 'sale' && (item.busyUntil ?? 0) > 0 && !sendingHere.has(item.id),
    );
    await Promise.all(found.map((item) => items.update(item.id, { busyUntil: 0 })));
    const any = found.length > 0 || cutOff.has(uid);
    cutOff.delete(uid);
    if (found.length > 0) void syncOutbox(uid);
    return any;
  } catch {
    return false;
  }
}

let running: Promise<void> | null = null;
let queued: Promise<void> | null = null;

/**
 * Sends this user's waiting items, oldest first, one at a time. Stops at the first item that
 * got no answer (the connection is likely down), and reports items the server refused
 * so the Owner sees them. Safe to call often: one run at a time, and a call during a run gets
 * one more run after it, so an item added meanwhile is not left for the next timer.
 */
export function syncOutbox(uid: string): Promise<void> {
  if (running) {
    queued ??= running.then(() => {
      queued = null;
      return syncOutbox(uid);
    });
    return queued;
  }
  running = (async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const items = open().items;
    const askedOk = await forgetResolved(uid).then(
      () => true,
      () => false,
    );
    const mine = (await items.where('uid').equals(uid).sortBy('madeAt')).filter(
      (item) =>
        item.status === 'waiting' &&
        (item.busyUntil ?? 0) <= Date.now() &&
        // Tried again, but the Owner may have entered it by hand: ask first.
        (askedOk || !item.reported),
    );
    // A time out must not arrive before its time in.
    let clockHeld = false;
    for (const item of mine) {
      const send = senders.get(item.kind);
      if (!send) continue;
      if (clockHeld && item.kind !== 'sale') continue;
      const result = await send(item).catch(sendFailure);
      const attempts = item.attempts + 1;
      if (item.kind === 'sale' && (item.busyUntil ?? 0) > 0) cutOff.add(uid);
      if ('sent' in result) {
        await items.delete(item.id);
      } else if ('rejected' in result) {
        await items.update(item.id, { status: 'needsAttention', error: result.rejected, attempts });
      } else if (result.odd === undefined) {
        await items.update(item.id, { attempts });
        break;
      } else {
        // The server is there and answers, so the others can go.
        const oddAnswers = (item.oddAnswers ?? 0) + 1;
        await items.update(item.id, {
          attempts,
          oddAnswers,
          ...(oddAnswers >= ODD_LIMIT
            ? { status: 'needsAttention' as const, error: result.odd }
            : {}),
        });
        if (item.kind !== 'sale') clockHeld = true;
      }
    }
    await reportRefused(uid);
  })()
    .catch(() => undefined)
    .finally(() => {
      running = null;
    });
  return running;
}

// The audit log takes at most 20 KB of what was entered (report_unsent).
const MAX_REPORTED = 19_000;

async function reportRefused(uid: string) {
  const items = open().items;
  const refused = (await items.where('uid').equals(uid).toArray()).filter(
    (item) => item.status === 'needsAttention' && !item.reported,
  );
  for (const item of refused) {
    const entry =
      JSON.stringify(item.payload).length > MAX_REPORTED
        ? { note: 'Too large to copy here; it is kept on the device.' }
        : item.payload;
    try {
      await callAs(uid, 'report_unsent', {
        p_item_id: item.id,
        p_kind: item.kind,
        p_error: item.error ?? 'Refused.',
        p_made_at: new Date(item.madeAt).toISOString(),
        p_payload: entry,
        p_device_tag: getDeviceTag(),
      });
    } catch {
      // Not sent now: the next run tries again.
      return;
    }
    await items.update(item.id, { reported: true });
  }
}

// How often a phone with refused items asks whether the Owner dealt with them.
export const RESOLVED_EVERY_MS = 5 * 60_000;
let askedResolved = 0;

/**
 * Items the Owner marked resolved, with a reason, in the audit log: they leave this phone. Asked
 * before anything is sent, so a retry never adds a sale the Owner already entered by hand.
 */
async function forgetResolved(uid: string) {
  const items = open().items;
  const known = (await items.toArray()).filter((item) => item.reported);
  const retried = known.some((item) => item.status === 'waiting');
  if (known.length === 0) return;
  if (!retried && Date.now() - askedResolved < RESOLVED_EVERY_MS) return;
  const answer = await callAs(uid, 'resolved_unsent', {
    p_item_ids: known.slice(0, 500).map((item) => item.id),
  });
  askedResolved = Date.now();
  if (Array.isArray(answer)) await items.bulkDelete(answer.map(String));
}

/** The items on this phone the server refused (anyone's), live, oldest first. */
export function watchRefused(onChange: (items: OutboxItem[]) => void): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const subscription = liveQuery(async () =>
    (await open().items.orderBy('madeAt').toArray()).filter(
      (item) => item.status === 'needsAttention',
    ),
  ).subscribe({ next: onChange, error: () => undefined });
  return () => subscription.unsubscribe();
}

/** Tries a refused item again: it waits like any other, and goes out at once when online. */
export async function retryRefused(item: Pick<OutboxItem, 'id' | 'uid'>): Promise<void> {
  await open().items.update(item.id, { status: 'waiting', error: undefined, oddAnswers: 0 });
  await syncOutbox(item.uid);
}

export interface OutboxCounts {
  /** This user's items not on the server yet. */
  waiting: number;
  /** Items on this device the server refused (anyone's): they stay until dealt with. */
  needsAttention: number;
}

/** Live counts for the connection pill and the sign-out check, across tabs. */
export function watchOutbox(uid: string, onChange: (counts: OutboxCounts) => void): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const subscription = liveQuery(async () => {
    const all = await open().items.toArray();
    return {
      waiting: all.filter((item) => item.uid === uid && item.status === 'waiting').length,
      needsAttention: all.filter((item) => item.status === 'needsAttention').length,
    };
  }).subscribe({ next: onChange, error: () => undefined });
  return () => subscription.unsubscribe();
}

/**
 * One item, live: `null` once it is sent (sent items leave the outbox), else its status and,
 * when refused, the server's reason. For the slip of a sale made offline.
 */
export function watchOutboxItem(
  id: string,
  onChange: (item: Pick<OutboxItem, 'status' | 'error'> | null) => void,
): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const subscription = liveQuery(async () => {
    const item = await open().items.get(id);
    return item ? { status: item.status, error: item.error } : null;
  }).subscribe({ next: onChange, error: () => undefined });
  return () => subscription.unsubscribe();
}

/**
 * This user's sales still on this device (waiting, or refused for good), live, oldest first:
 * sales history shows them until the server has them.
 */
export function watchOutboxSales(uid: string, onChange: (items: OutboxItem[]) => void): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const subscription = liveQuery(async () =>
    (await open().items.where('uid').equals(uid).sortBy('madeAt')).filter(
      (item) => item.kind === 'sale',
    ),
  ).subscribe({ next: onChange, error: () => undefined });
  return () => subscription.unsubscribe();
}

/** This user's clock-in and clock-out taps still on this device, live (step 11). */
export function watchOutboxClock(uid: string, onChange: (items: OutboxItem[]) => void): () => void {
  if (typeof indexedDB === 'undefined') return () => undefined;
  const subscription = liveQuery(async () =>
    (await open().items.where('uid').equals(uid).sortBy('madeAt')).filter(
      (item) => item.kind === 'clock_in' || item.kind === 'clock_out',
    ),
  ).subscribe({ next: onChange, error: () => undefined });
  return () => subscription.unsubscribe();
}

/** This user's items not on the server yet: while there are any, they may not sign out. */
export async function countWaiting(uid: string): Promise<number> {
  if (typeof indexedDB === 'undefined') return 0;
  try {
    return (await open().items.where('uid').equals(uid).toArray()).filter(
      (item) => item.status === 'waiting',
    ).length;
  } catch {
    return 0;
  }
}

/** Test only: forget everything. */
export async function resetOutboxForTests(): Promise<void> {
  await open().items.clear();
  askedResolved = 0;
  sendingHere.clear();
  cutOff.clear();
}
