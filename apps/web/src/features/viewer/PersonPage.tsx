import { useParams } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { countText, datesText, dayText, dayTimesText, usePersonView } from './data';
import { Amount, BigAmount, CARD, LINE, RangePicker, SUB, TALL, ViewerPage, Warn } from './parts';
import { useRange } from './range';

const LABEL = { today: 'Sales today', week: 'Sales this week', month: 'Sales this month' } as const;

/** One person's sales and days, opened from Staff. */
export function PersonPage() {
  const { id = '' } = useParams();
  const [range, setRange] = useRange();
  const view = usePersonView(id, range);
  return (
    <ViewerPage
      title={view.data?.name ?? 'Staff'}
      detail={datesText}
      backTo={`/staff${range === 'today' ? '' : `?dates=${range}`}`}
      view={view}
      above={<RangePicker range={range} onChange={setRange} />}
    >
      {(person) => {
        const late = [
          person.late > 0 && `${person.late} late`,
          person.absent > 0 && `${person.absent} absent`,
        ].filter(Boolean);
        // An Admin doesn't clock in: they have sales, but no attendance on any day.
        const clocksIn = person.days.some((day) => day.state !== 'none');
        return (
          <>
            <BigAmount label={LABEL[range]} amount={person.sales}>
              {range !== 'today' && clocksIn && (
                <span className="mt-[2px] text-[16px]">
                  {countText(person.daysIn, 'day')} in
                  {late.length > 0 && (
                    <>
                      {' · '}
                      <b className="text-warn-fg">{late.join(' · ')}</b>
                    </>
                  )}
                </span>
              )}
            </BigAmount>
            <section className={cn(CARD, 'py-[4px]')}>
              {person.days.length === 0 && <p className={cn(LINE, 'm-0')}>Nothing yet</p>}
              {person.days.map((day) => (
                <div key={day.day} className={cn(LINE, TALL)}>
                  <span className="min-w-0">
                    <b className="block">{dayText(day.day)}</b>
                    {day.state === 'absent' ? (
                      <Warn>Absent</Warn>
                    ) : (
                      <span className={SUB}>{dayTimesText(day)}</span>
                    )}
                    {day.lateMinutes > 0 && <Warn>Late {day.lateMinutes} min</Warn>}
                  </span>
                  {day.sales !== 0 && <Amount amount={day.sales} />}
                </div>
              ))}
            </section>
          </>
        );
      }}
    </ViewerPage>
  );
}
