import { useEffect, useState } from 'react';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';
import { manilaDay } from './clock';
import type { Person } from './report';

/**
 * Fixing a day (SRS ATT-11; the owner's decisions of Nov 21, 2026): staff ask the Owner with
 * the real times and a reason; the Owner fixes or marks a day directly. Times are "HH:MM",
 * store time; an empty one keeps what is recorded.
 */

const orNull = (value: string) => (value.trim() === '' ? null : value);

export async function requestFix(day: string, timeIn: string, timeOut: string, reason: string) {
  const { error } = await supabase.rpc('request_attendance_fix', {
    p_day: day,
    p_in: orNull(timeIn),
    p_out: orNull(timeOut),
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

export async function fixDay(
  userId: string,
  day: string,
  timeIn: string,
  timeOut: string,
  reason: string,
) {
  const { error } = await supabase.rpc('fix_attendance', {
    p_user: userId,
    p_day: day,
    p_in: orNull(timeIn),
    p_out: orNull(timeOut),
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

export type DayMark = 'absent' | 'rest' | 'clear';

export async function markDay(userId: string, day: string, kind: DayMark, reason: string) {
  const { error } = await supabase.rpc('mark_attendance_day', {
    p_user: userId,
    p_day: day,
    p_kind: kind,
    p_reason: reason.trim(),
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

export async function setRestDay(userId: string, weekday: number | null) {
  const { error } = await supabase.rpc('set_rest_weekday', {
    p_user: userId,
    p_weekday: weekday,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

/** `admin` false: worded for staff, who can't reopen a pay run. */
export function describeFixError(error: unknown, admin = true): string {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  switch (message) {
    case 'invalid_input':
      return 'Check the times and give a reason.';
    case 'out_before_in':
      return 'The time out must be after the time in.';
    case 'payroll_locked':
      return admin
        ? 'Day is in a finalized pay run. Reopen it.'
        : 'That day’s pay is final. Ask the Admin.';
    case 'future_time':
      return 'That time hasn’t happened yet.';
    case 'too_old':
      return 'Over 30 days ago. Ask the Admin.';
    case 'request_pending':
      return 'You already asked to fix this day.';
    case 'has_times':
      return 'This day has times. Fix those instead.';
    case 'not_found':
      return 'Not in this store. Reload the page.';
  }
  if (code === '42501') return 'This account cannot do that.';
  if (typeof message === 'string' && /failed to fetch|networkerror|load failed/i.test(message)) {
    return 'No internet. Connect and try again.';
  }
  return 'Something went wrong. Try again.';
}

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/**
 * The staff, deactivated ones too (their days stay in history), for the Admin. Not the view-only
 * Owner: they are not staff (AUTH-06). Of every store: `placeId` says which.
 */
export function useStaff(reloadKey = 0): { data: Person[]; loading: boolean; error: boolean } {
  const [state, setState] = useState<{ data: Person[]; loading: boolean; error: boolean }>({
    data: [],
    loading: true,
    error: false,
  });
  useEffect(() => {
    let cancelled = false;
    void supabase
      .from('profiles')
      .select('id, display_name, role, active, rest_weekday, created_at, place_id')
      .in('role', ['sales', 'special_sales', 'attendance'])
      .order('display_name')
      .then(({ data, error }) => {
        if (cancelled) return;
        setState({
          loading: false,
          error: !!error,
          data: ((data ?? []) as Record<string, unknown>[]).map((row) => ({
            id: String(row.id),
            name: String(row.display_name ?? ''),
            active: row.active === true,
            placeId: typeof row.place_id === 'string' ? row.place_id : null,
            since: row.created_at ? manilaDay(new Date(String(row.created_at))) : '',
            restWeekday:
              row.rest_weekday === null || row.rest_weekday === undefined
                ? null
                : Number(row.rest_weekday),
          })),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);
  return state;
}
