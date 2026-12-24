import { CircleCheck, CircleMinus, CirclePlus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import {
  closeDrawer,
  countedTotal,
  DENOMINATIONS,
  describeDrawerError,
  emptyCounts,
  useDrawerToday,
  type CloseResult,
  type Counts,
} from './data';
import { BillChip, DenominationList } from './DenominationList';
import { shortDay, timeLabel } from './format';
import { PageNotice, DoneNotice } from '@/components/page-chrome';

/**
 * Cash Drawer.dc.html 8c/8d (SHIFT-03): the Owner or Special Sales counts the drawer by
 * denomination and closes it. The count is blind: expected cash and the over/short come
 * back from the server only after the count is in (the Owner's decision, Oct 31, 2026).
 */
export function CountDrawerPage() {
  const drawer = useDrawerToday();
  const [counts, setCounts] = useState<Counts>(emptyCounts);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CloseResult | null>(null);
  const session = drawer.data?.session ?? null;
  const counted = countedTotal(counts);
  // Today's open drawer; or, before today's opens, an earlier one never closed (the owner's
  // decision of Nov 13, 2026).
  const stale = !session ? (drawer.data?.stale ?? null) : null;
  const target =
    session?.status === 'open'
      ? { id: session.id, day: 'today’s', opened: session }
      : stale
        ? { id: stale.id, day: `${shortDay(stale.businessDate)}’s`, opened: null }
        : null;

  const close = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await closeDrawer(counts, note.trim() || null, target.id));
      setConfirming(false);
    } catch (caught) {
      const { message } = (caught ?? {}) as { message?: unknown };
      setError(
        message !== 'drawer_not_open'
          ? describeDrawerError(caught)
          : stale
            ? `Today’s drawer was opened meanwhile, so ${shortDay(stale.businessDate)}’s was closed as not counted.`
            : 'No drawer is open any more: someone may have closed it already.',
      );
      setConfirming(false);
      drawer.reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full max-w-[1040px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* After closing, the page says what happened (the Tester, Nov 29, 2026). */}
      <PageHeader
        title={result ? 'Drawer closed' : 'Count the drawer'}
        backTo="/drawer"
        backLabel="Back to the drawer"
      />

      {drawer.error ? (
        <PageNotice variant="danger">
          <b>The drawer needs internet.</b> Connect and try again.
        </PageNotice>
      ) : drawer.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : result ? (
        <Revealed result={result} />
      ) : !target ? (
        <>
          {error && <Alert variant="danger">{error}</Alert>}
          <p className="text-neutral-700">
            There is no open drawer to count. <Link to="/drawer">Back to the drawer</Link>
          </p>
        </>
      ) : (
        <div className="grid gap-[18px] md:grid-cols-[1fr_300px] xl:grid-cols-[1fr_340px]">
          <DenominationList counts={counts} onChange={setCounts} />

          <div className="flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)] md:self-start md:p-[20px]">
            <h2 className="hidden text-[20px] md:block first-letter:uppercase">
              {target.day} drawer
            </h2>
            {target.opened ? (
              <p className="hidden text-[14px] text-neutral-700 md:block">
                Opened at {timeLabel(target.opened.openedAt)} by {target.opened.openedByName}, with{' '}
                {formatPeso(target.opened.openingCash)}.
              </p>
            ) : (
              stale && (
                <Alert variant="info">
                  {target.day} drawer was never closed (opened by {stale.openedByName} with{' '}
                  {formatPeso(stale.openingCash)}). Count it before today’s drawer opens. Sales made
                  today before this count wait for today’s drawer, so keep their cash apart.
                </Alert>
              )
            )}
            <div className="flex items-baseline justify-between md:border-t md:border-divider md:pt-[8px]">
              <span className="text-[16px] font-semibold">Counted</span>
              <span className="font-heading text-[28px] tabular-nums">{formatPeso(counted)}</span>
            </div>
            <p className="flex items-center gap-[6px] text-[13px] text-neutral-700">
              Blind count
              <InfoTip label="About the blind count">
                Expected cash and any difference show after you close the drawer.
              </InfoTip>
            </p>
            <div className="flex flex-col gap-[6px]">
              <Label htmlFor="closing-note" className="text-[13px]">
                Note for the Owner (optional)
              </Label>
              <textarea
                id="closing-note"
                value={note}
                maxLength={200}
                rows={2}
                placeholder="For example: one ₱500 bill looks torn"
                onChange={(event) => setNote(event.target.value)}
                className="min-h-[64px] rounded-[12px] border-2 border-transparent bg-neutral-200 px-[14px] py-[10px] text-[14px] outline-none focus-visible:border-accent"
              />
            </div>
            {error && <Alert variant="danger">{error}</Alert>}
            <Button
              needsInternet
              variant="money"
              className="min-h-[54px] w-full text-[18px]"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Close drawer
            </Button>
          </div>
        </div>
      )}

      <Dialog open={confirming} onOpenChange={(open) => !open && !busy && setConfirming(false)}>
        <DialogContent>
          <DialogTitle>
            Close {target?.day} drawer with {formatPeso(counted)} counted?
          </DialogTitle>
          {/* Pop-up set 2: the count by bill under the amount. */}
          <ul aria-label="Counted bills and coins" className="flex flex-col">
            {DENOMINATIONS.filter((bill) => counts[bill] > 0).map((bill) => (
              <li key={bill} className="flex items-center gap-[10px] py-[3px] text-[14px]">
                <BillChip bill={bill} className="h-[26px] w-[56px] text-[12px]" />
                <span className="text-neutral-700">× {counts[bill]}</span>
                <span className="flex-1 text-right tabular-nums">
                  {formatPeso(bill * counts[bill])}
                </span>
              </li>
            ))}
          </ul>
          <DialogDescription>
            {target?.opened
              ? 'The count can’t be changed after closing. Later sales go to tomorrow’s drawer.'
              : 'The count can’t be changed after closing. Then open today’s drawer as usual.'}
          </DialogDescription>
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
                Keep counting
              </Button>
            </DialogClose>
            <Button
              needsInternet
              variant="money"
              className="min-h-[46px] px-[22px]"
              disabled={busy}
              onClick={() => void close()}
            >
              {busy ? 'Closing…' : 'Close drawer'}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** After closing: what was expected, what was counted, and the exact difference. */
function Revealed({ result }: { result: CloseResult }) {
  const { expected, counted, overShort, late, waitingCash } = result;
  const short = overShort < 0;
  const Icon = overShort === 0 ? CircleCheck : short ? CircleMinus : CirclePlus;
  const [doneShown, setDoneShown] = useState(true);
  return (
    <div className="flex max-w-[480px] flex-col gap-[12px] text-[15px]">
      {doneShown && (
        <DoneNotice onGone={() => setDoneShown(false)}>
          {late
            ? 'The earlier drawer is closed. Open today’s drawer next.'
            : 'The drawer is closed.'}
        </DoneNotice>
      )}
      {/* Round 3: the result is the main thing; the difference is the colour that matters. */}
      <section
        aria-label="Count result"
        className="flex flex-col gap-[8px] rounded-[16px] bg-surface px-[16px] md:px-[18px] py-[16px] shadow-[var(--shadow-md)]"
      >
        {/* The difference is the one big figure, at the right; counted and expected sit under it
            on the same grid as every other page (the owner, Dec 6, 2026). */}
        <div
          className={cn(
            'flex items-center justify-between gap-[12px] rounded-[12px] px-[14px] py-[10px] font-bold',
            short ? 'bg-danger-bg text-danger-fg' : 'bg-accent-2-100 text-accent-2-800',
          )}
        >
          <span className="flex items-center gap-[6px] text-[16px]">
            <Icon size={18} strokeWidth={ICON_STROKE} aria-hidden />
            {overShort === 0 ? 'Exact' : short ? 'Short' : 'Over'}
          </span>
          <span className="font-heading text-[30px] leading-[1.1] font-normal whitespace-nowrap tabular-nums">
            {overShort === 0
              ? formatPeso(0)
              : `${short ? '−' : '+'}${formatPeso(Math.abs(overShort))}`}
          </span>
        </div>
        <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-[12px] gap-y-[6px] px-[14px] text-[14.5px] tabular-nums">
          <dt className="text-neutral-700">Counted</dt>
          <dd className="m-0 text-right font-semibold">{formatPeso(counted)}</dd>
          <dt className="text-neutral-700">Expected</dt>
          <dd className="m-0 text-right">{formatPeso(expected)}</dd>
        </dl>
      </section>
      {late && waitingCash > 0 && (
        <Alert variant="info">
          {formatPeso(waitingCash)} in cash sales were made today before this count. If that cash is
          in the drawer, it explains an overage.
        </Alert>
      )}
      {/* The next step is clear (Round 3): open today's drawer after a late count, else sell. */}
      <Button asChild size="lg" className="mt-[4px]">
        {late ? (
          <Link to="/drawer">Open today’s drawer</Link>
        ) : (
          <Link to="/sell">Back to Sell</Link>
        )}
      </Button>
      {!late && (
        <Button asChild variant="ghost" className="self-center underline underline-offset-[3px]">
          <Link to="/drawer">Done</Link>
        </Button>
      )}
    </div>
  );
}
