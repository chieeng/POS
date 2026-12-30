import { Download, Search, SlidersHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { Whole } from '@/components/ui/whole';
import { Alert, AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { LoadMore } from '@/components/ui/load-more';
import { Tag } from '@/components/ui/tag';
import { formatPeso } from '@/lib/money';
import { isSoldByMeasure, qtyWithUnit } from '@/lib/quantity';
import { cn, ICON_STROKE } from '@/lib/utils';
import { useSession } from '@/stores/session';
import { isLowStock } from '@/features/stock/data';
import { formatWhen } from '@/features/stock/format';
import { useCategories, useProducts } from './data';
import { exportProducts } from './export';
import { matchesSearch, selectClass } from './helpers';
import { ProductPhoto } from './ProductPhoto';
import { PageNotice, ReloadNotice } from '@/components/page-chrome';

// Rows drawn at a time; the search still covers every product (NFR-01: 10,000 products).
export const PRODUCTS_PAGE = 100;

/**
 * Products (SRS 3.2): everyone in the branch sees them; the Owner and Special Sales add. The
 * Owner exports the whole list as CSV (PROD-06). Offline, it shows the list saved on this
 * device (NFR-02).
 */
export function ProductsPage() {
  const role = useSession((s) => s.user?.role);
  const canAdd = role === 'owner' || role === 'special_sales';
  const products = useProducts({ live: true });
  const categories = useCategories();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const runExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await exportProducts(products.data, categories.data);
    } catch {
      setExportError('The export didn’t finish. Try again.');
    } finally {
      setExporting(false);
    }
  };
  // The filters live in the URL (?q=&category=&inactive=1), so Back from a product restores
  // them, and a filtered list can be bookmarked. Replacing, not pushing, keeps Back simple.
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const categoryId = params.get('category') ?? '';
  const showInactive = params.get('inactive') === '1';
  const lowOnly = params.get('low') === '1';
  const setParam = (key: string, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );

  // Low, or out of stock with no reorder level set: both need a look (the owner's check of
  // Dec 3, 2026: "Soda 1 L" at 0 with no reorder level was left out).
  const needsLook = (product: (typeof products.data)[number]) =>
    isLowStock(product) || (product.active && product.stockQty <= 0);
  const matching = products.data
    .filter((product) => showInactive || product.active)
    .filter((product) => !categoryId || product.categoryId === categoryId)
    .filter((product) => !lowOnly || needsLook(product))
    .filter((product) => matchesSearch(product, search));
  // A new search or filter starts again from the first page.
  const filterKey = `${search}|${categoryId}|${showInactive}|${lowOnly}`;
  const [page, setPage] = useState({ key: filterKey, size: PRODUCTS_PAGE });
  const pageSize = page.key === filterKey ? page.size : PRODUCTS_PAGE;
  const shown = matching.slice(0, pageSize);

  // Round 3 (phone board): one Filter instead of three controls; it opens under the search.
  const activeFilters = (categoryId ? 1 : 0) + (showInactive ? 1 : 0) + (lowOnly ? 1 : 0);
  // Coming back to a filtered list (Back from a product), the filters show as they were.
  const [filtersOpen, setFiltersOpen] = useState(activeFilters > 0);
  const lowCount = products.data.filter(needsLook).length;

  return (
    <div className="flex flex-col gap-[12px]">
      <div className="flex items-center gap-[8px]">
        <div className="relative min-w-0 flex-1">
          <Search
            size={17}
            strokeWidth={ICON_STROKE}
            className="pointer-events-none absolute top-1/2 left-[14px] -translate-y-1/2 text-neutral-700"
            aria-hidden
          />
          <Input
            type="search"
            aria-label="Search by name or SKU"
            placeholder="Name or SKU"
            value={search}
            onChange={(event) => setParam('q', event.target.value)}
            className="min-h-[48px] bg-surface pl-[40px] text-[15px]"
          />
        </div>
        <Button
          variant="secondary"
          aria-expanded={filtersOpen}
          aria-controls="product-filters"
          className="relative size-[48px] flex-none border-transparent bg-neutral-200 p-0"
          onClick={() => setFiltersOpen((open) => !open)}
        >
          <SlidersHorizontal size={17} strokeWidth={ICON_STROKE} aria-hidden />
          <span className="sr-only">Filter</span>
          {activeFilters > 0 && (
            <span className="absolute -top-[5px] -right-[5px] grid size-[20px] place-items-center rounded-full bg-accent text-[12px] font-bold text-bg">
              {activeFilters}
            </span>
          )}
        </Button>
        {(role === 'owner' || role === 'special_sales') && (
          <Button needsInternet asChild className="size-[48px] flex-none p-0">
            <Link to="/products/new" aria-label="Add product">
              <Plus size={20} strokeWidth={ICON_STROKE} aria-hidden />
            </Link>
          </Button>
        )}
      </div>
      {filtersOpen && (
        <div
          id="product-filters"
          className="flex flex-col gap-[10px] rounded-[12px] bg-surface p-[12px]"
        >
          <select
            aria-label="Category"
            className={cn(selectClass, 'min-h-[44px] w-full bg-neutral-200 text-[14px]')}
            value={categoryId}
            onChange={(event) => setParam('category', event.target.value)}
          >
            <option value="">All categories</option>
            {[...categories.data]
              .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
              .map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
          </select>
          <label className="flex min-h-[40px] items-center gap-[10px] text-[14.5px]">
            <input
              type="checkbox"
              checked={lowOnly}
              onChange={(event) => setParam('low', event.target.checked ? '1' : '')}
              className="size-[20px] accent-accent"
            />
            Low stock only
          </label>
          <label className="flex min-h-[40px] items-center gap-[10px] text-[14.5px]">
            <input
              type="checkbox"
              checked={showInactive}
              onChange={(event) => setParam('inactive', event.target.checked ? '1' : '')}
              className="size-[20px] accent-accent"
            />
            Show inactive
          </label>
          {role === 'owner' && (
            <Button
              variant="secondary"
              size="md"
              disabled={exporting || products.loading || products.data.length === 0}
              onClick={() => void runExport()}
            >
              <Download size={17} strokeWidth={ICON_STROKE} aria-hidden />
              {exporting ? 'Exporting…' : 'Export CSV'}
            </Button>
          )}
        </div>
      )}
      {exportError && <Alert variant="danger">{exportError}</Alert>}
      {/* What needs a look, in one line; "Show" filters to it. */}
      {lowCount > 0 && !lowOnly && (
        <PageNotice
          variant="warn"
          action={<AlertAction onClick={() => setParam('low', '1')}>Show</AlertAction>}
        >
          <b>{lowCount} low or out of stock</b>
        </PageNotice>
      )}

      {products.savedAt && (
        <PageNotice variant="offline">Offline. List of {formatWhen(products.savedAt)}</PageNotice>
      )}
      {products.error ? (
        <ReloadNotice>Couldn&apos;t load the products</ReloadNotice>
      ) : products.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : products.data.length === 0 ? (
        <p className="text-neutral-700">
          {/* The add button is the "+" at the top right (QA row 3). */}
          No products yet.{canAdd ? ' Add the first one with “+” at the top.' : ''}
        </p>
      ) : matching.length === 0 ? (
        <p className="text-neutral-700">No products match.</p>
      ) : (
        <>
          <p className="text-[12.5px] text-neutral-700">
            {matching.length.toLocaleString('en-PH')}{' '}
            {matching.length === 1 ? 'product' : 'products'}
          </p>
          <ul className="m-0 flex list-none flex-col p-0">
            {shown.map((product) => {
              const low = isLowStock(product);
              const out = product.active && product.stockQty <= 0;
              return (
                <li key={product.id} className="border-b border-divider last:border-b-0">
                  <Link
                    to={product.id}
                    state={{ listSearch: location.search }}
                    className="flex min-h-[64px] items-center gap-[12px] py-[8px] text-text no-underline hover:bg-text/4"
                  >
                    <ProductPhoto
                      productId={product.id}
                      photoKey={product.photoKey}
                      size={200}
                      className={cn(
                        'size-[40px] flex-none rounded-[10px]',
                        !product.active && 'opacity-55',
                      )}
                    />
                    <span
                      className={cn(
                        'min-w-0 flex-1 leading-[1.3]',
                        !product.active && 'opacity-55',
                      )}
                    >
                      <span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">
                        <Whole>{product.name}</Whole>
                      </span>
                      {/* The stock is the line that needs a look: red when out, amber when low. */}
                      <span
                        className={cn(
                          'block text-[13px]',
                          out
                            ? 'font-bold text-danger-fg'
                            : low
                              ? 'font-bold text-warn-fg'
                              : 'text-neutral-700',
                        )}
                      >
                        {out
                          ? 'Out of stock'
                          : `${qtyWithUnit(product.stockQty, product.unit)} left${low ? ' · low' : ''}`}
                      </span>
                    </span>
                    {!product.active && <Tag variant="muted">Inactive</Tag>}
                    <span className="flex-none font-heading text-[16px] tabular-nums">
                      {formatPeso(product.sellPrice)}
                      {isSoldByMeasure(product.unit) && (
                        <span className="font-body text-[12.5px] font-normal">/{product.unit}</span>
                      )}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <LoadMore
            shown={shown.length}
            total={matching.length}
            onLoadMore={() => setPage({ key: filterKey, size: pageSize + PRODUCTS_PAGE })}
          />
        </>
      )}
    </div>
  );
}
