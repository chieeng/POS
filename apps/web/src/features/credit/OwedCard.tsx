import { ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFeature } from '@/features/switches/data';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { fetchCreditSummary, type CreditSummary } from './data';

/** REP-01: the outstanding utang on the Owner's home. Nothing at all while the switch is off. */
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
  if (!summary) return null;
  return (
    <section aria-labelledby="owed" className="flex w-full flex-col gap-[4px]">
      <h2 id="owed" className="font-body text-[15px] font-bold">
        Utang
      </h2>
      <Link
        to="/customers"
        className="flex min-h-[52px] items-center gap-[10px] border-b border-divider py-[8px] text-[14.5px] text-text no-underline"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span>
            {summary.customers === 0
              ? 'Nobody owes the store'
              : `${summary.customers} ${summary.customers === 1 ? 'customer owes' : 'customers owe'} the store`}
          </span>
          {summary.over90 > 0 && (
            <span className="text-[12.5px] text-danger-fg">
              {formatPeso(summary.over90)} is over 90 days old
            </span>
          )}
        </span>
        <span className="font-semibold tabular-nums">{formatPeso(summary.total)}</span>
        <ChevronRight size={18} strokeWidth={ICON_STROKE} aria-hidden />
      </Link>
    </section>
  );
}
