import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { RowArrow } from '@/components/ui/row-arrow';
import { useBranch } from '@/features/store/data';
import { useFeature } from '@/features/switches/data';
import { useSession } from '@/stores/session';
import {
  netText,
  payslipRows,
  periodText,
  useMyPayslips,
  usePayslipDoc,
  type PayslipDoc,
  WITH_YEAR,
} from './data';
import { PaidWords } from './PaidWords';
import { payslipImage, shareOrDownload } from './payslipImage';

/** The page's one raised card; lists sit flat on the page (SRS 7.2, Round 3). */
const card =
  'flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';

function Off({ title, backTo }: { title: string; backTo: string }) {
  return (
    <main className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle backTo={backTo} backLabel="Back">
        {title}
      </PageTitle>
      <p className="text-neutral-700">Payroll is off.</p>
    </main>
  );
}

/** PAY-08: staff's own finalized payslips, newest first. */
export function MyPayslipsPage() {
  const on = useFeature('payroll');
  const uid = useSession((s) => s.user?.uid ?? '');
  if (!on) return <Off title="My payslips" backTo="/attendance" />;
  return <MyPayslips uid={uid} />;
}

function MyPayslips({ uid }: { uid: string }) {
  const slips = useMyPayslips(uid);
  const sorted = [...slips.data]
    .filter((slip) => slip.finalized)
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle>My payslips</PageTitle>
      {slips.loading ? (
        <p className="text-neutral-700">Loading…</p>
      ) : slips.error ? (
        <PageNotice variant="danger">Could not load your payslips.</PageNotice>
      ) : sorted.length === 0 ? (
        <p className="text-neutral-700">No payslips yet.</p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-divider border-y border-divider"
          aria-label="Payslips"
        >
          {sorted.map((slip) => (
            <li key={slip.id}>
              <Link
                to={`/payslips/${slip.id}`}
                className="flex min-h-[64px] items-center gap-[10px] py-[12px] text-text no-underline"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">
                    {periodText(slip.periodStart, slip.periodEnd)}
                  </span>
                  <span className="block text-[13px] text-neutral-700">
                    <PaidWords slip={slip} />
                  </span>
                </span>
                <span className="font-heading text-[18px]">{netText(slip.net)}</span>
                <RowArrow className="text-neutral-700" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

/** PAY-08: one payslip, to read, share as an image, or print and save as a PDF. */
export function PayslipPage() {
  const on = useFeature('payroll');
  const owner = useSession((s) => s.user?.role === 'owner');
  const { payslipId = '' } = useParams();
  if (!on) return <Off title="Payslip" backTo={owner ? '/payroll' : '/my-payslips'} />;
  return <PayslipView payslipId={payslipId} owner={owner} />;
}

function PayslipView({ payslipId, owner }: { payslipId: string; owner: boolean }) {
  const doc = usePayslipDoc(payslipId);
  const slip = doc.data[0];
  const backTo = owner ? (slip ? `/payroll/runs/${slip.runId}` : '/payroll') : '/my-payslips';
  const backLabel = owner ? 'Back to the pay run' : 'Back to My payslips';

  if (doc.loading) {
    return (
      <main className="px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo={backTo} backLabel={backLabel}>
          Payslip
        </PageTitle>
        <p className="text-neutral-700">Loading…</p>
      </main>
    );
  }
  if (!slip) {
    return (
      <main className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo={backTo} backLabel={backLabel}>
          Payslip
        </PageTitle>
        <PageNotice variant="danger">
          {doc.error ? 'Could not load the payslip.' : 'This payslip is not here.'}
        </PageNotice>
      </main>
    );
  }
  return <PayslipDocument slip={slip} backTo={backTo} backLabel={backLabel} />;
}

function PayslipDocument({
  slip,
  backTo,
  backLabel,
}: {
  slip: PayslipDoc;
  backTo: string;
  backLabel: string;
}) {
  const { branch } = useBranch();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const storeName = branch?.name ?? '';

  const share = async () => {
    setError(null);
    setBusy(true);
    try {
      const blob = await payslipImage(slip, storeName);
      if (!blob) {
        setError('Couldn’t make the image. Print it instead.');
        return;
      }
      await shareOrDownload(blob, `Payslip ${slip.userName} ${slip.periodStart}.png`);
    } catch (caught) {
      // Closing the share sheet is not an error.
      if ((caught as { name?: string })?.name !== 'AbortError') {
        setError('Could not share the image. Try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle
        backTo={backTo}
        backLabel={backLabel}
        detail={slip.finalized ? undefined : 'Draft'}
      >
        Payslip
      </PageTitle>
      <section className={card} aria-label={`Payslip of ${slip.userName}`}>
        {storeName && <p className="text-[13px] text-neutral-700">{storeName} · Payslip</p>}
        <p className="font-heading text-[22px] break-words">{slip.userName}</p>
        <p className="text-[14px]">{periodText(slip.periodStart, slip.periodEnd, WITH_YEAR)}</p>
        <ul className="flex flex-col gap-[6px] border-y border-divider py-[10px] text-[14px]">
          {payslipRows(slip).map((row) => (
            <li key={`${row.label}${row.amount}`} className="flex gap-[10px]">
              <span className="min-w-0 flex-1">{row.label}</span>
              <span className="tabular-nums">{row.amount}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-baseline gap-[10px]">
          <p className="flex-1 font-semibold">Net pay</p>
          <p className={`font-heading text-[30px] ${slip.net < 0 ? 'text-danger-fg' : ''}`}>
            {netText(slip.net)}
          </p>
        </div>
        <p className="text-[13px] text-neutral-700">
          <PaidWords slip={slip} today={WITH_YEAR} />
        </p>
      </section>
      <div className="flex flex-col gap-[8px] print:hidden">
        <Button size="lg" disabled={busy} onClick={() => void share()}>
          {busy ? 'Making the image…' : 'Share as image'}
        </Button>
        <Button variant="secondary" size="lg" onClick={() => window.print()}>
          Print or save as PDF
        </Button>
        {error && <Alert variant="danger">{error}</Alert>}
      </div>
    </main>
  );
}
