import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { env } from '@/lib/supabase';
import { APP_ERROR } from './authErrors';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
// A token is waited for this long before the attempt is given up ("the security check didn't
// finish").
export const TOKEN_TIMEOUT_MS = 30_000;
// Turnstile tokens are valid for 300 s. A token got ready in advance is handed out only while
// it is younger than this, and is replaced by a fresh one at this age.
export const TOKEN_FRESH_MS = 240_000;

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      appearance: 'interaction-only';
      execution: 'execute';
      'refresh-expired': 'never';
      callback: (token: string) => void;
      'error-callback': () => void;
      'expired-callback': () => void;
      'timeout-callback': () => void;
    },
  ) => string;
  execute: (widgetId: string) => void;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

function captchaUnavailable(): Error {
  return Object.assign(new Error('The CAPTCHA could not be loaded.'), {
    code: APP_ERROR.captchaUnavailable,
  });
}

/** The script loaded, but the check failed, expired or timed out (not a connection problem). */
function captchaFailed(): Error {
  return Object.assign(new Error('The CAPTCHA check did not finish.'), {
    code: APP_ERROR.captchaFailed,
  });
}

let scriptLoading: Promise<TurnstileApi> | undefined;

function loadTurnstile(): Promise<TurnstileApi> {
  const ready = (window as { turnstile?: TurnstileApi }).turnstile;
  if (ready) return Promise.resolve(ready);
  scriptLoading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = (window as { turnstile?: TurnstileApi }).turnstile;
      if (api) resolve(api);
      else reject(captchaUnavailable());
    };
    script.onerror = () => {
      script.remove();
      // Let the next attempt try again, for instance once the connection is back.
      scriptLoading = undefined;
      reject(captchaUnavailable());
    };
    document.head.append(script);
  });
  return scriptLoading;
}

export interface Turnstile {
  /** Put this on an empty element where a challenge may appear if Cloudflare asks for one. */
  containerRef: RefObject<HTMLDivElement>;
  /** A fresh single-use token for one sign-in attempt (SEC-06). */
  getToken: () => Promise<string>;
}

interface Check {
  promise: Promise<string>;
  resolve: (token: string) => void;
  reject: (error: Error) => void;
}

/**
 * Cloudflare Turnstile for sign-in (SEC-06). The widget is "interaction-only": it stays
 * invisible unless Cloudflare decides this visitor must solve a challenge. Supabase Auth
 * checks the token on the server; nothing here is trusted.
 *
 * The check starts as soon as the screen opens, so a token is usually ready by the time the
 * password is typed. Each token is handed out once (they are single-use), a token older than
 * TOKEN_FRESH_MS is never handed out, and a waiting token is replaced before it expires.
 */
export function useTurnstile(): Turnstile {
  const containerRef = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  // The check now running, if any.
  const running = useRef<Check | null>(null);
  // A token that came back and has not been handed out yet.
  const ready = useRef<{ token: string; at: number } | null>(null);
  const refreshTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);

  /** Starts a new check, or joins the one already running. */
  const start = useCallback((): Promise<string> => {
    if (running.current) return running.current.promise;
    const current = widget.current;
    if (!current) return Promise.reject(captchaUnavailable());
    let resolve!: (token: string) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Nobody may be waiting for it (a check started when the screen opened).
    promise.catch(() => undefined);
    running.current = { promise, resolve, reject };
    ready.current = null;
    window.clearTimeout(refreshTimer.current);
    // Tokens are single-use: start clean for every check.
    current.api.reset(current.id);
    current.api.execute(current.id);
    return promise;
  }, []);

  /** Loads the script and puts the (invisible) widget on the screen once. */
  const ensureWidget = useCallback(async (): Promise<boolean> => {
    const api = await loadTurnstile();
    if (widget.current) return true;
    const container = containerRef.current;
    if (!container || !mounted.current) return false;

    const finish = (token: string | null) => {
      const check = running.current;
      running.current = null;
      if (token === null) {
        ready.current = null;
        check?.reject(captchaFailed());
        return;
      }
      ready.current = { token, at: Date.now() };
      check?.resolve(token);
      // Replace the waiting token before Cloudflare would refuse it.
      window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        if (mounted.current && ready.current) void start();
      }, TOKEN_FRESH_MS);
    };

    const id = api.render(container, {
      sitekey: env.turnstileSiteKey,
      appearance: 'interaction-only',
      execution: 'execute',
      // This hook replaces tokens itself, so the widget never refreshes on its own.
      'refresh-expired': 'never',
      callback: (token) => finish(token),
      'error-callback': () => finish(null),
      'expired-callback': () => finish(null),
      'timeout-callback': () => finish(null),
    });
    widget.current = { api, id };
    return true;
  }, [start]);

  useEffect(() => {
    mounted.current = true;
    // Start the check now, so signing in does not wait for it. Offline or blocked: getToken
    // tries again when Sign in is tapped.
    ensureWidget()
      .then((ok) => {
        if (ok && mounted.current) void start();
      })
      .catch(() => undefined);
    return () => {
      mounted.current = false;
      window.clearTimeout(refreshTimer.current);
      running.current?.reject(captchaUnavailable());
      running.current = null;
      ready.current = null;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [ensureWidget, start]);

  const getToken = useCallback(async () => {
    if (!(await ensureWidget())) throw captchaUnavailable();

    const waiting = ready.current;
    if (waiting && Date.now() - waiting.at < TOKEN_FRESH_MS) {
      // Hand this token out once, and get the next one ready for a second try.
      ready.current = null;
      void start();
      return waiting.token;
    }

    const pending = start();
    let timer: number | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => {
        // Give up on this check; the next attempt starts a new one.
        if (running.current?.promise === pending) {
          running.current.reject(captchaFailed());
          running.current = null;
        }
        reject(captchaFailed());
      }, TOKEN_TIMEOUT_MS);
    });
    try {
      const token = await Promise.race([pending, timeout]);
      // This token goes to this attempt only; get the next one ready for a second try.
      ready.current = null;
      void start();
      return token;
    } finally {
      window.clearTimeout(timer);
    }
  }, [ensureWidget, start]);

  return { containerRef, getToken };
}
