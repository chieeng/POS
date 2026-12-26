import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { clearOfflineCache } from '@/lib/offlineCache';
import { useSession } from '@/stores/session';

type AuthCallback = (event: string, session: unknown) => void;
type StatusCallback = (status: string) => void;

const mock = vi.hoisted(() => ({
  authCallback: null as AuthCallback | null,
  statusCallback: null as StatusCallback | null,
  changeHandler: null as ((payload: { new: Record<string, unknown> }) => void) | null,
  profile: {} as Record<string, unknown> | null,
  /** What session_unused answers. */
  unused: false,
  getUserError: null as { status: number; message: string } | null,
  getUserCalls: 0,
  profileReads: 0,
  holdGetUser: null as Promise<void> | null,
  /** What the live feed was told, in order: a token, a channel joining, the app opening. */
  feed: [] as string[],
}));

vi.mock('@/lib/offlineCache', () => ({ clearOfflineCache: vi.fn(() => Promise.resolve()) }));
vi.mock('./offlineUnlock', () => ({
  rememberPassword: vi.fn(() => Promise.resolve()),
  forgetOfflineUnlock: vi.fn(),
}));

vi.mock('@/lib/supabase', () => {
  const channel = {
    on: (_type: string, _filter: unknown, handler: typeof mock.changeHandler) => {
      mock.changeHandler = handler;
      return channel;
    },
    subscribe: (callback: StatusCallback) => {
      mock.statusCallback = callback;
      mock.feed.push('join');
      return channel;
    },
  };
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: () => {
      mock.profileReads += 1;
      return Promise.resolve({ data: mock.profile, error: null });
    },
  };
  return {
    AUTH_STORAGE_KEY: 'test-auth',
    openedFromPasswordLink: false,
    createThrowawayClient: vi.fn(),
    supabase: {
      from: () => query,
      channel: () => channel,
      removeChannel: vi.fn(() => Promise.resolve()),
      realtime: {
        setAuth: (token: string) => {
          mock.feed.push(`token ${token}`);
          return Promise.resolve();
        },
      },
      rpc: vi.fn((fn: string) =>
        Promise.resolve({ data: fn === 'session_unused' ? mock.unused : null, error: null }),
      ),
      auth: {
        onAuthStateChange: (callback: AuthCallback) => {
          mock.authCallback = callback;
          return { data: { subscription: { unsubscribe: vi.fn() } } };
        },
        getUser: async () => {
          mock.getUserCalls += 1;
          if (mock.holdGetUser) await mock.holdGetUser;
          return mock.getUserError
            ? { data: { user: null }, error: mock.getUserError }
            : { error: null };
        },
        getSession: () => Promise.resolve({ data: { session: null } }),
        signOut: vi.fn(() => Promise.resolve({ error: null })),
        signInWithPassword: vi.fn(() =>
          Promise.resolve({ data: { user: { id: 'u2' } }, error: null }),
        ),
        mfa: {
          getAuthenticatorAssuranceLevel: () =>
            Promise.resolve({ data: { currentLevel: 'aal1', nextLevel: 'aal1' }, error: null }),
        },
      },
    },
  };
});

const { ACCESS_CHECK_MS, OFFLINE_START_MS, signIn, signOutUser, startAuthListener } =
  await import('./authService');
const { forgetOfflineUnlock, rememberPassword } = await import('./offlineUnlock');

const ACTIVE = {
  display_name: 'Test Two',
  email: 'two@tests.pos',
  role: 'sales',
  branch_id: 'main',
  active: true,
};

async function settle() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10);
  });
}

describe('offline unlock check (AUTH-05)', () => {
  test('an online sign-in keeps the check for this user', async () => {
    vi.mocked(rememberPassword).mockClear();
    await signIn('two@tests.pos', 'password12', 'token');
    expect(rememberPassword).toHaveBeenCalledWith('u2', 'password12');
  });

  test('signing out forgets it', async () => {
    vi.mocked(forgetOfflineUnlock).mockClear();
    await signOutUser();
    expect(forgetOfflineUnlock).toHaveBeenCalled();
  });

  test("signing out also forgets the store's checkout notes and attendance days (L3)", async () => {
    localStorage.setItem('pos.checkoutSettings', '{"name":"Store"}');
    localStorage.setItem('pos.clock.u2', '{"day":"2026-12-03"}');
    localStorage.setItem('pos.receiptSequence', '{"day":"2026-12-03","last":4}');
    await signOutUser();
    expect(localStorage.getItem('pos.checkoutSettings')).toBeNull();
    expect(localStorage.getItem('pos.clock.u2')).toBeNull();
    expect(localStorage.getItem('pos.receiptSequence')).not.toBeNull();
  });
});

describe('live sign-out (SEC-04, SEC-13)', () => {
  let stop: () => void;

  beforeEach(async () => {
    vi.useFakeTimers();
    mock.profile = { ...ACTIVE };
    mock.getUserError = null;
    mock.getUserCalls = 0;
    useSession.getState().setSignedOut();
    stop = startAuthListener();
    mock.authCallback?.('SIGNED_IN', { user: { id: 'u2', email: 'two@tests.pos' } });
    await settle();
    expect(useSession.getState().status).toBe('signedIn');
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  test('a Realtime message that the user was deactivated signs them out at once', async () => {
    mock.changeHandler?.({ new: { ...ACTIVE, active: false } });
    await settle();
    expect(useSession.getState().status).toBe('signedOut');
    expect(useSession.getState().notice).toBe('no-access');
    // Q2 (Oct 31, 2026): a deactivated user's phone keeps no product list.
    expect(clearOfflineCache).toHaveBeenCalled();
  });

  test('without Realtime, the minute check finds the deactivation', async () => {
    mock.profile = { ...ACTIVE, active: false };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(useSession.getState().status).toBe('signedOut');
    expect(useSession.getState().notice).toBe('no-access');
  });

  test.each([
    [true, 'unused'],
    [false, 'no-access'],
  ])('no profile row, unused %s: signed out, saying why (SEC-13)', async (unused, notice) => {
    mock.profile = null;
    mock.unused = unused;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(useSession.getState().status).toBe('signedOut');
    expect(useSession.getState().notice).toBe(notice);
    mock.unused = false;
  });

  test('a session ended by "sign out everywhere" is signed out by the check', async () => {
    mock.getUserError = { status: 403, message: 'Session not found' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(useSession.getState().status).toBe('signedOut');
    expect(clearOfflineCache).toHaveBeenCalled();
  });

  test('a server error from Auth keeps the saved product list', async () => {
    vi.mocked(clearOfflineCache).mockClear();
    mock.getUserError = { status: 500, message: 'Internal error' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(clearOfflineCache).not.toHaveBeenCalled();
  });

  test('a server error from Auth does not sign the user out', async () => {
    mock.getUserError = { status: 500, message: 'Internal error' };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(useSession.getState().status).toBe('signedIn');
  });

  test('a Realtime reconnect or channel error triggers a check', async () => {
    const before = mock.getUserCalls;
    mock.statusCallback?.('SUBSCRIBED');
    await settle();
    expect(mock.getUserCalls).toBe(before);

    mock.profile = { ...ACTIVE, active: false };
    mock.statusCallback?.('CHANNEL_ERROR');
    await settle();
    expect(useSession.getState().status).toBe('signedOut');
  });
});

describe('opening a session (AUTH-03, SEC-13)', () => {
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    mock.profile = { ...ACTIVE };
    mock.getUserError = null;
    mock.getUserCalls = 0;
    mock.profileReads = 0;
    mock.holdGetUser = null;
    useSession.getState().setSignedOut();
    stop = startAuthListener();
  });

  afterEach(() => {
    stop();
    mock.holdGetUser = null;
    vi.useRealTimers();
  });

  test('the session check and the profile read go out at the same time', async () => {
    let release!: () => void;
    mock.holdGetUser = new Promise<void>((resolve) => {
      release = resolve;
    });
    mock.authCallback?.('SIGNED_IN', { user: { id: 'u2', email: 'two@tests.pos' } });
    await settle();
    // The server has not answered the session check yet, but the profile read already left.
    expect(mock.getUserCalls).toBe(1);
    expect(mock.profileReads).toBe(1);
    expect(useSession.getState().status).not.toBe('signedIn');

    release();
    await settle();
    expect(useSession.getState().status).toBe('signedIn');
  });

  test('after the 6-digit code, the live feed has the new token before any screen opens', async () => {
    mock.feed = [];
    const unsubscribe = useSession.subscribe((state) => {
      if (state.status === 'signedIn') mock.feed.push('open');
    });
    mock.authCallback?.('MFA_CHALLENGE_VERIFIED', {
      user: { id: 'u2', email: 'two@tests.pos' },
      access_token: 'two-step',
    });
    await settle();
    unsubscribe();
    expect(mock.feed).toEqual(['token two-step', 'open', 'join']);
  });

  test('a refused session is not opened, even with an active profile', async () => {
    mock.getUserError = { status: 403, message: 'Session not found' };
    mock.authCallback?.('SIGNED_IN', { user: { id: 'u2', email: 'two@tests.pos' } });
    await settle();
    expect(mock.profileReads).toBe(1);
    expect(useSession.getState().status).toBe('signedOut');
  });

  test('an inactive profile is not opened, even with a valid session', async () => {
    mock.profile = { ...ACTIVE, active: false };
    mock.authCallback?.('SIGNED_IN', { user: { id: 'u2', email: 'two@tests.pos' } });
    await settle();
    expect(useSession.getState().status).toBe('signedOut');
    expect(useSession.getState().notice).toBe('no-access');
  });
});

// The review of Dec 19, 2026 (A6): store internet down but Wi-Fi on signed staff out.
describe('reopening the app without a working connection (NFR-02)', () => {
  const USER = { user: { id: 'u2', email: 'two@tests.pos' } };
  let stop: () => void;

  beforeEach(async () => {
    vi.useFakeTimers();
    mock.profile = { ...ACTIVE };
    mock.getUserError = null;
    localStorage.setItem('test-auth', '{"refresh_token":"kept"}');
    useSession.getState().setSignedOut();
    stop = startAuthListener();
    // Opened once while online, so this phone knows the person.
    mock.authCallback?.('SIGNED_IN', USER);
    await settle();
    stop();
    useSession.setState({ status: 'loading', user: null });
    vi.mocked(clearOfflineCache).mockClear();
    stop = startAuthListener();
  });
  afterEach(() => {
    stop();
    localStorage.clear();
    vi.useRealTimers();
  });

  test('Wi-Fi on, internet down, the session expired: staff stay signed in', async () => {
    expect(navigator.onLine).toBe(true);
    mock.authCallback?.('INITIAL_SESSION', null);
    await settle();
    expect(useSession.getState()).toMatchObject({ status: 'signedIn', user: { uid: 'u2' } });
    expect(clearOfflineCache).not.toHaveBeenCalled();
  });

  test('the server ended the session: signed out, and the product list goes', async () => {
    // Supabase forgets its session when the server refuses it.
    localStorage.removeItem('test-auth');
    mock.authCallback?.('SIGNED_OUT', null);
    await settle();
    expect(useSession.getState().status).toBe('signedOut');
    expect(clearOfflineCache).toHaveBeenCalled();
  });

  test.each([
    ['the server is down', { status: 500, message: 'Internal error' }],
    ['the gateway is down', { status: 503, message: 'Service Unavailable' }],
    ['too many requests', { status: 429, message: 'Too many requests' }],
    [
      'no session for the moment, after a failed renewal',
      { status: 400, name: 'AuthSessionMissingError', message: 'Auth session missing!' },
    ],
  ])('%s: staff stay signed in, on opening and at the minute check', async (_name, error) => {
    mock.getUserError = error;
    mock.authCallback?.('INITIAL_SESSION', USER);
    await settle();
    expect(useSession.getState().status).toBe('signedIn');

    mock.getUserError = null;
    mock.authCallback?.('TOKEN_REFRESHED', USER);
    await settle();
    mock.getUserError = error;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS);
    });
    expect(useSession.getState().status).toBe('signedIn');
    expect(clearOfflineCache).not.toHaveBeenCalled();
  });

  test('a session the server refuses is signed out', async () => {
    mock.getUserError = { status: 403, message: 'Session not found' };
    mock.authCallback?.('INITIAL_SESSION', USER);
    await settle();
    expect(useSession.getState().status).toBe('signedOut');
  });
  // Hand-off's check 3, Dec 22, 2026: reopened with an expired sign-in and no working server,
  // the start screen stayed about 45 s while Supabase kept retrying the renewal. The saved
  // sign-in now opens after a short wait (behind the idle lock as before); the server's answer,
  // when it comes, still decides.
  describe('the server does not answer on opening (owner, Dec 22, 2026)', () => {
    const stored = (expiresInSeconds: number, uid = 'u2') =>
      localStorage.setItem(
        'test-auth',
        JSON.stringify({
          refresh_token: 'kept',
          expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
          user: { id: uid },
        }),
      );
    const wait = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });

    beforeEach(() => {
      stop();
      useSession.setState({ status: 'loading', user: null });
    });
    afterEach(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    });

    test('an expired sign-in opens from the saved one after a short wait', async () => {
      stored(-60);
      stop = startAuthListener();
      await wait(OFFLINE_START_MS - 100);
      expect(useSession.getState().status).toBe('loading');
      await wait(200);
      expect(useSession.getState()).toMatchObject({ status: 'signedIn', user: { uid: 'u2' } });
    });

    test('the browser says offline: opens from the saved one', async () => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      stored(3600);
      stop = startAuthListener();
      await wait(OFFLINE_START_MS + 100);
      expect(useSession.getState().status).toBe('signedIn');
    });

    test('a sign-in still valid while online waits for Supabase as before', async () => {
      stored(3600);
      stop = startAuthListener();
      await wait(OFFLINE_START_MS * 3);
      expect(useSession.getState().status).toBe('loading');
    });

    test('the saved person is someone else: nothing opens early', async () => {
      stored(-60, 'someone-else');
      stop = startAuthListener();
      await wait(OFFLINE_START_MS * 3);
      expect(useSession.getState().status).toBe('loading');
    });

    test('Supabase answers first: no early opening on top of it', async () => {
      stored(-60);
      stop = startAuthListener();
      localStorage.removeItem('test-auth');
      mock.authCallback?.('SIGNED_OUT', null);
      await settle();
      expect(useSession.getState().status).toBe('signedOut');
      await wait(OFFLINE_START_MS * 3);
      expect(useSession.getState().status).toBe('signedOut');
    });

    test('opened early, then the server ends the session: signed out', async () => {
      stored(-60);
      stop = startAuthListener();
      await wait(OFFLINE_START_MS + 100);
      expect(useSession.getState().status).toBe('signedIn');
      localStorage.removeItem('test-auth');
      mock.authCallback?.('SIGNED_OUT', null);
      await settle();
      expect(useSession.getState().status).toBe('signedOut');
      expect(clearOfflineCache).toHaveBeenCalled();
    });
  });
});
