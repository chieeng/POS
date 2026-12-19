import type { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;

export interface TableListener {
  /** A row was inserted, updated or deleted. */
  change: (change: Change) => void;
  /** Changes may have been missed (they are not replayed), so load again. */
  resync: () => void;
}

interface Feed {
  table: string;
  channel: RealtimeChannel;
  listeners: Set<TableListener>;
  /** The server confirmed it is sending this table's changes. */
  receiving: boolean;
  /** When its lists were last told to load. */
  syncedAt: number;
}

const feeds = new Map<string, Feed>();
let opened = 0;

/** Coming back to the app loads its lists again, unless they loaded this recently. */
export const RETURN_RELOAD_MS = 30_000;
/** The product list is the one big list (about 100 KB for 500 products; Free plan egress). */
export const PRODUCTS_RETURN_RELOAD_MS = 5 * 60_000;
/** Joined, but no word that changes are being sent: load anyway after this long. */
export const CONFIRM_WAIT_MS = 10_000;
/** While a feed isn't receiving (blocked, or refused), its lists load this often instead. */
export const FALLBACK_RELOAD_MS = 5 * 60_000;

function sync(feed: Feed) {
  feed.syncedAt = Date.now();
  [...feed.listeners].forEach((each) => each.resync());
}

const inUse = () => document.visibilityState === 'visible' && navigator.onLine;

// A phone puts a hidden app's connection to sleep without saying so.
function onReturn() {
  if (!inUse()) return;
  for (const feed of feeds.values()) {
    const wait = feed.table === 'products' ? PRODUCTS_RETURN_RELOAD_MS : RETURN_RELOAD_MS;
    if (Date.now() - feed.syncedAt >= wait) sync(feed);
  }
}

function onFallback() {
  if (!inUse()) return;
  for (const feed of feeds.values()) if (!feed.receiving) sync(feed);
}

let fallback: ReturnType<typeof setInterval> | null = null;

function startCatchUp() {
  document.addEventListener('visibilitychange', onReturn);
  window.addEventListener('online', onReturn);
  fallback = setInterval(onFallback, FALLBACK_RELOAD_MS);
}

function stopCatchUp() {
  document.removeEventListener('visibilitychange', onReturn);
  window.removeEventListener('online', onReturn);
  if (fallback) clearInterval(fallback);
  fallback = null;
}

/** After this device saved a change to a table: its lists load now, without waiting for the feed. */
export function reloadTable(table: string): void {
  for (const feed of feeds.values()) if (feed.table === table) sync(feed);
}

/**
 * One Realtime channel per table (and filter) on this device, shared by every screen that
 * watches it. Each channel receives its own copy of every change, and every copy counts
 * toward the Free plan's Realtime message quota (SRS 7.1), so screens never open their own.
 * Row Level Security decides which changes a user is told about.
 *
 * `filter` is a Realtime filter such as `product_id=eq.<id>`: the server then sends only
 * changes to those rows.
 */
export function watchTable(
  table: string,
  filter: string | undefined,
  listener: TableListener,
): () => void {
  const key = `${table}:${filter ?? '*'}`;
  let feed = feeds.get(key);
  if (!feed) {
    const listeners = new Set<TableListener>();
    // Set from joining until the server says it is sending the table's changes. Anything changed
    // before that moment was never sent, so the lists load once then, the first time and after
    // every reconnect.
    let confirming: ReturnType<typeof setTimeout> | null = null;
    const stopConfirming = () => {
      if (confirming) clearTimeout(confirming);
      confirming = null;
    };
    const opening: Feed = {
      table,
      // Set below: the callbacks need the feed, and the feed needs the channel.
      channel: null as unknown as RealtimeChannel,
      listeners,
      receiving: false,
      syncedAt: Date.now(),
    };
    // A fresh topic each time: a channel being removed may still hold the old one.
    const channel = supabase
      .channel(`live:${key}:${++opened}`)
      .on('system', {}, (message: { extension?: string; status?: string }) => {
        if (message.extension !== 'postgres_changes') return;
        opening.receiving = message.status === 'ok';
        if (opening.receiving && confirming) {
          stopConfirming();
          sync(opening);
        }
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table, ...(filter ? { filter } : {}) },
        (change: Change) => [...listeners].forEach((each) => each.change(change)),
      )
      .subscribe((status) => {
        stopConfirming();
        if (status !== 'SUBSCRIBED') {
          opening.receiving = false;
          return;
        }
        confirming = setTimeout(() => {
          confirming = null;
          sync(opening);
        }, CONFIRM_WAIT_MS);
      });
    opening.channel = channel;
    feed = opening;
    if (feeds.size === 0) startCatchUp();
    feeds.set(key, feed);
  }

  const current = feed;
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size > 0 || feeds.get(key) !== current) return;
    feeds.delete(key);
    if (feeds.size === 0) stopCatchUp();
    void supabase.removeChannel(current.channel);
  };
}
