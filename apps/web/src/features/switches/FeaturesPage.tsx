import { useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useBranch } from '@/features/store/data';
import { useOnline } from '@/hooks/useOnline';
import { setFeature } from './data';
import { FEATURE_KEYS, FEATURES, type FeatureKey } from './keys';
import { PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';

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
    return <ReloadNotice>Couldn&apos;t load the settings</ReloadNotice>;
  }

  const toggle = async (key: FeatureKey, on: boolean) => {
    setBusy(key);
    setProblem(null);
    try {
      await setFeature(key, on);
    } catch {
      setProblem('That didn’t save. Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[22px] md:pt-[22px]">
      <PageTitle backTo="/settings" backLabel="Back to settings">
        Features
      </PageTitle>
      {!online && <PageNotice variant="offline">Needs internet to change.</PageNotice>}
      {problem && <Alert variant="danger">{problem}</Alert>}
      <section
        aria-label="Features"
        className="flex flex-col rounded-[16px] bg-surface px-[16px] py-[2px] shadow-[var(--shadow-md)]"
      >
        {FEATURE_KEYS.map((key) => {
          const { label, detail } = FEATURES[key];
          const id = `feature-${key}`;
          return (
            <div
              key={key}
              className="flex min-h-[60px] items-center gap-[14px] border-b border-divider py-[8px] last:border-b-0"
            >
              <div className="flex-1 leading-[1.35]">
                <Label htmlFor={id} className="mb-0 text-[15px] font-semibold text-text">
                  {label}
                </Label>
                <p id={`${id}-hint`} className="m-0 text-[13px] text-neutral-700">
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
