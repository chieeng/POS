import type { ReactNode } from 'react';
import { Download } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { RowArrow } from '@/components/ui/row-arrow';
import { Segmented } from '@/components/ui/segmented';
import { manilaDay } from '@/features/attendance/clock';
import { download } from '@/features/catalog/export';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { netText, periodText, plural } from './data';
import { PaidWords } from './PaidWords';
import { byPerson, historyCsv, payTotals, usePayHistory, type HistoryRun } from './history';

/** The page's one raised card; lists sit flat on the page (SRS 7.2, Round 3). */
const card =
  'flex flex-col gap-[10px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
const heading = 'font-heading text-[16px] leading-[1.3]';
const field =
  'min-h-[48px] w-full min-w-0 rounded-[12px] border border-divider bg-bg px-[12px] text-[15px]';
const rowLink =
  'flex min-h-[60px] items-center gap-[10px] py-[10px] text-text no-underline hover:bg-text/5';

const VIEWS = [
  { value: 'period', label: 'By period' },
  { value: 'person', label: 'By person' },
] as const;

/** No pay run can be older than the app. */
const FIRST_YEAR = 2026;

const signed = (sign: '+' | '−', amount: number) => `${sign}${formatPeso(amount)}`;

/** PAY-09: finalized pay runs per period and per person, with totals and a CSV. Owner only. */
export function PayHistoryPage() {
  const on = useFeature('payroll');
  if (!on) {
    return (
      <main className="flex flex-col gap-[12px] px-[16px] pt-[4px] pb-[24px]">
        <PageTitle backTo="/payroll" backLabel="Back to Payroll">
          Pay history
        </PageTitle>
        <p className="text-neutral-700">Payroll is off. Turn it on in Settings &gt; Features.</p>
      </main>
    );
  }
  return <PayHistory />;
}

/** The year, the view and the person live in the address, so the phone's Back button keeps them. */
function PayHistory() {
  const branchId = useSession((s) => s.user?.branchId ?? '');
  const [params, setParams] = useSearchParams();
  const thisYear = Number(manilaDay(new Date()).slice(0, 4));
  const years = Array.from(
    { length: Math.max(1, thisYear - FIRST_YEAR + 1) },
    (_, index) => thisYear - index,
  );
  const asked = Number(params.get('year'));
  const year = years.includes(asked) ? asked : thisYear;
  const view = params.get('by') === 'person' ? 'person' : 'period';
  const personId = view === 'person' ? params.get('person') : null;
  const history = usePayHistory(branchId, year);

  const go = (next: { year?: number; by?: string; person?: string }) =>
    setParams(
      {
        year: String(next.year ?? year),
        by: next.by ?? view,
        ...(next.person ? { person: next.person } : {}),
      },
      { replace: true },
    );

  const runs = history.data;
  const people = byPerson(runs);
  const person = people.find((p) => p.userId === personId) ?? null;
  const shown = person
    ? person.slips
    : runs.flatMap((run) => run.slips.map((slip) => ({ run, slip })));
  const totals = payTotals(shown.map((row) => row.slip));

  const back = person ? `/payroll/history?year=${year}&by=person` : '/payroll';
  const fileName = person
    ? `payroll-${year}-${person.name.trim().replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`
    : `payroll-${year}.csv`;

  return (
    <main className="flex w-full max-w-[560px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle backTo={back} backLabel={person ? 'Back to everyone' : 'Back to Payroll'}>
        {person ? person.name : 'Pay history'}
      </PageTitle>
      <div className="flex flex-col gap-[6px]">
        <Label htmlFor="history-year" className="sr-only">
          Year
        </Label>
        <select
          id="history-year"
          value={year}
          onChange={(event) => go({ year: Number(event.target.value), person: person?.userId })}
          className={field}
        >
          {years.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </div>
      {!person && (
        <Segmented
          label="Show pay history"
          options={VIEWS}
          value={view}
          onChange={(next) => go({ by: next })}
        />
      )}

      {history.loading ? (
        <p className="text-neutral-700">Loading…</p>
      ) : history.error ? (
        <PageNotice variant="danger">Couldn&apos;t load the pay history.</PageNotice>
      ) : shown.length === 0 ? (
        <p className="text-neutral-700">No finalized pay runs in {year}.</p>
      ) : (
        <>
          <section className={card} aria-labelledby="history-totals">
            <div>
              <div className="flex min-h-[40px] items-center justify-between gap-[10px]">
                <h2 id="history-totals" className={heading}>
                  Net pay {year}
                </h2>
                <Button
                  variant="secondary"
                  className="min-h-[40px] flex-none"
                  aria-label="Download CSV"
                  onClick={() => download(fileName, historyCsv(shown))}
                >
                  <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
                  CSV
                </Button>
              </div>
              <p className="font-heading text-[34px] leading-[1.15] tabular-nums">
                {netText(totals.net)}
              </p>
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-[10px] gap-y-[4px] text-[14px]">
              <dt>Days paid</dt>
              <dd className="text-right tabular-nums">{totals.days}</dd>
              <dt>Gross pay</dt>
              <dd className="text-right tabular-nums">{formatPeso(totals.gross)}</dd>
              {totals.late > 0 && (
                <>
                  <dt>Late</dt>
                  <dd className="text-right tabular-nums">{signed('−', totals.late)}</dd>
                </>
              )}
              {totals.additions > 0 && (
                <>
                  <dt>Additions</dt>
                  <dd className="text-right tabular-nums">{signed('+', totals.additions)}</dd>
                </>
              )}
              {totals.deductions > 0 && (
                <>
                  <dt>Deductions</dt>
                  <dd className="text-right tabular-nums">{signed('−', totals.deductions)}</dd>
                </>
              )}
              {totals.paid > 0 && (
                <>
                  <dt>Paid</dt>
                  <dd className="text-right tabular-nums">{formatPeso(totals.paid)}</dd>
                </>
              )}
              {totals.toPay > 0 && (
                <>
                  <dt>Still to pay</dt>
                  <dd className="text-right tabular-nums">{formatPeso(totals.toPay)}</dd>
                </>
              )}
            </dl>
          </section>

          {person ? (
            <ul
              className="flex flex-col divide-y divide-divider border-y border-divider"
              aria-label={`Payslips of ${person.name}`}
            >
              {person.slips.map(({ run, slip }) => (
                <li key={slip.id}>
                  <Link to={`/payslips/${slip.id}`} className={rowLink}>
                    <RowText
                      title={periodText(run.periodStart, run.periodEnd)}
                      detail={<PaidWords slip={slip} />}
                    />
                    <Amount value={slip.net} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : view === 'person' ? (
            <ul
              className="flex flex-col divide-y divide-divider border-y border-divider"
              aria-label="People"
            >
              {people.map((p) => (
                <li key={p.userId}>
                  <Link
                    to={`/payroll/history?year=${year}&by=person&person=${p.userId}`}
                    className={rowLink}
                  >
                    <RowText title={p.name} detail={plural(p.slips.length, 'payslip')} />
                    <Amount value={payTotals(p.slips.map((row) => row.slip)).net} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <ul
              className="flex flex-col divide-y divide-divider border-y border-divider"
              aria-label="Pay runs"
            >
              {runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </ul>
          )}
        </>
      )}
    </main>
  );
}

function RunRow({ run }: { run: HistoryRun }) {
  const totals = payTotals(run.slips);
  const people = plural(run.slips.length, 'person', 'people');
  return (
    <li>
      <Link to={`/payroll/runs/${run.id}`} className={rowLink}>
        <RowText
          title={periodText(run.periodStart, run.periodEnd)}
          detail={
            totals.toPay > 0
              ? `${people} · ${formatPeso(totals.toPay)} still to pay`
              : `${people} · all paid`
          }
        />
        <Amount value={totals.net} />
      </Link>
    </li>
  );
}

function RowText({ title, detail }: { title: string; detail: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-semibold break-words">{title}</span>
      <span className="block text-[13px] text-neutral-700">{detail}</span>
    </span>
  );
}

function Amount({ value }: { value: number }) {
  return (
    <>
      <span className={`font-heading text-[18px] ${value < 0 ? 'text-danger-fg' : ''}`}>
        {netText(value)}
      </span>
      <RowArrow className="text-neutral-700" />
    </>
  );
}
