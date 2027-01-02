import {
  ArrowLeftRight,
  HandCoins,
  PencilLine,
  ReceiptText,
  Smartphone,
  Tag,
  Undo2,
  UsersRound,
  type LucideIcon,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { formatPeso } from '@/lib/money';
import { cn, ICON_STROKE } from '@/lib/utils';
import { signedPeso } from './format';
import {
  correctedBy,
  discountLines,
  paidBy,
  refundedBy,
  type DrawerRecord,
  type DrawerSales,
} from './report';
import { drawerPath, VIEW_TITLES, type DrawerView } from './views';

const ICONS: Record<Exclude<DrawerView, 'check'>, LucideIcon> = {
  sales: ReceiptText,
  sellers: UsersRound,
  discounts: Tag,
  cash: ArrowLeftRight,
  wallets: Smartphone,
  utang: HandCoins,
  back: Undo2,
  corrections: PencilLine,
};

const total = (amounts: number[]) =>
  Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100;

const card = 'flex flex-col rounded-[16px] bg-surface shadow-[var(--shadow-md)]';

/**
 * What the drawer sold (SHIFT-04): the total before returns, then one row for each part of the
 * day, which opens on its own page. Rows that don't apply to the day are not there.
 */
export function DrawerSold({
  record,
  sales,
  pending,
}: {
  record: DrawerRecord;
  /** Null while it loads, or if it could not be loaded. */
  sales: DrawerSales | null;
  /** What stands in for an amount that isn't here yet. */
  pending: string;
}) {
  const returned = total((sales?.returns ?? []).map((ret) => ret.refund));
  const corrected = total(
    (sales?.corrections ?? []).map((fix) => fix.totalAfter - fix.totalBefore),
  );
  const wallets = (['gcash', 'maya'] as const).some(
    (method) =>
      paidBy(sales, method) !== 0 ||
      refundedBy(sales, method) !== 0 ||
      correctedBy(sales, method) !== 0,
  );
  const utang =
    paidBy(sales, 'credit') !== 0 ||
    (sales?.utangPayments.length ?? 0) > 0 ||
    (sales?.utangBack.length ?? 0) > 0;
  const soldRows: DrawerView[] = ['sales', 'sellers'];
  if (sales && discountLines(sales).length > 0) soldRows.push('discounts');
  const moneyRows: DrawerView[] = ['cash'];
  if (wallets) moneyRows.push('wallets');
  if (utang) moneyRows.push('utang');
  if (sales && (sales.voids.length > 0 || sales.returns.length > 0)) moneyRows.push('back');
  if (sales && sales.corrections.length > 0) moneyRows.push('corrections');
  return (
    <>
      <section aria-label="Sold" className={card}>
        <dl className="m-0 flex flex-col gap-[4px] border-b border-divider p-[16px] text-[15px] tabular-nums">
          <div className="flex items-baseline justify-between gap-[12px]">
            <dt>
              <b>Sold</b>
              {sales && (
                <span className="text-neutral-700">
                  {` · ${sales.count} ${sales.count === 1 ? 'sale' : 'sales'}`}
                </span>
              )}
            </dt>
            <dd className="m-0 font-heading text-[24px] leading-[1.2]">
              {sales ? formatPeso(sales.total) : pending}
            </dd>
          </div>
          {returned > 0 && (
            <div className="flex items-baseline justify-between gap-[12px]">
              <dt className="text-neutral-700">Returns</dt>
              <dd className="m-0 font-semibold text-danger-fg">−{formatPeso(returned)}</dd>
            </div>
          )}
          {corrected !== 0 && (
            <div className="flex items-baseline justify-between gap-[12px]">
              <dt className="text-neutral-700">Corrections</dt>
              <dd className={cn('m-0 font-semibold', corrected < 0 && 'text-danger-fg')}>
                {signedPeso(corrected)}
              </dd>
            </div>
          )}
        </dl>
        <Rows views={soldRows} day={record.businessDate} />
      </section>
      <nav aria-label="More of this day" className={card}>
        <Rows views={moneyRows} day={record.businessDate} />
      </nav>
    </>
  );
}

/** Full-width rows with an arrow: each opens one part of the day. */
function Rows({ views, day }: { views: DrawerView[]; day: string }) {
  return (
    <ul className="flex flex-col divide-y divide-divider px-[16px]">
      {views.map((view) => {
        const Icon = view === 'check' ? null : ICONS[view];
        return (
          <li key={view}>
            <Link
              to={drawerPath(day, view)}
              className="flex min-h-[54px] items-center gap-[12px] py-[8px] text-[15.5px] font-semibold text-text no-underline"
            >
              {Icon && (
                <Icon
                  size={19}
                  strokeWidth={ICON_STROKE}
                  aria-hidden
                  className="flex-none text-neutral-700"
                />
              )}
              <span className="min-w-0 flex-1">{VIEW_TITLES[view]}</span>
              <RowArrow />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
