import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useLiveRows } from '@/hooks/useLiveRows';
import { getDeviceTag } from '@/lib/device';
import { supabase } from '@/lib/supabase';
import { toBranch, type BranchChanges, type BranchSettings } from './data';

/** ATT-17: the second store, a work place with its own location, hours and late rules. */
export type WorkPlace = Pick<
  BranchSettings,
  | 'id'
  | 'name'
  | 'storeLat'
  | 'storeLng'
  | 'radiusM'
  | 'morningClockIn'
  | 'afternoonClockIn'
  | 'afternoonLine'
  | 'morningOutLine'
  | 'earliestOut'
  | 'graceMinutes'
  | 'lateDeduction'
  | 'latePenalty'
  | 'paidMinutesPerDay'
  | 'afternoonDayCredit'
>;

/** What the main store is called where a store is picked. */
export const MAIN_STORE = 'Main store';

/** The Admin's other stores (Row Level Security: nobody else gets any). `version` loads again. */
export function useWorkPlaces(version = 0) {
  return useLiveRows<WorkPlace>({
    table: 'work_places',
    queryKey: String(version),
    live: false,
    load: () =>
      supabase
        .from('work_places')
        .select(
          'id, name, store_lat, store_lng, radius_m, morning_clock_in, afternoon_clock_in, afternoon_line, morning_out_line, earliest_out, grace_minutes, late_deduction, late_penalty, paid_minutes_per_day, afternoon_day_credit',
        )
        .order('created_at')
        .limit(20),
    // The columns have the same names as the main store's.
    map: toBranch,
  });
}

interface PlaceChoice {
  /** null: the main store. */
  placeId: string | null;
  choose: (placeId: string | null) => void;
}

/** The store picked in the box: kept from page to page until the app is closed. */
export const usePlaceChoice = create<PlaceChoice>((set) => ({
  placeId: null,
  choose: (placeId) => set({ placeId }),
}));

/** The stores and the one picked; `place` null is the main store. */
export function usePickedPlace(version = 0) {
  const places = useWorkPlaces(version);
  const { placeId, choose } = usePlaceChoice();
  return { places, place: places.data.find((each) => each.id === placeId) ?? null, choose };
}

/** Adds a store (id null) or changes one. The server checks, saves and audit-logs it. */
export async function saveWorkPlace(
  id: string | null,
  changes: Omit<BranchChanges, 'owner_clocks_in'>,
): Promise<void> {
  const { error } = await supabase.rpc('save_work_place', {
    p_id: id,
    p_changes: changes,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}

/**
 * Whether the person's store can still be corrected: nothing is kept about them yet, the same
 * four records the server checks. False until known, so a move is never offered in vain.
 */
export function useCanMove(uid: string, ask: boolean): boolean {
  const [free, setFree] = useState<string | null>(null);
  useEffect(() => {
    if (!ask) return;
    let gone = false;
    const any = (table: string, column = 'user_id') =>
      supabase.from(table).select('id').eq(column, uid).limit(1);
    void Promise.all([
      any('attendance'),
      any('approval_requests', 'requested_by'),
      any('cash_advances'),
      any('payslips'),
    ]).then(
      (answers) => {
        if (!gone && answers.every(({ data, error }) => !error && data?.length === 0)) setFree(uid);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [uid, ask]);
  return free === uid;
}

/** AUTH-07: corrects a wrong store, only while nothing is kept about the person. */
export async function setPersonPlace(uid: string, placeId: string | null): Promise<void> {
  const { error } = await supabase.rpc('set_person_place', {
    p_user: uid,
    p_place: placeId,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
}
