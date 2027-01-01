import type { ReactNode } from 'react';
import { Download } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageNotice, PageTitle } from '@/components/page-chrome';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { OpenMore } from '@/components/ui/open-more';
import { RowArrow } from '@/components/ui/row-arrow';
import { Segmented } from '@/components/ui/segmented';
import { manilaDay } from '@/features/attendance/clock';
import { download } from '@/features/catalog/export';
import { usePickedPlace } from '@/features/store/places';
import { StoreBox } from '@/features/store/StoreBox';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { netText, periodText, plural } from './data';
import { PaidWords } from './PaidWords';
import { PayrollOff } from './PayrollOff';
import { card, field, heading, listCard, page, rowLink } from './look';
import { byPerson, historyCsv, payTotals, usePayHistory, type HistoryRun } from './history';

const VIEWS = [
  { value: 'period', label: 'By period' },
  { value: 'person', label: 'By person' },
] as const;

const fileWords = (name: string) => name.trim().replace(/[^\p{L}\p{N}]+/gu, '-');

/** No pay run can be older than the app. */
const FIRST_YEAR = 2026;

const signed = (sign: '+' | '−', amount: number) => `${sign}${formatPeso(amount)}`;

/** PAY-09: finalized pay runs per period and per person, with totals and a CSV. Owner only. */
export function PayHistoryPage() {
  const on = useFeature('payroll');
  if (!on) return <PayrollOff title="Pay history" backTo="/payroll" />;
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
  const all = usePayHistory(branchId, year);
  const { places, place, choose } = usePickedPlace();
  const placeId = place?.id ?? null;
  const history = {
    // One person's slips are all theirs, whatever store the box is on.
    data: personId ? all.data : all.data.filter((run) => (run.placeId ?? null) === placeId),
    loading: all.loading || places.loading,
    error: all.error || places.error,
  };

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
    ? `payroll-${year}-${fileWords(person.name)}.csv`
    : `payroll-${place ? `${fileWords(place.name)}-` : ''}${year}.csv`;

  return (
    <div className={page}>
      <PageTitle backTo={back} backLabel={person ? 'Back to everyone' : 'Back to Payroll'}>
        {person ? person.name : 'Pay history'}
      </PageTitle>
      {!person && <StoreBox places={places.data} value={placeId} onChange={choose} />}
      <div className="flex items-center gap-[10px]">
        <Label htmlFor="history-year" className="sr-only">
          Year
        </Label>
        <select
          id="history-year"
          value={year}
          onChange={(event) => go({ year: Number(event.target.value), person: person?.userId })}
          className={cn(field, 'min-h-[48px]', !person && 'w-[96px] flex-none')}
        >
          {years.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        {!person && (
          <Segmented
            label="Show pay history"
            options={VIEWS}
            value={view}
            onChange={(next) => go({ by: next })}
            className="flex-1"
          />
        )}
      </div>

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
              <div className="flex min-h-[44px] items-center justify-between gap-[10px]">
                <h2 id="history-totals" className={heading}>
                  Net pay {year}
                </h2>
                <Button
                  variant="secondary"
                  size="md"
                  className="flex-none"
                  aria-label="Download CSV"
                  onClick={() => download(fileName, historyCsv(shown))}
                >
                  <Download size={15} strokeWidth={ICON_STROKE} aria-hidden />
                  Download
                </Button>
              </div>
              <p className="font-heading text-[34px] leading-[1.15] tabular-nums">
                {netText(totals.net)}
              </p>
            </div>
            {(totals.paid > 0 || totals.toPay > 0) && (
              <dl className={sums}>
                {totals.paid > 0 && <Sum label="Paid" amount={formatPeso(totals.paid)} />}
                {totals.toPay > 0 && <Sum label="Still to pay" amount={formatPeso(totals.toPay)} />}
              </dl>
            )}
            <OpenMore title="How it adds up" className="-mb-[16px] border-t border-b-0">
              <dl className={sums}>
                <Sum label="Days paid" amount={totals.days} />
                <Sum label="Gross pay" amount={formatPeso(totals.gross)} />
                {totals.late > 0 && <Sum label="Late" amount={signed('−', totals.late)} />}
                {totals.additions > 0 && (
                  <Sum label="Additions" amount={signed('+', totals.additions)} />
                )}
                {totals.deductions > 0 && (
                  <Sum label="Deductions" amount={signed('−', totals.deductions)} />
                )}
              </dl>
            </OpenMore>
          </section>

          {person ? (
            <ul className={listCard} aria-label={`Payslips of ${person.name}`}>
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
            <ul className={listCard} aria-label="People">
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
            <ul className={listCard} aria-label="Pay runs">
              {runs.map((run) => (
                <RunRow key={run.id} run={run} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const sums = 'grid grid-cols-[1fr_auto] gap-x-[10px] gap-y-[6px] text-[14px]';

function Sum({ label, amount }: { label: string; amount: ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">{amount}</dd>
    </>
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
