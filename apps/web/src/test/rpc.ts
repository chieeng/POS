/** What `supabase.rpc()` hands back: a promise whose request can still be given headers. */
export function rpcAnswer<T>(value: T | Promise<T>) {
  const request = Object.assign(Promise.resolve(value), {
    setHeader: () => request,
    abortSignal: () => request,
  });
  return request;
}

/** A live session of this person, as `supabase.auth.getSession()` gives it. */
export const sessionOf = (uid: string | undefined) =>
  Promise.resolve({
    data: { session: uid ? { access_token: `token-${uid}`, user: { id: uid } } : null },
  });
