import { useEffect, useMemo } from 'react';
import { useDeals } from '@/features/deals/data';
import { useDiscounts } from '@/features/discounts/data';
import { useBranch, usePaymentAccounts } from '@/features/store/data';
import {
  rememberedSettings,
  rememberSettings,
  settingsFrom,
  type CheckoutSettings,
} from './checkout';

/**
 * POS-03, POS-04, POS-07: the store's settings, accounts, preset discounts and deals a sale
 * needs. Loaded from the server while online and remembered on the device each time, so a
 * sale made offline uses the last ones seen. `live: false` loads them once, with no Realtime
 * subscription.
 */
export function useCheckoutSettings({ live = true }: { live?: boolean } = {}): CheckoutSettings {
  const { branch } = useBranch();
  const accounts = usePaymentAccounts({ live });
  const discounts = useDiscounts({ live });
  const deals = useDeals({ live });
  const loaded =
    branch &&
    !accounts.loading &&
    !accounts.error &&
    !discounts.loading &&
    !discounts.error &&
    !deals.loading &&
    !deals.error;
  const settings = useMemo(
    () =>
      loaded
        ? settingsFrom(branch, accounts.data, discounts.data, deals.data)
        : rememberedSettings(),
    [loaded, branch, accounts.data, discounts.data, deals.data],
  );
  useEffect(() => {
    if (loaded) rememberSettings(settings);
  }, [loaded, settings]);
  return settings;
}
