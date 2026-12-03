import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { cn, ICON_STROKE } from '@/lib/utils';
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
        <Alert variant="danger">
          <b>Couldn&apos;t load the product.</b> Check your connection and reload.
        </Alert>
      ) : products.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !product ? (
        <>
          <PageHeader title="Product" backTo="/products" backLabel="Back to products" alwaysBack />
          <Alert variant="danger">This product was not found.</Alert>
        </>
      ) : (
        <ProductDetail product={product} />
      )}
    </div>
  );
}

function ProductDetail({ product }: { product: Product }) {
  const role = useSession((s) => s.user?.role);
  const isOwner = role === 'owner';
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
        ? 'Product added. The photo didn’t upload; add it again below.'
        : 'Product added.'
      : null,
  );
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
      'Reorder level',
      product.reorderLevel === 0 ? 'Off' : qtyWithUnit(product.reorderLevel, product.unit),
    ],
  ];

  return (
    <>
      <PageHeader title={product.name} backTo={backTo} backLabel="Back to products" alwaysBack>
        {!product.active && <Tag variant="muted">Inactive</Tag>}
      </PageHeader>
      {notice && (
        <p role="status" className="px-[4px] text-[14px] text-neutral-800">
          {notice}
        </p>
      )}
      {error && <Alert variant="danger">{error}</Alert>}
      {!editing && <PhotoPanel product={product} role={role} onNotice={setNotice} />}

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
          <div className="grid grid-cols-2 gap-[12px]">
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
          </div>
          {(lowStock || outOfStock) && (
            <Alert variant={outOfStock ? 'danger' : 'warn'}>
              {outOfStock ? 'Out of stock' : 'Low stock'}
              {product.reorderLevel > 0 &&
                ` · reorder at ${qtyWithUnit(product.reorderLevel, product.unit)}`}
            </Alert>
          )}
          <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-[18px] gap-y-[8px] border-t border-divider pt-[12px] text-[14.5px]">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-neutral-700">{label}</dt>
                <dd className="m-0 font-semibold [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {isOwner && !editing && (
        <div className="flex flex-wrap gap-[10px]">
          <Button
            needsInternet
            className="min-h-[46px] px-[20px]"
            onClick={() => {
              setNotice(null);
              setEditing(true);
            }}
          >
            Edit product
          </Button>
          <Button
            needsInternet
            variant="secondary"
            className="min-h-[46px] px-[18px]"
            onClick={() => {
              setNotice(null);
              setConfirming(true);
            }}
          >
            {product.active ? 'Deactivate' : 'Reactivate'}
          </Button>
        </div>
      )}
      {role === 'special_sales' && (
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
      )}
      {(isOwner || role === 'special_sales') && !editing && (
        <AdjustStockPanel product={product} isOwner={isOwner} />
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
            <ChevronRight size={20} strokeWidth={ICON_STROKE} aria-hidden />
          </button>
          <HistorySheet
            product={product}
            open={historyOpen}
            onOpenChange={setHistoryOpen}
            showCost={isOwner}
          />
        </>
      )}

      <Dialog open={confirming} onOpenChange={(open) => !open && !busy && setConfirming(false)}>
        <DialogContent>
          <DialogTitle>
            {product.active ? 'Deactivate' : 'Reactivate'} “{product.name}”?
          </DialogTitle>
          <DialogDescription>
            {product.active
              ? 'It disappears from selling and searches, but stays in sales history and reports. You can reactivate it later.'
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
    </>
  );
}
