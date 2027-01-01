import { PageNotice, PageTitle, ReloadNotice } from '@/components/page-chrome';
import { usePolled } from '@/hooks/usePolled';
import { formatPeso } from '@/lib/money';
import { supabase } from '@/lib/supabase';
import { dayText } from './data';
import { card, grey, listCard, page } from './look';

interface MyVale {
  left: number;
  items: {
    id: string;
    note: string;
    givenOn: string;
    amount: number;
    left: number;
    perRun: number | null;
  }[];
}

/** My vale (PAY-10, AUTH-07): what this person still owes and how each pay run takes it. To look only. */
export function MyValePage() {
  const vale = usePolled('my-vale', async () => {
    const { data, error } = await supabase.rpc('my_vale');
    if (error || !data) throw error ?? new Error('No answer.');
    return data as MyVale;
  });
  const { data, failed, online } = vale;
  return (
    <div className={page}>
      <PageTitle>My vale</PageTitle>
      {!online ? (
        <PageNotice variant="offline">
          {data ? 'No internet. This may be old.' : 'My vale needs internet'}
        </PageNotice>
      ) : (
        failed && <ReloadNotice>Couldn’t load your vale</ReloadNotice>
      )}
      {!data ? (
        online &&
        !failed && (
          <p role="status" className="m-0 text-neutral-700">
            Loading…
          </p>
        )
      ) : data.items.length === 0 ? (
        <section className={card}>
          <p className="m-0 text-[16px] font-semibold">No vale</p>
        </section>
      ) : (
        <>
          <section className={`${card} gap-[6px]`}>
            <p className="m-0 text-[14px] text-neutral-700">You owe the store</p>
            <p className="m-0 font-heading text-[32px] leading-[1.15] tabular-nums">
              {formatPeso(Number(data.left))}
            </p>
          </section>
          <ul className={`${listCard} m-0 list-none`}>
            {data.items.map((item) => (
              <li key={item.id} className="flex flex-col gap-[2px] py-[12px]">
                <div className="flex items-baseline justify-between gap-[10px] text-[15px] font-semibold">
                  <span className="min-w-0 break-words">{item.note}</span>
                  <span className="flex-none tabular-nums">{formatPeso(Number(item.left))}</span>
                </div>
                <div className={`flex items-baseline justify-between gap-[10px] ${grey}`}>
                  <span className="min-w-0">
                    {/* A narrow phone breaks after the date, never inside the amount. */}
                    <span className="whitespace-nowrap">{dayText(item.givenOn)} ·</span>{' '}
                    <span className="whitespace-nowrap">
                      {item.perRun === null
                        ? 'All next pay run'
                        : `${formatPeso(Number(item.perRun))} each pay run`}
                    </span>
                  </span>
                  {/* Without it, a smaller amount has no reason (once a pay run took a part). */}
                  {Number(item.left) < Number(item.amount) && (
                    <span className="flex-none">left of {formatPeso(Number(item.amount))}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
