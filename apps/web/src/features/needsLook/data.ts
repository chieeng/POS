import { ROLE_LABELS } from '@/features/auth/roles';
import type { Role } from '@/features/auth/roles';
import { useLiveRows, type QueryState } from '@/hooks/useLiveRows';
import { supabase } from '@/lib/supabase';

/**
 * SEC-14 (the owner's decision of Nov 29, 2026): what the Owner should look at from the last
 * 7 days, worked out on the server from the audit log and the approval requests. Loaded once
 * when the Owner home opens; no Realtime subscription (SRS 7.1).
 */
export type NeedsALook =
  | { kind: 'roleChange'; at: string; name: string; before: string; after: string; by: string }
  | { kind: 'newDevice'; at: string; name: string; deviceTag: string }
  | { kind: 'manyRequests'; at: string; name: string; day: string; count: number };

type Json = Record<string, unknown>;

export function toNeedsALook(row: Json): NeedsALook {
  const at = String(row.at ?? '');
  const name = String(row.name ?? '');
  if (row.kind === 'roleChange') {
    return {
      kind: 'roleChange',
      at,
      name,
      before: String(row.before ?? ''),
      after: String(row.after ?? ''),
      by: String(row.by ?? ''),
    };
  }
  if (row.kind === 'newDevice') {
    return { kind: 'newDevice', at, name, deviceTag: String(row.deviceTag ?? '') };
  }
  return { kind: 'manyRequests', at, name, day: String(row.day ?? ''), count: Number(row.count) };
}

export function useNeedsALook(): QueryState<NeedsALook> {
  return useLiveRows({
    table: 'audit_logs',
    queryKey: 'needs-a-look',
    load: () => supabase.rpc('owner_needs_a_look'),
    map: toNeedsALook,
    live: false,
  });
}

const roleLabel = (role: string) => ROLE_LABELS[role as Role] ?? role;

/** "Sun, Nov 29". */
const dayText = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

/** "Sun, Nov 29, 5:40 PM", in the store's time zone. */
export const whenText = (at: string) =>
  new Date(at).toLocaleString('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Manila',
  });

/** One line in plain words. */
export function needsALookText(item: NeedsALook): string {
  switch (item.kind) {
    case 'roleChange':
      return `${item.name}'s role changed from ${roleLabel(item.before)} to ${roleLabel(item.after)}${item.by ? ` (by ${item.by})` : ''}.`;
    case 'newDevice':
      return `${item.name} signed in on a new device (${item.deviceTag}).`;
    case 'manyRequests':
      return `${item.name} asked for ${item.count} voids or returns on ${dayText(item.day)}.`;
  }
}
