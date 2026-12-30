import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { cn } from '@/lib/utils';
import {
  countText,
  datesText,
  nowText,
  useStaffView,
  type StaffPerson,
  type ViewRange,
} from './data';
import { Amount, CARD, Counts, LINE, RangePicker, SUB, TALL, ViewerPage, Warn } from './parts';
import { useRange } from './range';

function Times({ person, range }: { person: StaffPerson; range: ViewRange }) {
  if (range !== 'today') {
    return (
      <>
        {/* An Admin doesn't clock in, so "0 days in" would say nothing. */}
        {(person.daysIn > 0 || person.state !== 'none') && (
          <span className={SUB}>{countText(person.daysIn, 'day')} in</span>
        )}
        {person.late > 0 && <Warn>{person.late} late</Warn>}
        {person.absent > 0 && <Warn>{person.absent} absent</Warn>}
      </>
    );
  }
  if (person.state === 'absent') return <Warn>Absent</Warn>;
  return (
    <>
      <span className={SUB}>{nowText(person)}</span>
      {person.lateMinutes > 0 && <Warn>Late {person.lateMinutes} min</Warn>}
    </>
  );
}

/** Who is here, late or absent, and what each person sold. */
export function StaffPage() {
  const [range, setRange] = useRange();
  const view = useStaffView(range);
  return (
    <ViewerPage
      title="Staff"
      detail={datesText}
      view={view}
      above={<RangePicker range={range} onChange={setRange} />}
    >
      {(staff) => (
        <>
          <Counts
            items={[
              // "Here" is a word for now, not for a week.
              ...(range === 'today' ? [{ count: staff.here, label: 'Here' }] : []),
              { count: staff.late, label: 'Late' },
              { count: staff.absent, label: 'Absent' },
            ]}
          />
          <section className={cn(CARD, 'py-[4px]')}>
            {staff.people.length === 0 && <p className={cn(LINE, 'm-0')}>No staff yet</p>}
            {staff.people.map((person) => (
              <Link
                key={person.id}
                to={`/staff/${person.id}${range === 'today' ? '' : `?dates=${range}`}`}
                className={cn(LINE, TALL, 'text-text no-underline')}
              >
                <span className="min-w-0 flex-1">
                  <b className="block [overflow-wrap:anywhere]">{person.name}</b>
                  <Times person={person} range={range} />
                </span>
                {(person.count > 0 || person.sales !== 0) && (
                  <span className="text-right">
                    <Amount amount={person.sales} className="block" />
                    <span className={SUB}>{countText(person.count, 'sale')}</span>
                  </span>
                )}
                <RowArrow className="text-neutral-700" />
              </Link>
            ))}
          </section>
        </>
      )}
    </ViewerPage>
  );
}
