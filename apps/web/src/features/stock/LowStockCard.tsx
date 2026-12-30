import { Link } from 'react-router-dom';
import { useProducts } from '@/features/catalog/data';
import { formatQty, qtyWithUnit } from '@/lib/quantity';
import { isLowStock } from './data';

const SHOWN = 10;

/**
 * INV-05: on the Owner's home, the products out of stock or at or below their reorder level:
 * out of stock first, then the lowest against their reorder level.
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
          <li
            key={product.id}
            className="flex min-h-[48px] items-center gap-[10px] border-b border-divider py-[6px] text-[14.5px] last:border-b-0"
          >
            <Link
              to={`/products/${product.id}`}
              className="min-w-0 flex-1 [overflow-wrap:anywhere]"
            >
              {product.name}
            </Link>
            <span className="flex-none font-semibold">
              {qtyWithUnit(product.stockQty, product.unit)}
            </span>
            <span className="flex-none text-[12.5px] text-neutral-700">
              {product.reorderLevel > 0
                ? `reorder at ${formatQty(product.reorderLevel)}`
                : 'out of stock'}
            </span>
          </li>
        ))}
      </ul>
      {low.length > SHOWN && (
        <Link
          to="/products?low=1"
          className="flex min-h-[44px] items-center border-t border-divider text-[14px]"
        >
          All {low.length} low-stock products
        </Link>
      )}
    </section>
  );
}
