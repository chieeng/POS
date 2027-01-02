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
import { qtyWithUnit } from '@/lib/quantity';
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
    <div className="group/page flex max-w-[640px] flex-col gap-[16px]">
      {products.error ? (
        <>
          <PageHeader title="Product" backTo="/products" backLabel="Back to products" alwaysBack />
          <ReloadNotice>Couldn&apos;t load the product</ReloadNotice>
        </>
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

const PHOTO_FAILED = 'Added, but the photo didn’t upload.';

/** A full-width row that opens something, in the white card under the buttons. */
const ROW =
  'flex min-h-[56px] w-full cursor-pointer items-center gap-[12px] border-b border-divider bg-transparent text-left text-[15px] font-semibold last:border-b-0 disabled:cursor-not-allowed disabled:opacity-45';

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
        ? PHOTO_FAILED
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
    ...(product.reorderLevel === 0
      ? []
      : ([['Low stock at', qtyWithUnit(product.reorderLevel, product.unit)]] as [
          string,
          string,
        ][])),
  ];

  return (
    <OfflineHintContext.Provider value={false}>
      <PageHeader title={product.name} backTo={backTo} backLabel="Back to products" alwaysBack />
      {/* One line for the page instead of "Needs internet" under each button (Dec 3). */}
      {!online && (role === 'owner' || role === 'special_sales') && (
        <PageNotice variant="offline">Offline · changes need internet</PageNotice>
      )}
      {notice === PHOTO_FAILED && <PageNotice variant="warn">{notice}</PageNotice>}
      {notice && notice !== PHOTO_FAILED && (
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
          // Asking for a change, the form stands alone, as Edit does.
          className="flex flex-col gap-[12px] rounded-[16px] bg-surface p-[16px] shadow-[var(--shadow-md)] group-has-[[data-asking]]/page:hidden"
        >
          {/* The photo small at the left, the price and the stock beside it (Dec 3), on the same line
              down as the details under them (the label column of InfoRow). */}
          <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-[16px]">
            <PhotoPanel product={product} role={role} onNotice={setNotice} onError={setError} />
            <span className="flex min-w-0 flex-col gap-[8px]">
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center justify-between gap-[8px]">
                  <span className="text-[13px] text-neutral-700">Price</span>
                  {!product.active && <Tag variant="muted">Inactive</Tag>}
                </span>
                <span className="flex flex-wrap items-baseline gap-x-[6px]">
                  <span className="font-heading text-[28px] leading-tight">
                    {formatPeso(product.sellPrice)}
                  </span>
                  <span className="text-[14px] text-neutral-700">per {product.unit}</span>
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
        <div className="group/actions flex flex-wrap gap-x-[8px] gap-y-[16px]">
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

      {/* PROD-05, INV-06: price and stock history in one pop-up (Round 3, pop-up set 3). Rarely
          used and hard to undo, Deactivate is the last row. */}
      {(isOwner || role === 'special_sales') && !editing && (
        <div className="rounded-[12px] bg-surface px-[16px] group-has-[[data-asking]]/page:hidden">
          <button type="button" onClick={() => setHistoryOpen(true)} className={ROW}>
            <span className="flex-1">History</span>
            <RowArrow className="text-neutral-700" />
          </button>
          {isOwner && (
            <button
              type="button"
              disabled={!online}
              className={cn(ROW, product.active && 'text-danger-fg')}
              onClick={() => {
                setNotice(null);
                setConfirming(true);
              }}
            >
              <span className="flex-1">
                {product.active ? 'Deactivate product' : 'Reactivate product'}
              </span>
              <RowArrow className="text-neutral-700" />
            </button>
          )}
          <HistorySheet
            product={product}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            showCost={isOwner}
          />
        </div>
      )}

      <Dialog open={confirming} onOpenChange={(open) => !open && !busy && setConfirming(false)}>
        <DialogContent>
          <DialogTitle>
            {product.active ? 'Deactivate' : 'Reactivate'} “{product.name}”?
          </DialogTitle>
          <DialogDescription>
            {product.active ? 'It leaves Sell. Its history stays.' : 'It can be sold again.'}
          </DialogDescription>
          <DialogActions>
            <DialogClose asChild>
              <Button variant="secondary" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button needsInternet disabled={busy} onClick={() => void toggleActive()}>
              {busy ? 'Saving…' : product.active ? 'Deactivate' : 'Reactivate'}
            </Button>
          </DialogActions>
        </DialogContent>
      </Dialog>
    </OfflineHintContext.Provider>
  );
}
