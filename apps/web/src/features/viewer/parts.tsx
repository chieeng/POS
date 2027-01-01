import type { ReactNode } from 'react';
import { PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';
import { Segmented } from '@/components/ui/segmented';
import { cn } from '@/lib/utils';
import { pesoText, type Polled, type ViewRange } from './data';
import { RANGES } from './range';

export const CARD = 'flex flex-col rounded-[16px] bg-surface px-[16px]';
export const RAISED = 'rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]';
/** One line of a list: text 16 px, a hairline under all but the last. */
export const LINE =
  'flex min-h-[52px] items-center justify-between gap-[12px] border-b border-divider py-[8px] text-[16px] leading-[1.35] last:border-b-0';
export const TALL = 'min-h-[66px]';
export const SUB = 'text-[15px] text-neutral-700';

export function RangePicker({
  range,
  onChange,
}: {
  range: ViewRange;
  onChange: (range: ViewRange) => void;
}) {
  return (
    <Segmented
      label="Dates"
      options={RANGES}
      value={range}
      onChange={onChange}
      className="[&_label]:text-[16px]"
    />
  );
}

/** One of the view-only Owner's pages: its name, one line when it can't load, then the cards. */
export function ViewerPage<T>({
  title,
  detail,
  backTo,
  above,
  view,
  children,
}: {
  title: string;
  detail?: (data: T) => string;
  backTo?: string;
  /** Shown while loading too: the Today / Week / Month choice. */
  above?: ReactNode;
  view: Polled<T>;
  children: (data: T) => ReactNode;
}) {
  const { data, failed, online } = view;
  return (
    <div className="flex w-full flex-col gap-[16px] px-[16px] pt-[4px] pb-[24px]">
      <PageTitle detail={data && detail?.(data)} {...(backTo ? { backTo } : {})}>
        {title}
      </PageTitle>
      {!online ? (
        <PageNotice variant="offline" className="text-[15px]">
          {data ? 'No internet. This may be old.' : 'Connect to the internet to see this.'}
        </PageNotice>
      ) : (
        failed && <ReloadNotice>Couldn&apos;t load</ReloadNotice>
      )}
      {above}
      {data
        ? children(data)
        : online &&
          !failed && (
            <p className="m-0 text-neutral-700" role="status">
              Loading…
            </p>
          )}
    </div>
  );
}

export function BigAmount({
  label,
  amount,
  children,
}: {
  label: string;
  amount: number;
  children?: ReactNode;
}) {
  return (
    <section className={cn(RAISED, 'flex flex-col gap-[4px]')}>
      <span className="text-[16px] text-neutral-700">{label}</span>
      <span className="font-heading text-[32px] leading-none tabular-nums">{pesoText(amount)}</span>
      {children}
    </section>
  );
}

/** Two or three counts in equal parts that fill the card: Enough, Low, Out; Here, Late, Absent. */
export function Counts({
  items,
}: {
  items: readonly { count: number; label: string; className?: string }[];
}) {
  return (
    <dl className={cn(RAISED, 'm-0 flex px-0 text-center')}>
      {items.map(({ count, label, className }) => (
        <div
          key={label}
          className="flex flex-1 flex-col-reverse gap-[4px] border-l border-divider first:border-l-0"
        >
          <dt className="text-[16px] text-neutral-700">{label}</dt>
          <dd className={cn('m-0 font-heading text-[36px] leading-none tabular-nums', className)}>
            {count.toLocaleString('en-PH')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function CardTitle({ children }: { children: ReactNode }) {
  return <h2 className="pt-[14px] pb-[2px] font-body text-[17px] font-bold">{children}</h2>;
}

/** Late and absent, on their own line. */
export function Warn({ children }: { children: ReactNode }) {
  return <b className="block text-[15px] text-warn-fg">{children}</b>;
}

/** "1 late · 2 absent" on one line; nothing when both are zero. */
export function LateAbsent({ late, absent }: { late: number; absent: number }) {
  const parts = [late > 0 && `${late} late`, absent > 0 && `${absent} absent`].filter(Boolean);
  return parts.length > 0 ? <Warn>{parts.join(' · ')}</Warn> : null;
}

export function Amount({ amount, className }: { amount: number; className?: string }) {
  return (
    <b className={cn('whitespace-nowrap tabular-nums', amount < 0 && 'text-danger-fg', className)}>
      {pesoText(amount)}
    </b>
  );
}
