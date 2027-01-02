import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { currentLocation, OFFLINE_READING, ONLINE_READING, type Fix } from '@/features/store/geo';
import { useOnline } from '@/hooks/useOnline';
import { getDeviceTag } from '@/lib/device';
import {
  addToOutbox,
  registerSender,
  sendFailure,
  watchOutboxClock,
  type OutboxItem,
  type SendResult,
} from '@/lib/outbox';
import { callAs } from '@/lib/sending';
import { supabase } from '@/lib/supabase';
import { CLOCK_KEY_PREFIX } from '@/lib/deviceNotes';

/**
 * Clock-in and clock-out (SRS ATT-01..05, ATT-12, ATT-16; the owner's decisions of Nov 21,
 * 2026). The server works out the day; the phone only sends the time and where it was.
 * Offline, the tap waits in the outbox with the phone's time and is sent later.
 */

export type ClockKind = 'clock_in' | 'clock_out';

/** Today's record, as the server keeps it (the fields this screen shows). */
export interface AttendanceRecord {
  workDate: string;
  inAt: Date | null;
  outAt: Date | null;
  startType: 'morning' | 'afternoon' | null;
  lateMinutes: number;
  dayType: 'whole' | 'morning_half' | 'afternoon_half' | null;
  earlyMinutes: number;
  overtimeMinutes: number;
  flags: string[];
  inLocation: string | null;
  outLocation: string | null;
  inDistanceM: number | null;
  inAccuracyM: number | null;
  outDistanceM: number | null;
  outAccuracyM: number | null;
}

/** The day's settings, in minutes after midnight. */
export interface ClockRules {
  latestIn: number;
  ownTime: boolean;
  afternoonStart: number;
  graceMinutes: number;
  afternoonLine: number;
  morningOutLine: number;
  earliestOut: number;
}

export interface AttendanceToday {
  today: string;
  canClock: boolean;
  record: AttendanceRecord | null;
  rules: ClockRules | null;
  storeLocationSet: boolean;
  /**
   * For the staff member's own list of days, worked out as on the Owner's board (ATT-14):
   * their own first clock-in, their usual rest day (0 = Sunday), and the day their account was
   * made. Null when unknown.
   */
  firstIn: string | null;
  restWeekday: number | null;
  since: string | null;
}

type Json = Record<string, unknown>;

const date = (value: unknown) => (typeof value === 'string' ? new Date(value) : null);
const num = (value: unknown) => (value === null || value === undefined ? 0 : Number(value));
const numOrNull = (value: unknown) =>
  value === null || value === undefined ? null : Math.round(Number(value));

export function toRecord(row: Json): AttendanceRecord {
  return {
    workDate: String(row.work_date ?? ''),
    inAt: date(row.in_at),
    outAt: date(row.out_at),
    startType: (row.start_type as AttendanceRecord['startType']) ?? null,
    lateMinutes: num(row.late_minutes),
    dayType: (row.day_type as AttendanceRecord['dayType']) ?? null,
    earlyMinutes: num(row.early_minutes),
    overtimeMinutes: num(row.overtime_minutes),
    flags: Array.isArray(row.flags) ? (row.flags as string[]) : [],
    inLocation: typeof row.in_location === 'string' ? row.in_location : null,
    outLocation: typeof row.out_location === 'string' ? row.out_location : null,
    inDistanceM: numOrNull(row.in_distance_m),
    inAccuracyM: numOrNull(row.in_accuracy_m),
    outDistanceM: numOrNull(row.out_distance_m),
    outAccuracyM: numOrNull(row.out_accuracy_m),
  };
}

export function toToday(raw: unknown): AttendanceToday {
  const data = (raw ?? {}) as Json;
  const rules = data.rules as Json | null | undefined;
  return {
    today: String(data.today ?? ''),
    canClock: data.canClock === true,
    record: data.record ? toRecord(data.record as Json) : null,
    rules: rules
      ? {
          latestIn: num(rules.latestIn),
          ownTime: rules.ownTime === true,
          afternoonStart: num(rules.afternoonStart),
          graceMinutes: num(rules.graceMinutes),
          afternoonLine: num(rules.afternoonLine),
          morningOutLine: num(rules.morningOutLine),
          earliestOut: num(rules.earliestOut),
        }
      : null,
    storeLocationSet: data.storeLocationSet === true,
    firstIn: typeof data.firstIn === 'string' ? data.firstIn : null,
    restWeekday:
      data.restWeekday === null || data.restWeekday === undefined ? null : Number(data.restWeekday),
    since: typeof data.since === 'string' ? data.since : null,
  };
}

/** "YYYY-MM-DD" of a moment, in the store's time. */
export const manilaDay = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

/** "8:00 AM" from minutes after midnight. */
export function clockText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "8:00 AM" from "08:00", as the settings keep a time. */
export function hourText(hhmm: string): string {
  const [h = 0, m = 0] = hhmm.split(':').map(Number);
  return clockText(h * 60 + m);
}

export const timeText = (at: Date) =>
  at.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Manila' });

export const DAY_TYPE_LABELS = {
  whole: 'Whole day',
  morning_half: 'Morning half day',
  afternoon_half: 'Afternoon half day',
} as const;

export const FLAG_LABELS: Record<string, string> = {
  location_not_read: 'Location not read',
  location_not_verified: 'Location not verified',
  store_location_not_set: 'Store location not set',
  sent_late: 'Sent from this phone later',
  clock_ahead: 'Phone clock was ahead',
  edited: 'Changed by the Admin',
};

/**
 * A flag in words; a poor location reading says how far and how precise it was (the Nov 22
 * test): "Location not verified: 230 m away, accuracy 40 m".
 */
export function flagText(flag: string, record: AttendanceRecord): string {
  if (flag === 'location_not_verified') {
    // The reading that was poor: a good time in and a poor time out must not show the good one.
    const atOut =
      record.outLocation === 'not_verified' &&
      (record.inLocation !== 'not_verified' || record.inDistanceM === null);
    const distance = atOut ? record.outDistanceM : record.inDistanceM;
    const accuracy = atOut ? record.outAccuracyM : record.inAccuracyM;
    const parts = [
      distance !== null ? `${distance.toLocaleString('en-PH')} m away` : null,
      accuracy !== null ? `accuracy ${accuracy.toLocaleString('en-PH')} m` : null,
    ].filter(Boolean);
    return parts.length > 0 ? `Location not verified: ${parts.join(', ')}` : FLAG_LABELS[flag]!;
  }
  return FLAG_LABELS[flag] ?? flag;
}

// ---- Sending ------------------------------------------------------------------------------------

interface ClockPayload {
  clientId: string;
  /** Only for a tap that waited offline: the phone's time of the tap. */
  deviceAt: string | null;
  lat: number | null;
  lng: number | null;
  accuracy: number | null;
}

async function callClock(uid: string, kind: ClockKind, payload: ClockPayload): Promise<void> {
  await callAs(uid, kind, { p: payload, p_device_tag: getDeviceTag() });
}

/**
 * Why the server refused a tap that waited on the phone, in words: kept on the phone, shown on
 * the clock screen and copied to the audit log for the Owner.
 */
export function refusalText(code: string): string {
  switch (code) {
    case 'tap_too_old':
      // The owner's decision D of Nov 23, 2026 (ATT-12).
      return 'It was sent more than 24 hours after the tap.';
    case 'already_clocked_in':
      return 'There was already a time in that day.';
    case 'already_clocked_out':
      return 'There was already a time out that day.';
    case 'not_clocked_in':
      return 'There was no time in that day to close.';
    case 'out_before_in':
      return 'The time out was before the time in.';
    case 'outside_radius':
      return 'The phone was too far from the store.';
    case 'payroll_locked':
      return 'The pay for that day was already finished. Tell the Admin.';
  }
  return code;
}

/** Sends a tap that waited in the outbox. */
async function sendClock(item: OutboxItem): Promise<SendResult> {
  try {
    await callClock(item.uid, item.kind as ClockKind, item.payload as unknown as ClockPayload);
    return { sent: true };
  } catch (error) {
    const result = sendFailure(error);
    return 'rejected' in result ? { rejected: refusalText(result.rejected) } : result;
  }
}

/** Lets the outbox send clock taps; called once when the app starts (see outboxSync). */
export function registerClockSenders(): () => void {
  const stopIn = registerSender('clock_in', sendClock);
  const stopOut = registerSender('clock_out', sendClock);
  return () => {
    stopIn();
    stopOut();
  };
}

/** Why a clock tap was refused; outside_radius carries the distance in metres. */
export class ClockError extends Error {
  constructor(
    message: string,
    readonly distance: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Reads the location once (ATT-05); null when it can't, which the server flags. Offline it may
 * take up to 30 s and a reading from the last minute counts (the owner, Nov 29, 2026).
 */
async function readLocation(offline: boolean): Promise<Fix | null> {
  try {
    return await currentLocation(offline ? OFFLINE_READING : ONLINE_READING);
  } catch {
    return null;
  }
}

/** Whether this device says it has no connection. */
export const isOffline = () => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * One tap: online it goes straight to the server; offline (or when the connection drops on
 * the way) it waits in the outbox with the phone's time. Returns 'sent' or 'saved'.
 */
export async function clock(
  kind: ClockKind,
  who: { uid: string; branchId: string },
): Promise<{ result: 'sent' | 'saved'; located: boolean }> {
  const fix = await readLocation(isOffline());
  const payload: ClockPayload = {
    clientId: crypto.randomUUID(),
    deviceAt: null,
    lat: fix?.lat ?? null,
    lng: fix?.lng ?? null,
    accuracy: fix?.accuracy ?? null,
  };
  const save = async () => {
    await addToOutbox({
      id: payload.clientId,
      kind,
      uid: who.uid,
      branchId: who.branchId,
      payload: { ...payload, deviceAt: new Date().toISOString() },
    });
    return { result: 'saved' as const, located: fix !== null };
  };
  if (isOffline()) return save();
  try {
    await callClock(who.uid, kind, payload);
    return { result: 'sent', located: fix !== null };
  } catch (error) {
    const { code, message, details } = (error ?? {}) as {
      code?: unknown;
      message?: unknown;
      details?: unknown;
    };
    // Sent with this person's own session, so "no access" here is about them, not the moment.
    if (code !== '42501' && 'retry' in sendFailure(error)) return save();
    throw new ClockError(
      typeof message === 'string' ? message : 'unknown',
      message === 'outside_radius' && details !== undefined ? Number(details) : null,
    );
  }
}

export function describeClockError(error: unknown): string {
  if (error instanceof ClockError) {
    switch (error.message) {
      case 'outside_radius':
        return error.distance !== null
          ? `You’re ${error.distance.toLocaleString('en-PH')} m from the store. Move closer.`
          : 'Too far from the store. Move closer.';
      case 'already_clocked_in':
        return 'You already clocked in today.';
      case 'already_clocked_out':
        return 'You already clocked out today.';
      case 'not_clocked_in':
        return 'No time in yet. Clock in first.';
      case 'out_before_in':
        return 'Time out is before time in. Check clock.';
      case 'past_midnight':
        return 'It’s past midnight. Tap Fix on yesterday.';
    }
    if (/no access/i.test(error.message)) return 'This account doesn’t clock in.';
  }
  return 'Something went wrong. Try again.';
}

// ---- Today's state, also offline -----------------------------------------------------------

// Forgotten at sign-out (lib/deviceNotes.ts).
const cacheKey = (uid: string) => `${CLOCK_KEY_PREFIX}${uid}`;

function readCache(uid: string): AttendanceToday | null {
  try {
    const raw = localStorage.getItem(cacheKey(uid));
    return raw ? toToday(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

const KEPT = 'pos-clock-kept';

/** The store's lock time from the clock's last answer: Attendance can't read the settings (AUTH-07). */
export function storeIdleMinutes(uid: string): number | null {
  try {
    const kept = JSON.parse(localStorage.getItem(cacheKey(uid)) ?? 'null') as Json | null;
    return typeof kept?.idleLockMinutes === 'number' ? kept.idleLockMinutes : null;
  } catch {
    return null;
  }
}

const watchKept = (onChange: () => void) => {
  window.addEventListener(KEPT, onChange);
  return () => window.removeEventListener(KEPT, onChange);
};

export const useStoreIdleMinutes = (uid: string | undefined) =>
  useSyncExternalStore(watchKept, () => (uid ? storeIdleMinutes(uid) : null));

export interface ClockState {
  /** The store day this state is for ("YYYY-MM-DD"); it turns over at midnight. */
  day: string;
  loading: boolean;
  /** This person clocks in (staff; the Owner only with "Owner clocks in too"). */
  canClock: boolean;
  record: AttendanceRecord | null;
  rules: ClockRules | null;
  storeLocationSet: boolean;
  /** For the list of own days (null until the server has answered once). */
  person: Pick<AttendanceToday, 'firstIn' | 'restWeekday' | 'since'> | null;
  /** A tap waiting on this phone, today. */
  waitingIn: Date | null;
  waitingOut: Date | null;
  /** A tap the server refused for good, in the last 30 days: which, when, and why. */
  refused: { kind: ClockKind; at: Date; reason: string } | null;
  clockedIn: boolean;
  clockedOut: boolean;
  reload: () => void;
}

/**
 * Today's attendance for the signed-in person: from the server when online (kept on the
 * phone for later), plus any taps still waiting in the outbox, so the clock screen and the
 * Sell gate work offline too.
 */
export function useClockState(uid: string | undefined, isOwner: boolean): ClockState {
  const online = useOnline();
  const [server, setServer] = useState<AttendanceToday | null>(() => (uid ? readCache(uid) : null));
  const [fetched, setFetched] = useState(false);
  const [waiting, setWaiting] = useState<OutboxItem[]>([]);
  const [runs, setRuns] = useState(0);
  const reload = useCallback(() => setRuns((n) => n + 1), []);
  const [today, setToday] = useState(() => manilaDay(new Date()));

  useEffect(() => {
    if (!uid) return undefined;
    return watchOutboxClock(uid, setWaiting);
  }, [uid]);

  // At midnight the screen turns to the new day: Clock in, never yesterday's Clock out
  // (the owner's decision H of Nov 23, 2026).
  useEffect(() => {
    const timer = setInterval(() => setToday(manilaDay(new Date())), 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!uid) return undefined;
    let cancelled = false;
    if (!online) return undefined;
    void supabase.rpc('attendance_today').then(({ data, error }) => {
      if (cancelled) return;
      if (!error) {
        setServer(toToday(data));
        try {
          localStorage.setItem(cacheKey(uid), JSON.stringify(data));
          window.dispatchEvent(new Event(KEPT));
        } catch {
          // A private window: the screen still works online.
        }
      }
      setFetched(true);
    });
    return () => {
      cancelled = true;
    };
    // A tap leaving the outbox changes what the server has.
  }, [uid, online, runs, waiting.length, today]);

  const record = server && server.today === today ? server.record : null;
  const tapAt = (item: OutboxItem) =>
    new Date(String((item.payload as Json).deviceAt ?? new Date(item.madeAt).toISOString()));
  const tapDay = (item: OutboxItem) => manilaDay(tapAt(item));
  const pending = waiting.filter((item) => item.status === 'waiting' && tapDay(item) === today);
  const tap = (kind: ClockKind) => pending.find((item) => item.kind === kind);
  const inItem = tap('clock_in');
  const outItem = tap('clock_out');
  // A refused tap is shown while a fix request can still be sent for its day (30 days).
  const fixable = manilaDay(new Date(Date.parse(`${today}T12:00:00+08:00`) - 30 * 86_400_000));
  const refusedItem = [...waiting]
    .reverse()
    .find((item) => item.status === 'needsAttention' && tapDay(item) >= fixable);
  const waitingIn = inItem ? new Date(String((inItem.payload as Json).deviceAt)) : null;
  const waitingOut = outItem ? new Date(String((outItem.payload as Json).deviceAt)) : null;

  return {
    day: today,
    // Offline with nothing saved: not loading, nothing known (the clock still works).
    loading: online && !fetched && !server,
    canClock: server ? server.canClock : !isOwner,
    record,
    rules: server?.rules ?? null,
    storeLocationSet: server?.storeLocationSet ?? true,
    person: server
      ? { firstIn: server.firstIn, restWeekday: server.restWeekday, since: server.since }
      : null,
    waitingIn,
    waitingOut,
    refused: refusedItem
      ? {
          kind: refusedItem.kind as ClockKind,
          at: tapAt(refusedItem),
          reason: refusalText(refusedItem.error ?? 'Refused.'),
        }
      : null,
    clockedIn: !!record?.inAt || waitingIn !== null,
    clockedOut: !!record?.outAt || waitingOut !== null,
    reload,
  };
}
