import { useBranch } from '@/features/store/data';
import { getDeviceTag } from '@/lib/device';
import { reloadTable } from '@/lib/realtime';
import { supabase } from '@/lib/supabase';
import type { FeatureKey } from './keys';

/** Whether a part built early is on for this store. Off while the store's row is loading. */
export function useFeature(key: FeatureKey): boolean {
  const { branch } = useBranch();
  return branch?.features[key] === true;
}

/** The Owner turns one part on or off (server: set_feature, Owner with 2-step, audit-logged). */
export async function setFeature(key: FeatureKey, on: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_feature', {
    p_key: key,
    p_on: on,
    p_device_tag: getDeviceTag(),
  });
  if (error) throw error;
  reloadTable('branches');
}
