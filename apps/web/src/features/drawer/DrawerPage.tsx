import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Calculator,
  ChevronRight,
  ClipboardList,
  LockOpen,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { CashMoveSheet } from './CashMoveSheet';
import { useDrawerToday, type EntryType } from './data';
import { shortDay, timeLabel } from './format';
import { OpenDrawerForm } from './OpenDrawerForm';
import { PageTitle, PageNotice, DoneNotice } from '@/components/page-chrome';

/**
 * Cash drawer (SRS 3.4): open today's drawer and record cash in and out (every role); the
 * Owner and Special Sales also count and close it (SHIFT-03).
 */
export function DrawerPage() {
  const role = useSession((s) => s.user?.role);
  const isOwner = role === 'owner';
  const canClose = isOwner || role === 'special_sales';
  const drawer = useDrawerToday();
  const [sheet, setSheet] = useState<EntryType | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const session = drawer.data?.session ?? null;

  return (
    <div className="flex w-full max-w-[560px] flex-col gap-[16px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      {/* The day sits beside the name, like the Owner's "Today" (no row of its own). */}
      <PageTitle detail={drawer.data ? shortDay(drawer.data.today) : undefined}>
        {drawer.data && !session ? 'Open drawer' : 'Cash drawer'}
      </PageTitle>

      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}

      {drawer.error ? (
        <PageNotice variant="danger">
          <b>The drawer needs internet.</b> Connect and try again.
        </PageNotice>
      ) : drawer.loading || !drawer.data ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !session ? (
        <OpenDrawerForm
          drawer={drawer.data}
          onOpened={() => {
            setNotice('Today’s drawer is open.');
            drawer.reload();
          }}
        />
      ) : session.status === 'open' ? (
        <>
          {/* Round 3: the open drawer is the main thing, with its one money action inside. */}
          <section
            aria-label="Today’s drawer"
            className="flex flex-col gap-[12px] rounded-[16px] bg-surface px-[18px] pt-[16px] pb-[18px] shadow-[var(--shadow-md)]"
          >
            <div className="flex items-center gap-[8px] text-[14px] text-neutral-700">
              <LockOpen
                size={17}
                strokeWidth={ICON_STROKE}
                className="flex-none text-accent-2-700"
                aria-hidden
              />
              <span>
                <b className="text-text">Open</b> since {timeLabel(session.openedAt)} ·{' '}
                {session.openedByName}
              </span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-[15px] font-semibold">Opening cash</span>
              <span className="font-heading text-[30px] tabular-nums">
                {formatPeso(session.openingCash)}
              </span>
            </div>
            {canClose && (
              <Button needsInternet asChild variant="money" size="lg">
                <Link to="count">
                  <Calculator size={19} strokeWidth={ICON_STROKE} aria-hidden />
                  Close drawer
                </Link>
              </Button>
            )}
          </section>
          <div className="grid grid-cols-2 gap-[10px]">
            <Button
              needsInternet
              variant="secondary"
              className="min-h-[52px] border-transparent bg-neutral-200 text-[16px]"
              onClick={() => {
                setNotice(null);
                setSheet('cash_in');
              }}
            >
              <ArrowDownToLine size={18} strokeWidth={ICON_STROKE} aria-hidden />
              Cash in
            </Button>
            <Button
              needsInternet
              variant="secondary"
              className="min-h-[52px] border-transparent bg-neutral-200 text-[16px]"
              onClick={() => {
                setNotice(null);
                setSheet('cash_out');
              }}
            >
              <ArrowUpFromLine size={18} strokeWidth={ICON_STROKE} aria-hidden />
              Cash out
            </Button>
          </div>
        </>
      ) : (
        <section
          aria-label="Today’s drawer"
          className="flex flex-col gap-[12px] rounded-[16px] bg-surface px-[18px] py-[16px] shadow-[var(--shadow-md)]"
        >
          <p className="text-[15px] leading-[1.4]">
            <b>Today’s drawer is closed.</b> Sales from now on go to tomorrow’s drawer.
          </p>
          {/* No dead end (Round 3 states board): selling goes on. */}
          <Button
            asChild
            variant="secondary"
            className="min-h-[48px] border-transparent bg-neutral-200"
          >
            <Link to="/sell">Back to Sell</Link>
          </Button>
        </section>
      )}

      {isOwner && (
        <Link
          to="report"
          className="flex min-h-[48px] items-center gap-[10px] border-t border-divider text-[15px] font-semibold text-text no-underline"
        >
          <ClipboardList size={18} strokeWidth={ICON_STROKE} aria-hidden />
          Drawer report
          <ChevronRight
            size={18}
            strokeWidth={ICON_STROKE}
            className="ml-auto text-neutral-700"
            aria-hidden
          />
        </Link>
      )}

      <CashMoveSheet
        open={sheet !== null}
        initialType={sheet ?? 'cash_out'}
        onOpenChange={(open) => !open && setSheet(null)}
        onRecorded={setNotice}
      />
    </div>
  );
}
