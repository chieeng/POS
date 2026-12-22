import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addToOutbox,
  countWaiting,
  NotKept,
  ODD_LIMIT,
  registerSender,
  resetOutboxForTests,
  retryRefused,
  sendFirst,
  sendFailure,
  syncOutbox,
  takeCutOffSale,
  watchOutbox,
  watchOutboxItem,
  watchRefused,
  type OutboxCounts,
  type OutboxItem,
  type SendResult,
} from './outbox';
import { clearOfflineCache } from './offlineCache';
import { rpcAnswer, sessionOf } from '@/test/rpc';

const rpc = vi.hoisted(() => vi.fn());
const live = vi.hoisted(() => ({ uid: 'u1' as string | undefined }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: () => sessionOf(live.uid) },
    rpc: (...args: unknown[]) => rpcAnswer(rpc(...args)),
  },
}));
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'A1B2' }));

const sale = (id: string, uid = 'u1') => ({
  id,
  kind: 'sale' as const,
  uid,
  branchId: 'main',
  payload: { total: 45 },
});

let stop: (() => void) | undefined;

beforeEach(async () => {
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
  // Offline while items are added, so nothing sends before the test says so.
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  await resetOutboxForTests();
});

afterEach(() => {
  stop?.();
  stop = undefined;
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
});

function goOnline() {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
}

describe('the device outbox (NFR-02)', () => {
  it('sends waiting items oldest first and forgets them once the server has them', async () => {
    await addToOutbox(sale('s1'));
    await addToOutbox(sale('s2'));
    const sent: string[] = [];
    stop = registerSender('sale', async (item) => {
      sent.push(item.id);
      return { sent: true };
    });
    goOnline();
    await syncOutbox('u1');
    expect(sent).toEqual(['s1', 's2']);
    expect(await countWaiting('u1')).toBe(0);
  });

  it('keeps an item that could not be sent, and stops trying until the next run', async () => {
    await addToOutbox(sale('s1'));
    await addToOutbox(sale('s2'));
    const send = vi.fn(async (): Promise<SendResult> => ({ retry: true }));
    stop = registerSender('sale', send);
    goOnline();
    await syncOutbox('u1');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await countWaiting('u1')).toBe(2);
  });

  it('sends only the signed-in user’s items', async () => {
    await addToOutbox(sale('mine', 'u1'));
    await addToOutbox(sale('theirs', 'u2'));
    const sent: string[] = [];
    stop = registerSender('sale', async (item) => {
      sent.push(item.id);
      return { sent: true };
    });
    goOnline();
    await syncOutbox('u1');
    expect(sent).toEqual(['mine']);
    expect(await countWaiting('u2')).toBe(1);
  });

  it('never drops an item the server refuses: it needs attention, and the Owner is told', async () => {
    await addToOutbox(sale('s1'));
    stop = registerSender('sale', async () => ({ rejected: 'The drawer is closed.' }));
    goOnline();
    await syncOutbox('u1');

    expect(await countWaiting('u1')).toBe(0);
    expect(rpc).toHaveBeenCalledWith(
      'report_unsent',
      expect.objectContaining({
        p_item_id: 's1',
        p_kind: 'sale',
        p_error: 'The drawer is closed.',
        p_payload: { total: 45 },
        p_device_tag: 'A1B2',
      }),
    );

    const counts: OutboxCounts[] = [];
    const unwatch = watchOutbox('u1', (next) => counts.push(next));
    await vi.waitFor(() => expect(counts.at(-1)).toEqual({ waiting: 0, needsAttention: 1 }));
    unwatch();

    // Reported once: a later run does not report it again.
    await syncOutbox('u1');
    expect(rpc.mock.calls.filter(([fn]) => fn === 'report_unsent')).toHaveLength(1);
  });

  it('tries the report again later if it could not be sent', async () => {
    rpc.mockResolvedValueOnce({ error: { message: 'Failed to fetch' } });
    await addToOutbox(sale('s1'));
    stop = registerSender('sale', async () => ({ rejected: 'Refused.' }));
    goOnline();
    await syncOutbox('u1');
    await syncOutbox('u1');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('does nothing offline', async () => {
    await addToOutbox(sale('s1'));
    const send = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    stop = registerSender('sale', send);
    await syncOutbox('u1');
    expect(send).not.toHaveBeenCalled();
  });

  it('watches one item: waiting, then gone once sent (for the slip)', async () => {
    await addToOutbox(sale('s1'));
    const seen: unknown[] = [];
    const unwatch = watchOutboxItem('s1', (item) => seen.push(item));
    await vi.waitFor(() => expect(seen.at(-1)).toEqual({ status: 'waiting', error: undefined }));
    stop = registerSender('sale', async () => ({ sent: true }));
    goOnline();
    await syncOutbox('u1');
    await vi.waitFor(() => expect(seen.at(-1)).toBeNull());
    unwatch();
  });

  it('survives sign-out: clearing the saved product list leaves the outbox alone', async () => {
    await addToOutbox(sale('s1'));
    await clearOfflineCache();
    expect(await countWaiting('u1')).toBe(1);
  });
});

describe('sendFailure', () => {
  it('tries again on no connection, a server problem or an expired token', () => {
    expect(sendFailure(new TypeError('Failed to fetch'))).toEqual({ retry: true });
    expect(sendFailure({ status: 503, message: 'Service Unavailable' })).toEqual({ retry: true });
    expect(sendFailure({ status: 429 })).toEqual({ retry: true });
    expect(sendFailure({ status: 401, message: 'JWT expired' })).toEqual({ retry: true });
  });

  // The review of Dec 19, 2026 (A2): only the refusals the server is known to give are final.
  it('treats a known refusal as final, with its code', () => {
    expect(sendFailure({ status: 400, code: 'P0001', message: 'cash_short' })).toEqual({
      rejected: 'cash_short',
    });
  });
  it('tries again when nobody was signed in, or the answer is unknown', () => {
    expect(sendFailure({ status: 403, code: '42501', message: 'No access.' })).toEqual({
      retry: true,
    });
    expect(sendFailure({ status: 400, message: 'New rule.' })).toEqual({
      retry: true,
      odd: 'New rule.',
    });
  });
});

/** The phone's items the server refused, right now. */
const refused = () =>
  new Promise<OutboxItem[]>((resolve) => {
    const unwatch = watchRefused((items) => {
      resolve(items);
      setTimeout(() => unwatch());
    });
  });

describe('an answer nobody knows (A2)', () => {
  it('does not hold back the next sale, and is given up on after a while, never dropped', async () => {
    await addToOutbox(sale('odd'));
    await addToOutbox(sale('fine'));
    const sent: string[] = [];
    stop = registerSender('sale', async (item) => {
      if (item.id === 'odd') return { retry: true, odd: 'division by zero' };
      sent.push(item.id);
      return { sent: true };
    });
    goOnline();
    await syncOutbox('u1');
    expect(sent).toEqual(['fine']);
    expect(await countWaiting('u1')).toBe(1);
    for (let i = 1; i < ODD_LIMIT; i += 1) await syncOutbox('u1');
    // It no longer keeps the person from signing out, and the Owner is told.
    expect(await countWaiting('u1')).toBe(0);
    expect(await refused()).toMatchObject([{ id: 'odd', error: 'division by zero' }]);
    expect(rpc).toHaveBeenCalledWith(
      'report_unsent',
      expect.objectContaining({ p_item_id: 'odd' }),
    );
  });

  it('a server that is down for hours never counts as a refusal', async () => {
    await addToOutbox(sale('s1'));
    stop = registerSender('sale', async () => ({ retry: true }));
    goOnline();
    for (let i = 0; i < ODD_LIMIT + 5; i += 1) await syncOutbox('u1');
    expect(await countWaiting('u1')).toBe(1);
  });

  it('a time out never goes before its time in', async () => {
    await addToOutbox({ ...sale('in'), kind: 'clock_in' });
    await addToOutbox({ ...sale('out'), kind: 'clock_out' });
    const out = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    const stopIn = registerSender('clock_in', async () => ({ retry: true, odd: 'x' }));
    const stopOut = registerSender('clock_out', out);
    goOnline();
    await syncOutbox('u1');
    expect(out).not.toHaveBeenCalled();
    stopIn();
    stopOut();
  });
});

describe('a way out for what the server refused (A4)', () => {
  async function refuse(id: string) {
    await addToOutbox(sale(id));
    const off = registerSender('sale', async () => ({ rejected: 'Refused.' }));
    goOnline();
    await syncOutbox('u1');
    off();
  }

  it('try again sends it, and it leaves the phone', async () => {
    await refuse('s1');
    const [item] = await refused();
    stop = registerSender('sale', async () => ({ sent: true }));
    rpc.mockResolvedValue({ data: [], error: null });
    await retryRefused(item!);
    expect(await refused()).toEqual([]);
    expect(await countWaiting('u1')).toBe(0);
  });

  it('what the Owner marked resolved leaves the phone and is never sent again', async () => {
    await refuse('s1');
    const [item] = await refused();
    const send = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    stop = registerSender('sale', send);
    rpc.mockResolvedValue({ data: ['s1'], error: null });
    await retryRefused(item!);
    expect(rpc).toHaveBeenLastCalledWith('resolved_unsent', { p_item_ids: ['s1'] });
    expect(send).not.toHaveBeenCalled();
    expect(await refused()).toEqual([]);
    expect(await countWaiting('u1')).toBe(0);
  });

  it('if the phone cannot ask, a retried item waits, and new sales still go', async () => {
    await refuse('s1');
    const [item] = await refused();
    await addToOutbox(sale('new'));
    const sent: string[] = [];
    stop = registerSender('sale', async (each) => {
      sent.push(each.id);
      return { sent: true };
    });
    rpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' }, status: 0 });
    await retryRefused(item!);
    expect(sent).toEqual(['new']);
    expect(await countWaiting('u1')).toBe(1);
  });
});

describe('a sale on its way (A5)', () => {
  const held = async (id: string) => {
    let found: unknown;
    const unwatch = watchOutboxItem(id, (item) => (found = item));
    await vi.waitFor(() => expect(found).not.toBeUndefined());
    unwatch();
    return found;
  };

  it('is on the phone before it is sent, and the outbox leaves it alone meanwhile', async () => {
    goOnline();
    const background = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    stop = registerSender('sale', background);
    const result = await sendFirst(sale('s1'), async () => {
      expect(await held('s1')).toMatchObject({ status: 'waiting' });
      await syncOutbox('u1');
      // Being sent by this page: not cut off.
      expect(await takeCutOffSale('u1')).toBe(false);
    });
    expect(result).toBe('sent');
    expect(background).not.toHaveBeenCalled();
    expect(await held('s1')).toBeNull();
  });

  it('no answer: it waits, and the outbox takes it over at once', async () => {
    goOnline();
    const background = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    stop = registerSender('sale', background);
    const result = await sendFirst(sale('s1'), () =>
      Promise.reject(new TypeError('Failed to fetch')),
    );
    expect(result).toBe('waiting');
    await vi.waitFor(() => expect(background).toHaveBeenCalledTimes(1));
  });

  it('refused: nothing is kept, and the caller gets the reason', async () => {
    goOnline();
    const error = { status: 400, message: 'duplicate_reference' };
    await expect(sendFirst(sale('s1'), () => Promise.reject(error))).rejects.toBe(error);
    expect(await held('s1')).toBeNull();
  });

  it('utang never waits on the phone: no answer says so, and nothing is kept or sent later', async () => {
    goOnline();
    const background = vi.fn(async (): Promise<SendResult> => ({ sent: true }));
    stop = registerSender('sale', background);
    await expect(
      sendFirst(sale('s1'), () => Promise.reject(new TypeError('Failed to fetch')), {
        onPhone: false,
      }),
    ).rejects.toBeInstanceOf(NotKept);
    expect(await held('s1')).toBeNull();
    expect(background).not.toHaveBeenCalled();
  });

  it('a phone that cannot keep anything still sells online, but says when it is unsure', async () => {
    goOnline();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('full');
    });
    await expect(sendFirst(sale('s1'), async () => undefined)).resolves.toBe('sent');
    await expect(
      sendFirst(sale('s2'), () => Promise.reject(new TypeError('Failed to fetch'))),
    ).rejects.toBeInstanceOf(NotKept);
    put.mockRestore();
  });
});
