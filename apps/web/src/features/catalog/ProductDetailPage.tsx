import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { Alert, AlertAction } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { OfflineHintContext } from '@/components/ui/offline-hint';
import {
  Dialog,
  DialogActions,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tag } from '@/components/ui/tag';
import { RequestChangePanel } from '@/features/approvals/RequestChangePanel';
import { PageHeader } from '@/features/settings/PageHeader';
import { isLowStock, useProductCost } from '@/features/stock/data';
import { AdjustStockPanel } from '@/features/stock/AdjustStockPanel';
import { formatPeso } from '@/lib/money';
import { isSoldByMeasure, qtyWithUnit } from '@/lib/quantity';
import { cn } from '@/lib/utils';
import { useOnline } from '@/hooks/useOnline';
import { useSession } from '@/stores/session';
import {
  describeCatalogError,
  updateProduct,
  useCategories,
  useProducts,
  type Product,
} from './data';
import { toFields } from './helpers';
import { HistorySheet } from './HistorySheet';
import { PhotoPanel } from './PhotoPanel';
import { ProductForm } from './ProductForm';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';
import { InfoList, InfoRow } from '@/components/ui/info-list';

/**
 * Products > one product (SRS 3.2). Everyone sees the details and the photo. The Owner edits, changes the
 * price and deactivates (PROD-04); Special Sales requests a change for the Owner to approve
 * (SRS 3.9). The Owner and Special Sales open its History: price and stock changes (PROD-05, INV-06).
 */
export function ProductDetailPage() {
  const { productId = '' } = useParams();
  const products = useProducts({ live: true });
  const product = products.data.find((row) => row.id === productId);

  return (
    <div className="flex max-w-[640px] flex-col gap-[14px]">
      {products.error ? (
        <ReloadNotice>Couldn&apos;t load the product</ReloadNotice>
      ) : products.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !product ? (
        <>
          <PageHeader title="Product" backTo="/products" backLabel="Back to products" alwaysBack />
          <PageNotice variant="danger">This product was not found.</PageNotice>
        </>
      ) : (
        <ProductDetail product={product} />
      )}
    </div>
  );
}

/** One of the side-by-side actions; a cell with an open form takes the whole row. */
const ACTION_CELL =
  'min-w-[150px] flex-1 has-[form]:order-first has-[form]:basis-full has-[section]:order-last has-[section]:basis-full has-[textarea]:basis-full';

function ProductDetail({ product }: { product: Product }) {
  const role = useSession((s) => s.user?.role);
  const isOwner = role === 'owner';
  const online = useOnline();
  const location = useLocation();
  const navigate = useNavigate();
  // Back to the list as the user left it: the list passes its filters (?q=&category=…) along.
  // Opened any other way (a link, the Approvals page), back goes to the plain list.
  const listSearch = (location.state as { listSearch?: string } | null)?.listSearch;
  const backTo = `/products${listSearch?.startsWith('?') ? listSearch : ''}`;
  const categories = useCategories();
  const category = categories.data.find((row) => row.id === product.categoryId);
  // INV-08: the Owner only; Row Level Security returns nothing to anyone else.
  const cost = useProductCost(product.id);
  const averageCost = isOwner ? cost.data[0] : undefined;

  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    (location.state as { added?: boolean; photoFailed?: boolean } | null)?.added
      ? (location.state as { photoFailed?: boolean }).photoFailed
        ? 'Added, but the photo didn’t upload.'
        : 'Product added.'
      : null,
  );
  // Just added: the next one is one tap away, in the same category and unit.
  const [justAdded] = useState(notice !== null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);

  const toggleActive = async () => {
    setBusy(true);
    setError(null);
    try {
      await updateProduct(product.id, { active: !product.active });
      setNotice(product.active ? 'Product deactivated.' : 'Product reactivated.');
      setConfirming(false);
    } catch (caught) {
      setError(describeCatalogError(caught, 'product'));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const lowStock = isLowStock(product);
  const outOfStock = product.active && product.stockQty <= 0;
  const facts: [string, string][] = [
    ['SKU', product.sku],
    ['Category', category ? `${category.name}${category.active ? '' : ' (inactive)'}` : '—'],
    ...(averageCost === undefined
      ? []
      : ([['Average cost', `${formatPeso(averageCost)} / ${product.unit}`]] as [string, string][])),
    [
      'Low stock at',
      product.reorderLevel === 0 ? 'Off' : qtyWithUnit(product.reorderLevel, product.unit),
    ],
  ];

  return (
    <OfflineHintContext.Provider value={false}>
      <PageHeader title={product.name} backTo={backTo} backLabel="Back to products" alwaysBack>
        {!product.active && <Tag variant="muted">Inactive</Tag>}
      </PageHeader>
      {/* One line for the page instead of "Needs internet" under each button (Dec 3). */}
      {!online && (role === 'owner' || role === 'special_sales') && (
        <PageNotice variant="offline">Offline · changes need internet</PageNotice>
      )}
      {notice && (
        <DoneNotice
          onGone={() => setNotice(null)}
          action={
            justAdded && notice === 'Product added.' ? (
              <AlertAction asChild>
                <Link
                  to="/products/new"
                  state={{ like: { categoryId: product.categoryId, unit: product.unit } }}
                >
                  Add another
                </Link>
              </AlertAction>
            ) : undefined
          }
        >
          {notice}
        </DoneNotice>
      )}
      {error && <Alert variant="danger">{error}</Alert>}

      {editing ? (
        <ProductForm
          defaultValues={{
            sku: product.sku,
            name: product.name,
            categoryId: product.categoryId,
            unit: product.unit,
            sellPrice: String(product.sellPrice),
            reorderLevel: String(product.reorderLevel),
          }}
          categories={categories.data}
          currentCategoryId={product.categoryId}
          submitLabel="Save changes"
          submittingLabel="Saving…"
          onSubmit={async (values) => {
            setError(null);
            try {
              await updateProduct(product.id, toFields(values));
              setEditing(false);
              setNotice('Saved.');
            } catch (caught) {
              setError(describeCatalogError(caught, 'product'));
            }
          }}
          onCancel={() => {
            setEditing(false);
            setError(null);
          }}
          onEdit={() => setError(null)}
        />
      ) : (
        // Round 3: the price and the stock are the big numbers in one raised card; the rest
        // are details under them; low or out of stock says so on one line.
        <section
          aria-label="Price and stock"
          className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)]"
        >
          {/* The photo small at the left, the price and the stock beside it (Dec 3). */}
          <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-[14px]">
            <PhotoPanel product={product} role={role} onNotice={setNotice} onError={setError} />
            <span className="flex min-w-0 flex-col gap-[8px]">
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] text-neutral-700">Price</span>
                <span className="font-heading text-[28px] leading-tight">
                  {formatPeso(product.sellPrice)}
                </span>
                <span className="text-[13px] text-neutral-700">
                  per {product.unit}
                  {isSoldByMeasure(product.unit) ? ' · sold by weight or volume' : ''}
                </span>
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-[13px] text-neutral-700">In stock</span>
                <span
                  className={cn(
                    'font-heading text-[28px] leading-tight',
                    outOfStock ? 'text-danger-fg' : lowStock ? 'text-warn-fg' : '',
                  )}
                >
                  {qtyWithUnit(product.stockQty, product.unit)}
                </span>
              </span>
            </span>
          </div>
          {(lowStock || outOfStock) && (
            <PageNotice
              variant={outOfStock ? 'danger' : 'warn'}
              action={
                (isOwner || role === 'special_sales') &&
                product.active && (
                  <AlertAction asChild>
                    <Link to={`/stock-in/new?product=${product.id}`}>Stock-in</Link>
                  </AlertAction>
                )
              }
            >
              {outOfStock ? 'Out of stock' : 'Low stock'}
              {product.reorderLevel > 0 &&
                ` · reorder at ${qtyWithUnit(product.reorderLevel, product.unit)}`}
            </PageNotice>
          )}
          <InfoList className="border-t border-divider pt-[12px]">
            {facts.map(([label, value]) => (
              <InfoRow key={label} label={label} className="font-semibold">
                {value}
              </InfoRow>
            ))}
          </InfoList>
        </section>
      )}

      {/* The two everyday actions side by side; an open form takes the whole row (Dec 3). */}
      {(isOwner || role === 'special_sales') && !editing && (
        <div className="group/actions flex flex-wrap gap-[8px]">
          {isOwner && (
            <div className={ACTION_CELL}>
              <Button
                needsInternet
                className="min-h-[46px] w-full px-[14px]"
                onClick={() => {
                  setNotice(null);
                  setEditing(true);
                }}
              >
                Edit product
              </Button>
            </div>
          )}
          {role === 'special_sales' && (
            <div className={ACTION_CELL}>
              <RequestChangePanel
                product={product}
                categories={categories.data}
                onStart={() => {
                  setNotice(null);
                  // "Product added." came in the router state: drop it there too, or a reload brings
                  // it back next to the request.
                  if ((location.state as { added?: boolean } | null)?.added) {
                    navigate(location.pathname, { replace: true, state: null });
                  }
                }}
              />
            </div>
          )}
          <div className={cn(ACTION_CELL, 'group-has-[form]/actions:hidden')}>
            <AdjustStockPanel product={product} isOwner={isOwner} />
          </div>
        </div>
      )}

      {/* PROD-05, INV-06: price and stock history in one pop-up (Round 3, pop-up set 3). */}
      {(isOwner || role === 'special_sales') && !editing && (
        <>
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="flex min-h-[60px] w-full cursor-pointer items-center gap-[12px] border-y border-divider bg-transparent text-left hover:bg-text/4"
          >
            <span className="flex flex-1 flex-col gap-[2px]">
              <span className="text-[15px] font-bold">History</span>
              <span className="text-[13px] text-neutral-700">Price and stock changes</span>
            </span>
            <RowArrow />
          </button>
          <HistorySheet
            product={product}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            showCost={isOwner}
          />
        </>
      )}

      {/* Rarely used and hard to undo: a quiet link at the bottom (the owner's look, Dec 3). */}
      {isOwner && !editing && (
        <Button
          needsInternet
          variant="ghost"
          className="min-h-[44px] self-start px-0 text-[14px] font-bold text-text underline underline-offset-[3px] hover:bg-transparent"
          onClick={() => {
            setNotice(null);
            setConfirming(true);
          }}
        >
          {product.active ? 'Deactivate this product' : 'Reactivate this product'}
        </Button>
      )}

      <Dialog open={confirming} onOpenChange={(open) => !open && !busy && setConfirming(false)}>
        <DialogContent>
          <DialogTitle>
            {product.active ? 'Deactivate' : 'Reactivate'} “{product.name}”?
          </DialogTitle>
          <DialogDescription>
            {product.active
              ? 'It leaves Sell, but stays in history and reports. You can reactivate it.'
              : 'It can be sold again.'}
          </DialogDescription>
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary" className="min-h-[46px] px-[18px]" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              needsInternet
              className="min-h-[46px] px-[22px]"
              disabled={busy}
              onClick={() => void toggleActive()}
            >
              {busy ? 'Saving…' : product.active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </OfflineHintContext.Provider>
  );
}
