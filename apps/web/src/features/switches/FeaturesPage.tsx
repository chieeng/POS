import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useBranch } from '@/features/store/data';
import { useOnline } from '@/hooks/useOnline';
import { setFeature } from './data';
import { FEATURE_KEYS, FEATURES, type FeatureKey } from './keys';
import { PageTitle, PageNotice } from '@/components/page-chrome';

/**
 * Settings > Features (the owner's decision of Nov 29, 2026): the parts built early, each OFF
 * until the Owner turns it on. With a part off, nothing of it shows anywhere else. The store's
 * row is live, so a change shows on every device at once.
 */
export function FeaturesPage() {
  const { branch, loading, error } = useBranch();
  const online = useOnline();
  const [busy, setBusy] = useState<FeatureKey | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  if (loading) return <p className="p-[18px] text-neutral-700">Loading…</p>;
  if (error || !branch) {
    return (
      <PageNotice variant="danger" className="m-[18px]">
        Couldn&apos;t load the settings. Check your connection and reload.
      </PageNotice>
    );
  }

  const toggle = async (key: FeatureKey, on: boolean) => {
    setBusy(key);
    setProblem(null);
    try {
      await setFeature(key, on);
    } catch {
      setProblem('That didn’t save. Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[14px] px-[14px] pt-[14px] pb-[24px] md:px-[22px] md:pt-[22px]">
      <PageTitle backTo="/settings" backLabel="Back to settings">
        Features
      </PageTitle>
      <p className="m-0 text-[14px] text-neutral-700">
        Parts of the app that are ready but not in use yet. Each stays off until you turn it on;
        while it is off, nothing of it shows anywhere.
      </p>
      {!online && <PageNotice variant="offline">Needs internet to change.</PageNotice>}
      {problem && <Alert variant="danger">{problem}</Alert>}
      <section
        aria-label="Features"
        className="flex flex-col gap-[14px] rounded-[30px] bg-surface px-[18px] py-[18px] md:px-[22px]"
      >
        {FEATURE_KEYS.map((key) => {
          const { label, detail } = FEATURES[key];
          const id = `feature-${key}`;
          return (
            <div key={key} className="flex items-start gap-[14px]">
              <div className="flex-1">
                <Label htmlFor={id} className="text-[15px] font-semibold">
                  {label}
                </Label>
                <p id={`${id}-hint`} className="mt-[3px] text-[12.5px] text-neutral-700">
                  {detail}
                </p>
              </div>
              <Switch
                id={id}
                checked={branch.features[key] === true}
                disabled={!online || busy !== null}
                aria-describedby={`${id}-hint`}
                onCheckedChange={(on) => void toggle(key, on)}
              />
            </div>
          );
        })}
      </section>
    </div>
  );
}
