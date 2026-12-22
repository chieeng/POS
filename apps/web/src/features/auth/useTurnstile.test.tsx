import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Turnstile } from './useTurnstile';

vi.mock('@/lib/supabase', () => ({ env: { turnstileSiteKey: 'test-site-key' } }));

// The test setup swaps this hook for a stub on every screen; these tests check the real one.
const { useTurnstile, TOKEN_FRESH_MS, TOKEN_TIMEOUT_MS } =
  await vi.importActual<typeof import('./useTurnstile')>('./useTurnstile');

interface Options {
  callback: (token: string) => void;
  'error-callback': () => void;
  'refresh-expired': string;
}

const widget = {
  options: null as Options | null,
  executes: 0,
  resets: 0,
  removed: false,
};

const api = {
  render: vi.fn((_container: HTMLElement, options: Options) => {
    widget.options = options;
    return 'w1';
  }),
  execute: vi.fn(() => {
    widget.executes += 1;
  }),
  reset: vi.fn(() => {
    widget.resets += 1;
  }),
  remove: vi.fn(() => {
    widget.removed = true;
  }),
};

const holder: { current: Turnstile | null } = { current: null };
const turnstile = {
  getToken: () => holder.current!.getToken(),
};

function Screen() {
  const { containerRef, getToken } = useTurnstile();
  useEffect(() => {
    holder.current = { containerRef, getToken };
  });
  return <div ref={containerRef} />;
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

/** Cloudflare answers the check now running. */
async function answer(token: string) {
  await act(async () => {
    widget.options?.callback(token);
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(widget, { options: null, executes: 0, resets: 0, removed: false });
  api.render.mockClear();
  (window as { turnstile?: unknown }).turnstile = api;
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as { turnstile?: unknown }).turnstile;
});

describe('Turnstile on the sign-in and unlock screens (SEC-06)', () => {
  test('the check starts as soon as the screen opens', async () => {
    render(<Screen />);
    await flush();
    expect(api.render).toHaveBeenCalledTimes(1);
    expect(widget.options?.['refresh-expired']).toBe('never');
    expect(widget.executes).toBe(1);
  });

  test('a token that is ready is handed out at once, and only once', async () => {
    render(<Screen />);
    await flush();
    await answer('t1');

    await expect(turnstile.getToken()).resolves.toBe('t1');
    // The next check started straight away, for a second try (wrong password).
    expect(widget.executes).toBe(2);

    const second = turnstile.getToken();
    await answer('t2');
    await expect(second).resolves.toBe('t2');
  });

  test('tapping Sign in before the check is done waits for it', async () => {
    render(<Screen />);
    await flush();
    const token = turnstile.getToken();
    // Joins the check already running instead of starting another.
    expect(widget.executes).toBe(1);
    await answer('t1');
    await expect(token).resolves.toBe('t1');
  });

  test('a waiting token is replaced before it expires', async () => {
    render(<Screen />);
    await flush();
    await answer('old');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOKEN_FRESH_MS);
    });
    expect(widget.executes).toBe(2);
    await answer('new');
    await expect(turnstile.getToken()).resolves.toBe('new');
  });

  test('a token too old to trust is never handed out (phone asleep, timer late)', async () => {
    render(<Screen />);
    await flush();
    await answer('old');
    // Time moves on without the replace timer running.
    vi.setSystemTime(Date.now() + TOKEN_FRESH_MS + 1_000);

    const token = turnstile.getToken();
    await flush();
    expect(widget.executes).toBe(2);
    await answer('fresh');
    await expect(token).resolves.toBe('fresh');
  });

  test('a failed check gives the security-check error, and the next try starts again', async () => {
    render(<Screen />);
    await flush();
    const token = turnstile.getToken();
    const outcome = expect(token).rejects.toMatchObject({ code: 'captcha_failed' });
    await flush();
    await act(async () => {
      widget.options?.['error-callback']();
      await vi.advanceTimersByTimeAsync(0);
    });
    await outcome;

    const retry = turnstile.getToken();
    await flush();
    expect(widget.executes).toBe(2);
    await answer('t2');
    await expect(retry).resolves.toBe('t2');
  });

  test('a check that never answers is given up after the time limit', async () => {
    render(<Screen />);
    await flush();
    const token = turnstile.getToken();
    const outcome = expect(token).rejects.toMatchObject({ code: 'captcha_failed' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS);
    });
    await outcome;
  });

  test('leaving the screen removes the widget', async () => {
    const { unmount } = render(<Screen />);
    await flush();
    unmount();
    expect(widget.removed).toBe(true);
  });
});
