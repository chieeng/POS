import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DoneNotice, PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import { RowArrow } from '@/components/ui/row-arrow';
import { download } from '@/features/catalog/export';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { CashMoveSheet } from './CashMoveSheet';
import { useDrawerToday, type EntryType } from './data';
import { ReopenDialog } from './DrawerDetails';
import { DrawerSold } from './DrawerSold';
import { manilaDay, shortDay, timeLabel, timeOn } from './format';
import { OpenDrawerForm } from './OpenDrawerForm';
import {
  countedLater,
  drawerCsv,
  earlierCount,
  expectedFrom,
  flagWords,
  paidBy,
  useDrawerDay,
  useDrawerEntries,
  useDrawerEvents,
  useDrawerSales,
  useLatestDrawer,
  useSlowReload,
  useWaitingSales,
  type DrawerRecord,
  type DrawerSales,
  type FlaggedSale,
} from './report';

const card =
  'flex flex-col gap-[14px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const quiet = 'min-h-[48px] border-transparent bg-neutral-200 px-[8px] text-[15px]';

/**
 * The Owner's Cash drawer (Ritchie's decision of Dec 30, 2026; SHIFT-01 to SHIFT-04): today's
 * drawer and its report in one screen, and any earlier day from the date. What should be in the
 * drawer is hidden until Show is tapped, each time the screen opens, so the closing count stays
 * blind unless the Owner chooses to look.
 */
export function OwnerDrawer() {
  const [params, setParams] = useSearchParams();
  const today = manilaDay(new Date());
  const day = params.get('date') ?? today;
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="flex w-full flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle
        detail={
          // Narrow, with its own arrow: the title stays on one line beside "Offline" at 375 px.
          // Another year's day takes a second line.
          <span className="relative block">
            <DateInput
              aria-label="Day"
              value={day}
              max={today}
              onChange={(event) => {
                if (!event.target.value) return;
                setNotice(null);
                setParams(event.target.value === today ? {} : { date: event.target.value }, {
                  replace: true,
                });
              }}
              className="relative h-[44px] w-[80px] rounded-[10px] bg-neutral-200 pr-[18px] pl-[8px] text-[14px] leading-[1.2] whitespace-normal text-text [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:size-full [&::-webkit-calendar-picker-indicator]:opacity-0"
            />
            <ChevronDown
              size={14}
              strokeWidth={ICON_STROKE}
              aria-hidden
              className="pointer-events-none absolute top-[15px] right-[5px] text-text"
            />
          </span>
        }
      >
        Cash drawer
      </PageTitle>

      {notice && <DoneNotice onGone={() => setNotice(null)}>{notice}</DoneNotice>}
      {/* A new day starts empty: the day before it never shows under the new date. */}
      <PickedDay key={day} day={day} today={today} onDone={setNotice} />
    </div>
  );
}

/** The drawer of the day picked: its report, today's blind count, or that there was none. */
function PickedDay({
  day,
  today,
  onDone,
}: {
  day: string;
  today: string;
  onDone: (message: string | null) => void;
}) {
  const drawer = useDrawerDay(day);
  const record = drawer.data[0] ?? null;
  const waiting = useWaitingSales(day === today && !drawer.loading && record?.status !== 'open');
  return (
    <>
      {waiting > 0 && (
        <PageNotice variant="info">
          {waiting === 1 ? '1 sale waits for a drawer' : `${waiting} sales wait for a drawer`}
        </PageNotice>
      )}

      {drawer.error ? (
        <ReloadNotice>The drawer needs internet</ReloadNotice>
      ) : drawer.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : record ? (
        <Day key={record.id} record={record} today={today} onDone={onDone} />
      ) : day === today ? (
        <OpenToday onOpened={() => onDone('Today’s drawer is open.')} />
      ) : (
        <p className="text-neutral-700">No drawer was opened on this day.</p>
      )}
    </>
  );
}

/** Before today's drawer opens: only the blind count (SHIFT-01). Opening it shows its day. */
function OpenToday({ onOpened }: { onOpened: () => void }) {
  const drawer = useDrawerToday();
  if (drawer.error) return <ReloadNotice>The drawer needs internet</ReloadNotice>;
  if (!drawer.data)
    return (
      <p className="text-neutral-700" role="status">
        Loading…
      </p>
    );
  return <OpenDrawerForm drawer={drawer.data} onOpened={onOpened} />;
}

function Day({
  record,
  today,
  onDone,
}: {
  record: DrawerRecord;
  today: string;
  onDone: (message: string | null) => void;
}) {
  const entries = useDrawerEntries(record.id);
  const events = useDrawerEvents(record.id);
  const sales = useDrawerSales(record.id);
  const latest = useLatestDrawer();
  const salesData = sales.data[0] ?? null;
  const [shown, setShown] = useState(false);
  const [sheet, setSheet] = useState<EntryType | null>(null);
  const [reopening, setReopening] = useState(false);
  const open = record.status === 'open';
  useSlowReload(open);

  // A closed drawer keeps the server's figure; an open one waits for its sales and entries.
  const ready = salesData && !entries.loading && !entries.error;
  const figure =
    record.expectedCash ??
    (ready
      ? expectedFrom(
          record,
          entries.data,
          paidBy(salesData, 'cash'),
          salesData.cashRefunds,
          salesData.cashCorrections,
          salesData.utangCash,
          salesData.utangBackCash,
        ).expected
      : null);
  const failed = sales.error || entries.error;
  const pending = failed ? 'Needs internet' : '…';
  const expected = figure === null ? pending : formatPeso(figure);

  const csv = (
    <Button
      variant="secondary"
      className={cn(quiet, 'w-full')}
      disabled={!ready}
      onClick={() =>
        download(
          `drawer-${record.businessDate}.csv`,
          drawerCsv(record, entries.data, events.data, salesData),
        )
      }
    >
      CSV
    </Button>
  );

  return (
    <>
      {failed && <Alert variant="danger">Couldn’t load the whole drawer. Try again.</Alert>}
      {open ? (
        <section aria-label="Cash in the drawer" className={card}>
          <div className="flex flex-col gap-[4px]">
            <div className="flex items-baseline justify-between gap-[12px] text-[14.5px]">
              <span className="text-neutral-700">Cash that should be here</span>
              <b className="text-accent-2-800">Open</b>
            </div>
            <div className="flex items-center justify-between gap-[12px]">
              <span className="min-w-0 font-heading text-[32px] leading-[1.15] tabular-nums">
                {shown ? (
                  expected
                ) : (
                  <>
                    <span aria-hidden>₱ ••••</span>
                    <span className="sr-only">Hidden</span>
                  </>
                )}
              </span>
              <Button
                variant="secondary"
                className={cn(quiet, 'min-w-[72px] flex-none')}
                aria-label={shown ? 'Hide the cash' : 'Show the cash'}
                onClick={() => setShown(!shown)}
              >
                {shown ? 'Hide' : 'Show'}
              </Button>
            </div>
          </div>
          {record.businessDate === today ? (
            <div className="grid grid-cols-3 gap-[8px]">
              {(['cash_in', 'cash_out'] as const).map((type) => (
                <Button
                  key={type}
                  needsInternet
                  variant="secondary"
                  className={quiet}
                  onClick={() => {
                    onDone(null);
                    setSheet(type);
                  }}
                >
                  {type === 'cash_in' ? 'Cash in' : 'Cash out'}
                </Button>
              ))}
              <CloseLink />
            </div>
          ) : (
            // An earlier drawer nobody closed takes no more cash: it can only be counted.
            <CloseLink />
          )}
        </section>
      ) : (
        <ClosedCard
          record={record}
          earlier={earlierCount(record, events.data)}
          expected={expected}
          actions={
            <div className="grid auto-cols-fr grid-flow-col gap-[8px]">
              {latest.data[0]?.id === record.id && (
                <Button
                  needsInternet
                  variant="secondary"
                  className={quiet}
                  onClick={() => setReopening(true)}
                >
                  Reopen
                </Button>
              )}
              {csv}
            </div>
          }
        />
      )}

      {salesData && salesData.flaggedCount > 0 && (
        <CheckSales sales={salesData} businessDate={record.businessDate} />
      )}

      <DrawerSold
        record={record}
        entries={entries.data}
        events={events.data}
        sales={salesData}
        pending={pending}
        expected={!open || shown ? expected : null}
        csv={open ? csv : null}
      />

      <CashMoveSheet
        open={sheet !== null}
        initialType={sheet ?? 'cash_out'}
        showExpected={shown}
        onOpenChange={(next) => !next && setSheet(null)}
        onRecorded={onDone}
      />
      <ReopenDialog
        open={reopening}
        sessionId={record.id}
        day={record.businessDate}
        onOpenChange={setReopening}
      />
    </>
  );
}

function CloseLink() {
  return (
    <Button
      needsInternet
      asChild
      variant="money"
      className="min-h-[48px] w-full px-[8px] text-[15px]"
    >
      <Link to="/drawer/count" aria-label="Close the drawer">
        Close
      </Link>
    </Button>
  );
}

/** A day that is over: exact, short or over first, then the two amounts it comes from. */
function ClosedCard({
  record,
  earlier,
  expected,
  actions,
}: {
  record: DrawerRecord;
  earlier: string | null;
  expected: string;
  actions: React.ReactNode;
}) {
  const difference = record.overShort;
  const [words, tone] =
    record.status === 'not_counted' || difference === null
      ? ['Not counted', 'text-warn-fg']
      : difference === 0
        ? ['Exact', 'text-accent-2-800']
        : difference < 0
          ? [`Short ${formatPeso(-difference)}`, 'text-danger-fg']
          : [`Over ${formatPeso(difference)}`, 'text-accent-2-800'];
  const later = countedLater(record.businessDate, record.closedAt);
  const when =
    record.status === 'not_counted'
      ? 'Closed when the next drawer opened'
      : `${later ?? `Closed ${record.closedAt ? timeLabel(record.closedAt) : ''}`} by ${record.closedByName ?? ''}`;
  return (
    <section aria-label="Drawer result" className={card}>
      <div className="flex flex-col gap-[2px]">
        <span className="text-[14.5px] text-neutral-700">{when}</span>
        <span className={cn('font-heading text-[32px] leading-[1.15] tabular-nums', tone)}>
          {words}
        </span>
        {earlier && <span className="text-[13px] text-neutral-700">{earlier}</span>}
      </div>
      <dl className="m-0 flex flex-col divide-y divide-divider text-[14.5px] tabular-nums">
        {record.countedCash !== null && (
          <div className="flex justify-between gap-[12px] py-[10px] first:pt-0">
            <dt>Counted</dt>
            <dd className="m-0 font-bold">{formatPeso(record.countedCash)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-[12px] py-[10px] first:pt-0">
          <dt>Should be here</dt>
          <dd className="m-0 font-bold">{expected}</dd>
        </div>
        {record.closingNote && (
          <div className="pt-[10px] [overflow-wrap:anywhere] text-neutral-700">
            <dt className="inline">Note: </dt>
            <dd className="m-0 inline">{record.closingNote}</dd>
          </div>
        )}
      </dl>
      {actions}
    </section>
  );
}

const checkLine = (sale: FlaggedSale, businessDate: string) =>
  [
    sale.salesperson,
    `${timeOn(sale.madeAt, businessDate)}${
      manilaDay(sale.syncedAt) !== manilaDay(sale.madeAt)
        ? `, sent ${shortDay(manilaDay(sale.syncedAt))}`
        : ''
    }`,
    flagWords(sale),
  ].join(' · ');

/** POS-14: the sales the Owner should look at. One opens at once; more open as a list. */
function CheckSales({ sales, businessDate }: { sales: DrawerSales; businessDate: string }) {
  const box = 'rounded-[16px] bg-warn-bg text-[14px] leading-[1.4] text-warn-fg';
  const [first, second] = sales.flagged;
  if (!first) return null;
  if (!second) {
    return (
      <Link
        to={`/sales/${first.id}`}
        state={{ drawerDay: businessDate }}
        className={cn(box, 'flex items-center gap-[12px] px-[16px] py-[12px] no-underline')}
      >
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <b className="block text-[15px]">Check 1 sale</b>
          {checkLine(first, businessDate)}
        </span>
        <RowArrow />
      </Link>
    );
  }
  return (
    <details className={cn(box, 'group px-[16px]')}>
      <summary className="flex min-h-[52px] cursor-pointer list-none items-center justify-between gap-[12px] [&::-webkit-details-marker]:hidden">
        <b className="text-[15px]">Check {sales.flaggedCount} sales</b>
        <ChevronDown
          size={18}
          strokeWidth={ICON_STROKE}
          aria-hidden
          className="-mr-[3.5px] flex-none transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <ul className="flex flex-col divide-y divide-warn-fg/25 border-t border-warn-fg/25 pb-[4px]">
        {sales.flagged.map((sale) => (
          <li key={sale.id}>
            <Link
              to={`/sales/${sale.id}`}
              state={{ drawerDay: businessDate }}
              className="flex min-h-[44px] items-center gap-[12px] py-[10px] text-warn-fg no-underline"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {checkLine(sale, businessDate)}
              </span>
              <span className="flex-none font-bold tabular-nums">{formatPeso(sale.total)}</span>
              <RowArrow />
            </Link>
          </li>
        ))}
      </ul>
      {sales.flaggedCount > sales.flagged.length && (
        <p className="m-0 pb-[12px]">
          Showing {sales.flagged.length} of {sales.flaggedCount}.
        </p>
      )}
    </details>
  );
}
