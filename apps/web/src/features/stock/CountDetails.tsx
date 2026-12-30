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
      <table className="w-full border-collapse text-left text-[14px]">
        <thead>
          <tr className="text-[12px] text-neutral-700">
            <th scope="col" className="py-[4px] pr-[8px] font-semibold">
              Different
            </th>
            <th
              scope="col"
              className="py-[4px] pr-[8px] text-right whitespace-nowrap font-semibold"
            >
              On record
            </th>
            <th scope="col" className="py-[4px] pr-[8px] text-right font-semibold">
              Counted
            </th>
            <th scope="col" className="py-[4px] text-right font-semibold">
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {different.map((item) => (
            <tr key={item.productId} className="border-t border-text/8 align-top tabular-nums">
              <th scope="row" className="py-[6px] pr-[8px] font-normal [overflow-wrap:anywhere]">
                {item.name}
              </th>
              <td className="py-[6px] pr-[8px] text-right">{formatQty(item.expected)}</td>
              <td className="py-[6px] pr-[8px] text-right">{formatQty(item.counted)}</td>
              <td
                className={`py-[6px] text-right font-bold ${item.difference < 0 ? 'text-danger-fg' : 'text-accent-2-800'}`}
              >
                {signedQty(item.difference)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {same > 0 && (
        <p className="mt-[4px] mb-0 text-[13px] text-neutral-700">{products(same)} as on record.</p>
      )}
    </div>
  );
}
