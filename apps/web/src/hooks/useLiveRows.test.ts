import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIRM_WAIT_MS,
  FALLBACK_RELOAD_MS,
  PRODUCTS_RETURN_RELOAD_MS,
  reloadTable,
} from '@/lib/realtime';
import { useLiveRows } from './useLiveRows';

type Row = Record<string, unknown>;
type ChangeHandler = (change: Row) => void;
type StatusHandler = (status: string) => void;

const realtime = vi.hoisted(() => ({
  channels: [] as {
    topic: string;
    config: Row;
    onChange: ChangeHandler;
    onStatus: StatusHandler;
    onSystem: ChangeHandler;
    removed: boolean;
  }[],
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    channel: (topic: string) => {
      const entry = {
        topic,
        config: {} as Row,
        onChange: (() => undefined) as ChangeHandler,
        onStatus: (() => undefined) as StatusHandler,
        onSystem: (() => undefined) as ChangeHandler,
        removed: false,
      };
      realtime.channels.push(entry);
      const channel = {
        on: (type: string, config: Row, handler: ChangeHandler) => {
          if (type === 'system') {
            entry.onSystem = handler;
            return channel;
          }
          entry.config = config;
          entry.onChange = handler;
          return channel;
        },
        subscribe: (handler: StatusHandler) => {
          entry.onStatus = handler;
          return channel;
        },
        entry,
      };
      return channel;
    },
    removeChannel: (channel: { entry: { removed: boolean } }) => {
      channel.entry.removed = true;
      return Promise.resolve('ok');
    },
  },
}));

const open = () => realtime.channels.filter((channel) => !channel.removed);

/** The one open channel. */
function feed() {
  const [channel] = open();
  if (!channel) throw new Error('No open channel');
  return channel;
}

const toItem = (row: Row) => ({ id: String(row.id), name: String(row.name) });
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

function setup(rows: Row[], options: { apply?: boolean; filter?: string; live?: boolean } = {}) {
  const load = vi.fn(() => Promise.resolve({ data: [...rows], error: null }));
  const hook = renderHook(() =>
    useLiveRows({
      table: 'products',
      queryKey: 'all',
      load,
      map: toItem,
      filter: options.filter,
      apply: options.apply ? { key: (row) => String(row.id), compare: byName } : undefined,
      live: options.live,
    }),
  );
  return { load, hook };
}

beforeEach(() => {
  realtime.channels.length = 0;
});

describe('useLiveRows with apply (SRS 7.1)', () => {
  it('applies an inserted, updated or deleted row without loading the list again', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    const channel = feed();

    act(() => channel.onChange({ eventType: 'INSERT', new: { id: 'a', name: 'Apple' }, old: {} }));
    expect(hook.result.current.data.map((item) => item.name)).toEqual(['Apple', 'Bread']);

    act(() => channel.onChange({ eventType: 'UPDATE', new: { id: 'b', name: 'Banana' }, old: {} }));
    expect(hook.result.current.data.map((item) => item.name)).toEqual(['Apple', 'Banana']);

    act(() => channel.onChange({ eventType: 'DELETE', new: {}, old: { id: 'a' } }));
    expect(hook.result.current.data.map((item) => item.name)).toEqual(['Banana']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('loads again when a change arrives without its columns', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => feed().onChange({ eventType: 'UPDATE', new: {}, old: {}, errors: ['too large'] }));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('loads again after Realtime reconnects, since missed changes are not replayed', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    const channel = feed();
    const join = () => {
      act(() => channel.onStatus('SUBSCRIBED'));
      act(() => channel.onSystem({ extension: 'postgres_changes', status: 'ok' }));
    };
    join();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await act(() => Promise.resolve());
    act(() => channel.onStatus('CHANNEL_ERROR'));
    join();
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('loads once more when a change arrives while the list is loading', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    act(() => feed().onChange({ eventType: 'INSERT', new: { id: 'a', name: 'A' }, old: {} }));
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('useLiveRows without apply', () => {
  it('loads the list again on a change', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }]);
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    act(() => feed().onChange({ eventType: 'UPDATE', new: { id: 'b' }, old: {} }));
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks Realtime only for the rows it shows', () => {
    setup([], { filter: 'product_id=eq.p1' });
    expect(feed().config).toMatchObject({ table: 'products', filter: 'product_id=eq.p1' });
  });
});

describe('useLiveRows with live: false (SRS 7.1)', () => {
  it('loads once when the screen opens and opens no Realtime channel', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true, live: false });
    await waitFor(() => expect(hook.result.current.loading).toBe(false));
    expect(hook.result.current.data.map((item) => item.name)).toEqual(['Bread']);
    expect(load).toHaveBeenCalledTimes(1);
    expect(open()).toHaveLength(0);
  });

  it('does not add to a channel another screen opened', async () => {
    const live = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    const quiet = setup([{ id: 'b', name: 'Bread' }], { apply: true, live: false });
    await waitFor(() => expect(quiet.hook.result.current.loading).toBe(false));
    act(() => feed().onChange({ eventType: 'UPDATE', new: { id: 'b', name: 'Bun' }, old: {} }));
    expect(live.hook.result.current.data[0]?.name).toBe('Bun');
    expect(quiet.hook.result.current.data[0]?.name).toBe('Bread');
  });
});

describe('one Realtime channel per table on a device', () => {
  it('is shared by every screen watching the table, and closed after the last one', async () => {
    const first = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    const second = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await waitFor(() => expect(second.hook.result.current.loading).toBe(false));
    expect(open()).toHaveLength(1);

    act(() => feed().onChange({ eventType: 'UPDATE', new: { id: 'b', name: 'Bun' }, old: {} }));
    expect(first.hook.result.current.data[0]?.name).toBe('Bun');
    expect(second.hook.result.current.data[0]?.name).toBe('Bun');

    first.hook.unmount();
    expect(open()).toHaveLength(1);
    second.hook.unmount();
    expect(open()).toHaveLength(0);
  });
});

describe('useLiveRows with a saved copy (NFR-02)', () => {
  function withCache(load: () => Promise<{ data: Row[] | null; error: unknown }>) {
    const cache = {
      read: vi.fn(() =>
        Promise.resolve({
          items: [{ id: 'a', name: 'Apple (saved)' }],
          savedAt: new Date('2026-10-31T08:00:00Z'),
        }),
      ),
      replace: vi.fn(() => Promise.resolve()),
      put: vi.fn(() => Promise.resolve()),
      remove: vi.fn(() => Promise.resolve()),
    };
    const hook = renderHook(() =>
      useLiveRows({
        table: 'products',
        queryKey: 'u1',
        load,
        map: toItem,
        apply: { key: (row) => String(row.id), itemKey: (item) => item.id, compare: byName },
        cache,
      }),
    );
    return { cache, hook };
  }

  it('offline, shows the saved copy with its date instead of an error', async () => {
    const { hook } = withCache(() => Promise.reject(new TypeError('Failed to fetch')));
    await waitFor(() => expect(hook.result.current.data).toHaveLength(1));
    expect(hook.result.current.error).toBe(false);
    expect(hook.result.current.data[0]?.name).toBe('Apple (saved)');
    expect(hook.result.current.savedAt).toEqual(new Date('2026-10-31T08:00:00Z'));
  });

  it("online, replaces the saved copy with the server's list and keeps it current", async () => {
    const { cache, hook } = withCache(() =>
      Promise.resolve({ data: [{ id: 'b', name: 'Bread' }], error: null }),
    );
    await waitFor(() => expect(cache.replace).toHaveBeenCalledWith([{ id: 'b', name: 'Bread' }]));
    expect(hook.result.current.data.map((item) => item.name)).toEqual(['Bread']);
    expect(hook.result.current.savedAt).toBeNull();

    act(() => feed().onChange({ eventType: 'UPDATE', new: { id: 'b', name: 'Bun' }, old: {} }));
    expect(cache.put).toHaveBeenCalledWith({ id: 'b', name: 'Bun' });
    act(() => feed().onChange({ eventType: 'DELETE', new: {}, old: { id: 'b' } }));
    expect(cache.remove).toHaveBeenCalledWith('b');
  });
});

describe('changes the live feed missed (found Dec 14, 2026)', () => {
  const receiving = () =>
    act(() => {
      feed().onStatus('SUBSCRIBED');
      feed().onSystem({ extension: 'postgres_changes', status: 'ok' });
    });
  const names = (hook: ReturnType<typeof setup>['hook']) =>
    hook.result.current.data.map((item) => item.name);
  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows a change made between the first load and the feed starting', async () => {
    const rows = [{ id: 'b', name: 'Bread' }];
    const { load, hook } = setup(rows, { apply: true });
    await advance(0);
    rows[0] = { id: 'b', name: 'Bun' };
    receiving();
    await advance(0);
    expect(names(hook)).toEqual(['Bun']);
    expect(load).toHaveBeenCalledTimes(2);

    // Later confirmations (the token is renewed every hour) don't load anything.
    act(() => feed().onSystem({ extension: 'postgres_changes', status: 'ok' }));
    await advance(0);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shows a missed change when the app comes back to the front, or back online', async () => {
    const rows = [{ id: 'b', name: 'Bread' }];
    const { load, hook } = setup(rows, { apply: true });
    receiving();
    await advance(0);
    const before = load.mock.calls.length;

    // Straight back: nothing to load yet.
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(load).toHaveBeenCalledTimes(before);

    await advance(PRODUCTS_RETURN_RELOAD_MS);
    rows[0] = { id: 'b', name: 'Bun' };
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await advance(0);
    expect(names(hook)).toEqual(['Bun']);

    await advance(PRODUCTS_RETURN_RELOAD_MS);
    rows[0] = { id: 'b', name: 'Bagel' };
    act(() => void window.dispatchEvent(new Event('online')));
    await advance(0);
    expect(names(hook)).toEqual(['Bagel']);
  });

  it('loads every few minutes only while the feed is not receiving', async () => {
    const { load } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    receiving();
    await advance(0);
    const before = load.mock.calls.length;
    await advance(FALLBACK_RELOAD_MS * 2);
    expect(load).toHaveBeenCalledTimes(before);

    act(() => feed().onStatus('CHANNEL_ERROR'));
    await advance(FALLBACK_RELOAD_MS);
    expect(load).toHaveBeenCalledTimes(before + 1);
  });

  it('loads anyway when the server never confirms the feed', async () => {
    const { load } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await advance(0);
    act(() => feed().onStatus('SUBSCRIBED'));
    await advance(CONFIRM_WAIT_MS);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the list when loading it again fails', async () => {
    const { load, hook } = setup([{ id: 'b', name: 'Bread' }], { apply: true });
    await advance(PRODUCTS_RETURN_RELOAD_MS);
    load.mockImplementationOnce(() => Promise.reject(new TypeError('Failed to fetch')));
    act(() => void window.dispatchEvent(new Event('online')));
    await advance(0);
    expect(load).toHaveBeenCalledTimes(2);
    expect(hook.result.current.error).toBe(false);
    expect(names(hook)).toEqual(['Bread']);
  });

  it('loads a table again after this device saved to it', async () => {
    const rows = [{ id: 'b', name: 'Bread' }];
    const { load, hook } = setup(rows, { apply: true });
    await advance(0);
    act(() => reloadTable('branches'));
    expect(load).toHaveBeenCalledTimes(1);
    rows[0] = { id: 'b', name: 'Bun' };
    act(() => reloadTable('products'));
    await advance(0);
    expect(names(hook)).toEqual(['Bun']);
  });
});
