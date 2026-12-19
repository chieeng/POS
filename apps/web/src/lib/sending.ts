import { supabase } from '@/lib/supabase';

/**
 * Sending what a person made (a sale, a clock-in) to the server, the same way online and from
 * the outbox (NFR-02; the review of Dec 19, 2026, A2, A3 and A5):
 *
 * - Only with a live session of the person who made it. Right after a failed renewal the
 *   Supabase client has no session and would send with the public key; the server then refuses
 *   something that is fine.
 * - The HTTP status goes with the error, because the library keeps the two apart.
 * - It gives up after a time limit: a dead connection hangs instead of failing. The server may
 *   still have it; the id on the sale or clock-in makes sending it again safe (POS-06).
 */
export const SEND_LIMIT_MS = 10_000;

/** Not sent: no answer in time, or the person who made it has no live session here now. */
export class NotSent extends Error {
  /** As the library says it for a request that never arrived. */
  readonly status = 0;
}

export async function callAs(
  uid: string,
  name: string,
  args: Record<string, unknown>,
  limitMs = SEND_LIMIT_MS,
): Promise<unknown> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new NotSent('No answer in time.'));
    }, limitMs);
  });
  const call = async () => {
    const { session } = (await supabase.auth.getSession()).data;
    if (!session || session.user.id !== uid) throw new NotSent('Not signed in here now.');
    if (stop.signal.aborted) throw new NotSent('No answer in time.');
    const { data, error, status } = await supabase
      .rpc(name, args)
      .setHeader('Authorization', `Bearer ${session.access_token}`)
      .abortSignal(stop.signal);
    if (error) throw Object.assign(error, { status });
    return data as unknown;
  };
  try {
    return await Promise.race([call(), limit]);
  } finally {
    clearTimeout(timer);
  }
}
