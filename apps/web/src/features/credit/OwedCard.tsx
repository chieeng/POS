import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { fetchCreditSummary, type CreditSummary } from './data';

/** REP-01: the outstanding utang on the Owner's home. Nothing while the switch is off or nobody owes. */
export function OwedCard() {
  const on = useFeature('credit');
  return on ? <Owed /> : null;
}

function Owed() {
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetchCreditSummary().then(
      (found) => !cancelled && setSummary(found),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);
  if (!summary || (summary.customers === 0 && summary.total === 0)) return null;
  return (
    <Link
      to="/customers"
      className="flex min-h-[64px] w-full items-center gap-[10px] rounded-[16px] bg-surface px-[16px] py-[12px] text-text no-underline"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-[16px] font-bold">Utang</span>
        <span className="text-[12.5px] text-neutral-700">
          {summary.customers} {summary.customers === 1 ? 'customer owes' : 'customers owe'}
        </span>
        {summary.over90 > 0 && (
          <span className="text-[12.5px] text-danger-fg">
            {formatPeso(summary.over90)} over 90 days old
          </span>
        )}
      </span>
      <span className="flex-none font-semibold tabular-nums">{formatPeso(summary.total)}</span>
      <RowArrow />
    </Link>
  );
}
