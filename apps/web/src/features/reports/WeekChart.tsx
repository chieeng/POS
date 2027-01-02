import { addDays, useReport } from './data';
import { DayBars } from './DayBars';

/** Sales of the seven days that end on the last day shown; nothing when none had a sale. */
export function WeekChart({ to }: { to: string }) {
  const from = addDays(to, -6);
  const report = useReport(from, to);
  if (report.loading || report.error || !report.data) return null;
  const byDay = new Map(report.data.byDay.map((d) => [d.day, d]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(from, i);
    return byDay.get(day) ?? { day, count: 0, sales: 0 };
  });
  if (days.every((d) => d.sales <= 0)) return null;
  return (
    <div className="rounded-[16px] bg-surface p-[16px]">
      <DayBars title="Sales before returns, 7 days" days={days} />
    </div>
  );
}
