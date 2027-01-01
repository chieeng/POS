import { useEffect, useRef, useState } from 'react';
import { useOnline } from './useOnline';

export interface Polled<T> {
  data: T | null;
  /** The last answer for any choice of dates, for what does not depend on them. */
  last: T | null;
  /** The last try did not work; `data`, if any, is from before. */
  failed: boolean;
  online: boolean;
}

/** An answer that never came (a phone that slept) stops blocking the next try after this long. */
const GIVE_UP_MS = 30_000;

/**
 * Loads when the page opens and again when the phone comes back to it, then every `every`
 * milliseconds. Nothing is asked while the app is in the background or offline.
 */
export function usePolled<T>(
  key: string,
  load: (last: T | null) => Promise<T>,
  { every, version = '' }: { every?: number; version?: string | number } = {},
): Polled<T> {
  const online = useOnline();
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({
    key,
    data: null,
    failed: false,
  });
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  });
  useEffect(() => {
    if (!online) return;
    let run = 0;
    let askedAt = 0;
    let last: T | null = null;
    const ask = () => {
      if (document.visibilityState === 'hidden') return;
      if (askedAt && Date.now() - askedAt < GIVE_UP_MS) return;
      askedAt = Date.now();
      const mine = ++run;
      latest.current(last).then(
        (data) => {
          if (mine !== run) return;
          askedAt = 0;
          last = data;
          setState({ key, data, failed: false });
        },
        () => {
          if (mine !== run) return;
          askedAt = 0;
          setState((now) => ({ key, data: now.key === key ? now.data : null, failed: true }));
        },
      );
    };
    ask();
    const timer = every ? window.setInterval(ask, every) : undefined;
    document.addEventListener('visibilitychange', ask);
    return () => {
      run = -1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [key, version, every, online]);
  // Another range's numbers are never shown as this one's.
  return state.key === key
    ? { data: state.data, last: state.data, failed: state.failed, online }
    : { data: null, last: state.data, failed: false, online };
}
