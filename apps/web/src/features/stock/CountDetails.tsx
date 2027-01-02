import { InfoRow } from '@/components/ui/info-list';
import { formatQty, signedQty } from '@/lib/quantity';
import { useSession } from '@/stores/session';
import { useCountItems } from './count';

const products = (n: number) => (n === 1 ? '1 product' : `${n} products`);

/**
 * INV-07 on a request card: how many products were counted; for the Owner also each one that is
 * different. Whoever counted sees only the number (blind).
 */
export function CountDetails({ countId, total }: { countId: string; total: number }) {
  const owner = useSession((s) => s.user?.role === 'owner');
  return (
    <>
      <InfoRow label="Counted">{products(total)}</InfoRow>
      {owner && <Differences countId={countId} />}
    </>
  );
}

function Differences({ countId }: { countId: string }) {
  const items = useCountItems(countId);
  if (items.loading) return <InfoRow label="Different">Loading…</InfoRow>;
  if (items.error) {
    return <InfoRow label="Different">Couldn’t load this. It needs internet.</InfoRow>;
  }
  const different = items.data.filter((item) => item.difference !== 0);
  if (different.length === 0) {
    return <InfoRow label="Different">Nothing. The stock on record is right.</InfoRow>;
  }
  const same = items.data.length - different.length;
  return (
    <div className="col-span-2">
      <ul aria-label="Different from the record" className="m-0 list-none p-0">
        {different.map((item) => (
          <li
            key={item.productId}
            className="flex items-center gap-[12px] border-b border-divider py-[8px] first:border-t tabular-nums"
          >
            <span className="min-w-0 flex-1 leading-[1.35]">
              <span className="block text-[14.5px] font-semibold [overflow-wrap:anywhere]">
                {item.name}
              </span>
              <span className="block text-[13px] text-neutral-700">
                Record {formatQty(item.expected)} · Counted {formatQty(item.counted)}
              </span>
            </span>
            <span
              className={`flex-none text-[16px] font-bold ${item.difference < 0 ? 'text-danger-fg' : 'text-accent-2-800'}`}
            >
              {signedQty(item.difference)}
            </span>
          </li>
        ))}
      </ul>
      {same > 0 && (
        <p className="mt-[4px] mb-0 text-[13px] text-neutral-700">{products(same)} as on record.</p>
      )}
    </div>
  );
}
