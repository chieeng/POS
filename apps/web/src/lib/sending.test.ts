// @vitest-environment node
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * A2 and A3 of the review of Dec 19, 2026, with the real Supabase client and a fake fetch: the
 * errors below are what the library really hands over, not objects typed by hand.
 */
const net = vi.hoisted(() => ({
  client: null as unknown,
  /** What the server answers to an rpc call. */
  answer: null as (() => Promise<Response>) | null,
  /** What the server answers to a token refresh. */
  refresh: null as (() => Promise<Response>) | null,
  calls: [] as { url: string; auth: string | null }[],
}));

vi.mock('@/lib/supabase', () => ({
  get supabase() {
    return net.client;
  },
}));
vi.mock('@/lib/device', () => ({ getDeviceTag: () => 'A1B2' }));

const { sendFailure } = await import('./outbox');
const { callAs, SEND_LIMIT_MS } = await import('./sending');
const { sendSale } = await import('@/features/sales/data');

const ANON = 'public-anon-key';
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const token = (uid: string, exp: number) =>
  `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub: uid, exp, role: 'authenticated' })}.c2ln`;

/** A phone that holds this person's session, ending in `seconds` (negative: already over). */
function phone(uid: string | null, seconds = 3600) {
  const store = new Map<string, string>();
  const expires_at = Math.floor(Date.now() / 1000) + seconds;
  if (uid) {
    store.set(
      'pos.auth',
      JSON.stringify({
        access_token: token(uid, expires_at),
        refresh_token: 'refresh',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at,
        user: { id: uid, aud: 'authenticated', app_metadata: {}, user_metadata: {} },
      }),
    );
  }
  net.client = createClient('http://store.test', ANON, {
    auth: {
      storageKey: 'pos.auth',
      autoRefreshToken: false,
      persistSession: true,
      detectSessionInUrl: false,
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
      },
    },
    global: {
      fetch: async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('/auth/v1/token')) return net.refresh!();
        net.calls.push({ url, auth: new Headers(init?.headers).get('Authorization') });
        return net.answer!();
      },
    },
  });
}

const item = {
  id: 's1',
  kind: 'sale' as const,
  uid: 'u1',
  branchId: 'main',
  payload: { id: 's1', total: 45 },
  madeAt: 0,
  status: 'waiting' as const,
  attempts: 0,
};

beforeEach(() => {
  net.calls = [];
  net.answer = async () => json(200, { id: 's1' });
  net.refresh = async () => {
    throw new TypeError('Failed to fetch');
  };
  phone('u1');
});
afterEach(() => vi.useRealTimers());

describe('a short server problem is tried again (A2)', () => {
  test.each([
    ['the server is down', 503, { message: 'Service Unavailable' }],
    ['a bad gateway', 502, { message: 'Bad Gateway' }],
    ['the gateway gave up', 504, { message: 'Gateway Timeout' }],
    ['a crash', 500, { code: 'XX000', message: 'internal error' }],
    ['two sales at the same moment', 500, { code: '40P01', message: 'deadlock detected' }],
    [
      'a slow database',
      500,
      { code: '57014', message: 'canceling statement due to statement timeout' },
    ],
    ['too many requests', 429, { message: 'Too many requests' }],
    ['an expired token', 401, { code: 'PGRST303', message: 'JWT expired' }],
    // A3: refused because nobody was signed in, not because of the sale.
    ['no access', 403, { code: '42501', message: 'This account has no access.' }],
    ['no access by the public key', 401, { code: '42501', message: 'permission denied' }],
    ['an answer nobody knows', 400, { code: '22012', message: 'division by zero' }],
  ])('%s (%i)', async (_name, status, body) => {
    net.answer = async () => json(status, body);
    expect(await sendSale(item)).toMatchObject({ retry: true });
  });

  test('a gateway that answers with a web page', async () => {
    net.answer = async () => new Response('<html>502</html>', { status: 502 });
    expect(await sendSale(item)).toMatchObject({ retry: true });
  });

  test('no connection', async () => {
    net.answer = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await sendSale(item)).toMatchObject({ retry: true });
  });

  test.each(['cash_short', 'not_found', 'invalid_input', 'receipt_taken', 'duplicate_reference'])(
    'only a known refusal is final: %s',
    async (message) => {
      net.answer = async () => json(400, { code: 'P0001', message });
      const result = await sendSale(item);
      expect(result).toHaveProperty('rejected');
      // In words, for staff and for the Owner's audit log.
      expect((result as { rejected: string }).rejected).not.toBe(message);
    },
  );

  test('an unknown answer is marked, so it cannot block the phone for ever', () => {
    expect(sendFailure({ status: 400, code: '22012', message: 'division by zero' })).toEqual({
      retry: true,
      odd: 'division by zero',
    });
    expect(sendFailure({ status: 503, message: 'x' })).toEqual({ retry: true });
  });
});

describe('nothing leaves the phone without its own person signed in (A3)', () => {
  test('an hour offline: the session is over and cannot be renewed yet', async () => {
    vi.useFakeTimers();
    phone('u1', -60);
    // The library itself tries to renew for up to half a minute; the send gives up sooner.
    const first = sendSale(item);
    await vi.advanceTimersByTimeAsync(SEND_LIMIT_MS);
    expect(await first).toMatchObject({ retry: true });
    await vi.advanceTimersByTimeAsync(40_000);
    // Right after the failed renewal the library would send with the public key.
    const second = sendSale(item);
    await vi.advanceTimersByTimeAsync(SEND_LIMIT_MS);
    expect(await second).toMatchObject({ retry: true });
    expect(net.calls).toEqual([]);
  });

  test('once the session is renewed, it is sent under that person’s name', async () => {
    phone('u1', -60);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    net.refresh = async () =>
      json(200, {
        access_token: token('u1', exp),
        refresh_token: 'next',
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: exp,
        user: { id: 'u1', aud: 'authenticated', app_metadata: {}, user_metadata: {} },
      });
    expect(await sendSale(item)).toEqual({ sent: true });
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]!.auth).toBe(`Bearer ${token('u1', exp)}`);
  });

  test('someone else signed in: their session never sends it', async () => {
    phone('u2');
    expect(await sendSale(item)).toMatchObject({ retry: true });
    expect(net.calls).toEqual([]);
  });
});

test('a server that never answers is given up on after a time limit (A5)', async () => {
  vi.useFakeTimers();
  net.answer = () => new Promise(() => undefined);
  const sending = callAs('u1', 'complete_sale', {}).catch((error: unknown) => sendFailure(error));
  await vi.advanceTimersByTimeAsync(SEND_LIMIT_MS + 1);
  expect(await sending).toEqual({ retry: true });
});
