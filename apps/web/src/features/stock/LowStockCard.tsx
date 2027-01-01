import { Link } from 'react-router-dom';
import { useProducts } from '@/features/catalog/data';
import { RowArrow } from '@/components/ui/row-arrow';
import { Whole } from '@/components/ui/whole';
import { qtyWithUnit } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import { isLowStock } from './data';

const SHOWN = 5;

const ROW =
  'flex min-h-[52px] items-center gap-[10px] py-[6px] text-[14.5px] text-text no-underline';

/**
 * INV-05: on the Owner's home, the products out of stock or at or below their reorder level:
 * out of stock first, then the lowest against their reorder level. Each row opens its product.
 */
export function LowStockCard() {
  const products = useProducts();
  if (products.loading || products.error) return null;
  const low = products.data
    .filter(isLowStock)
    .sort(
      (a, b) =>
        Number(b.stockQty <= 0) - Number(a.stockQty <= 0) ||
        a.stockQty - a.reorderLevel - (b.stockQty - b.reorderLevel),
    );
  // Nothing low: nothing to say on the Owner's home.
  if (low.length === 0) return null;

  return (
    <section
      aria-labelledby="low-stock"
      className="flex w-full flex-col gap-[2px] rounded-[16px] bg-surface px-[16px] pt-[14px] pb-[4px]"
    >
      <h2 id="low-stock" className="font-body text-[16px] font-bold">
        Low stock · {low.length}
      </h2>
      <ul className="flex flex-col">
        {low.slice(0, SHOWN).map((product) => (
          <li key={product.id} className="border-b border-divider last:border-b-0">
            <Link to={`/products/${product.id}`} className={ROW}>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <Whole>{product.name}</Whole>
              </span>
              <span className="flex-none font-semibold tabular-nums">
                {product.stockQty === 0
                  ? 'Out of stock'
                  : qtyWithUnit(product.stockQty, product.unit)}
              </span>
              <RowArrow />
            </Link>
          </li>
        ))}
      </ul>
      {low.length > SHOWN && (
        <Link to="/products?low=1" className={cn(ROW, 'border-t border-divider font-semibold')}>
          <span className="flex-1">See all {low.length}</span>
          <RowArrow />
        </Link>
      )}
    </section>
  );
}
