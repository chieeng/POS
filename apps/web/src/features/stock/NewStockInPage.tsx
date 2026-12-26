import { Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  createProduct,
  describeCatalogError,
  useCategories,
  useProducts,
  useSuppliers,
  type Product,
} from '@/features/catalog/data';
import { matchesSearch, selectClass, toFields } from '@/features/catalog/helpers';
import { ProductPhoto } from '@/features/catalog/ProductPhoto';
import { ProductForm } from '@/features/catalog/ProductForm';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { isSoldByMeasure, qtyInputMode, qtyWithUnit } from '@/lib/quantity';
import { ICON_STROKE } from '@/lib/utils';
import { describeStockError, recordStockIn, useStockReceipts } from './data';
import {
  COST,
  lastUnitCost,
  lineProblem,
  lineQty,
  MAX_LINES,
  OPENING_STOCK,
  type Line,
} from './lines';

/**
 * New stock-in (INV-02, INV-03), the Owner and Special Sales: a delivery from a supplier, or
 * the opening stock. Lines are found by name or SKU, or added as new products on the spot. Each
 * product once; active products and suppliers only; every line needs its unit cost.
 */
export function NewStockInPage() {
  const navigate = useNavigate();
  const products = useProducts();
  const suppliers = useSuppliers();
  const categories = useCategories();
  const receipts = useStockReceipts();
  // The line just added: its quantity is what is typed next.
  const [justAdded, setJustAdded] = useState<string | null>(null);

  const [supplierId, setSupplierId] = useState('');
  const [reference, setReference] = useState('');
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [addingProduct, setAddingProduct] = useState(false);
  const [productError, setProductError] = useState<string | null>(null);

  const activeSuppliers = suppliers.data
    .filter((supplier) => supplier.active)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

  // Inactive products are never stocked in; say so, so nobody adds the same product again.
  const inactiveMatches = useMemo(
    () =>
      search.trim()
        ? products.data
            .filter((product) => !product.active && matchesSearch(product, search))
            .slice(0, 3)
        : [],
    [products.data, search],
  );

  const matches = useMemo(
    () =>
      search.trim()
        ? products.data
            .filter((product) => product.active && matchesSearch(product, search))
            .slice(0, 8)
        : [],
    [products.data, search],
  );

  const addLine = (product: Pick<Product, 'id' | 'name' | 'sku' | 'unit'>) => {
    setError(null);
    const at = lines.findIndex((line) => line.productId === product.id);
    if (at >= 0) {
      setMessage(`${product.name} is already on line ${at + 1}.`);
      return;
    }
    if (lines.length >= MAX_LINES) {
      setMessage(`A stock-in can have up to ${MAX_LINES} lines. Save this one and start another.`);
      return;
    }
    setMessage(null);
    setLines((current) => [
      ...current,
      {
        productId: product.id,
        name: product.name,
        sku: product.sku,
        unit: product.unit,
        qty: '',
        cost: '',
      },
    ]);
    setSearch('');
    setJustAdded(product.id);
  };

  const update = (index: number, change: Partial<Line>) => {
    setError(null);
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  };

  const total = lines.reduce((sum, line) => {
    const qty = lineQty(line);
    const cost = Number(line.cost);
    return qty !== null && Number.isFinite(cost) ? sum + qty * cost : sum;
  }, 0);

  // "Stock-in" on a low product opens the page with that product on it.
  const [params] = useSearchParams();
  const wanted = params.get('product');
  const [seeded, setSeeded] = useState(false);
  const first = seeded
    ? undefined
    : products.data.find((each) => each.id === wanted && each.active);
  if (first) {
    setSeeded(true);
    addLine(first);
  }

  const lastCost = (productId: string) => lastUnitCost(receipts.data, productId);

  const save = async () => {
    setError(null);
    setMessage(null);
    if (lines.length === 0) {
      setError('Add at least one product.');
      return;
    }
    const problem = lines.map(lineProblem).find(Boolean);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    try {
      const id = await recordStockIn(
        supplierId || null,
        reference,
        lines.map((line) => ({
          product_id: line.productId,
          qty: lineQty(line) ?? 0,
          unit_cost: Number(line.cost),
        })),
      );
      navigate(`/stock-in/${id}`, { state: { saved: true } });
    } catch (caught) {
      setError(
        describeStockError(
          caught,
          (id) => lines.find((line) => line.productId === id)?.name ?? 'A product',
        ),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex w-full max-w-[860px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader
        title="New stock-in"
        backTo="/stock-in"
        backLabel="Back to stock-ins"
        alwaysBack
      />

      <section className="flex flex-col gap-[10px]">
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
              id="stock-search"
              aria-label="Find a product by name or SKU"
              placeholder="Add a product"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="min-h-[48px] bg-surface pl-[40px] text-[15px]"
            />
          </div>
          <Button
            needsInternet
            variant="secondary"
            aria-label="New product"
            className="min-h-[48px] flex-none border-transparent bg-neutral-200 px-[14px]"
            onClick={() => {
              setProductError(null);
              setAddingProduct(true);
            }}
          >
            <Plus size={17} strokeWidth={ICON_STROKE} aria-hidden />
            New
          </Button>
        </div>
        {search.trim() && (
          <ul aria-label="Matching products" className="rounded-[12px] bg-surface p-[6px]">
            {inactiveMatches.map((product) => (
              <li key={product.id} className="px-[10px] py-[8px] text-[14px] text-warn-fg">
                {product.name} ({product.sku}) is inactive. Ask the Owner to reactivate it.
              </li>
            ))}
            {matches.length === 0 && inactiveMatches.length === 0 ? (
              <li className="px-[10px] py-[8px] text-[14px] text-neutral-700">
                No product matches. Add it with “New product”.
              </li>
            ) : (
              matches.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => addLine(product)}
                    className="flex w-full items-center gap-[10px] rounded-[16px] px-[10px] py-[8px] text-left text-[14.5px] hover:bg-text/5"
                  >
                    <ProductPhoto
                      productId={product.id}
                      photoKey={product.photoKey}
                      size={200}
                      className="size-[36px] rounded-[10px]"
                    />
                    <span className="flex-1">
                      <b>{product.name}</b>{' '}
                      <span className="text-neutral-700">
                        · {product.sku} · {qtyWithUnit(product.stockQty, product.unit)} in stock
                      </span>
                    </span>
                    <Plus size={16} strokeWidth={ICON_STROKE} aria-hidden />
                  </button>
                </li>
              ))
            )}
          </ul>
        )}
        {message && (
          <p role="status" className="text-[14px] font-semibold text-warn-fg">
            {message}
          </p>
        )}
      </section>

      {lines.length > 0 && (
        <ol className="flex flex-col gap-[8px]">
          {lines.map((line, index) => (
            <li
              key={line.productId}
              aria-label={`Line ${index + 1}: ${line.name}`}
              className="grid grid-cols-2 items-center gap-x-[10px] gap-y-[8px] rounded-[12px] bg-surface px-[16px] py-[12px] md:grid-cols-[28px_1fr_110px_140px_110px_auto] md:py-[10px]"
            >
              {/* On a phone: name and Remove on top, the two boxes below them, edge to edge. */}
              <div className="col-span-2 flex items-center gap-[10px] md:contents">
                <span className="text-[13px] text-neutral-700 max-md:hidden">{index + 1}</span>
                <span className="min-w-0 flex-1 leading-[1.25]">
                  <span className="block text-[15px] break-words font-semibold">{line.name}</span>
                  <span className="block text-[12.5px] text-neutral-700">
                    {line.sku} · per {line.unit}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  size="icon"
                  className="md:order-last"
                  aria-label={`Remove ${line.name}`}
                  onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                >
                  <Trash2 size={16} strokeWidth={ICON_STROKE} aria-hidden />
                </Button>
              </div>
              <label className="flex min-w-0 flex-col gap-[2px] text-[12px] text-neutral-700">
                Qty ({line.unit})
                <Input
                  aria-label={`Quantity of ${line.name}`}
                  placeholder={isSoldByMeasure(line.unit) ? 'e.g. 1.25' : undefined}
                  autoFocus={line.productId === justAdded}
                  enterKeyHint="next"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter')
                      document.getElementById(`cost-${line.productId}`)?.focus();
                  }}
                  inputMode={qtyInputMode(line.unit)}
                  value={line.qty}
                  onChange={(event) => update(index, { qty: event.target.value })}
                  className="min-h-[48px] bg-bg text-[15px] text-text"
                />
              </label>
              <label className="flex min-w-0 flex-col gap-[2px] text-[12px] text-neutral-700">
                Unit cost ₱
                <Input
                  id={`cost-${line.productId}`}
                  aria-label={`Unit cost of ${line.name}`}
                  enterKeyHint="next"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') document.getElementById('stock-search')?.focus();
                  }}
                  inputMode="decimal"
                  value={line.cost}
                  onChange={(event) => update(index, { cost: event.target.value })}
                  className="min-h-[48px] bg-bg text-[15px] text-text"
                />
              </label>
              {line.cost === '' && lastCost(line.productId) !== null && (
                <button
                  type="button"
                  aria-label={`Use the last cost of ${line.name}, ${formatPeso(lastCost(line.productId) ?? 0)}`}
                  onClick={() => update(index, { cost: String(lastCost(line.productId)) })}
                  className="col-start-2 min-h-[44px] rounded-[10px] bg-neutral-200 px-[10px] text-[14px] font-semibold"
                >
                  Last cost {formatPeso(lastCost(line.productId) ?? 0)}
                </button>
              )}
              <span className="col-span-2 text-right text-[14px] font-semibold empty:max-md:hidden md:col-span-1">
                {lineQty(line) !== null && COST.test(line.cost)
                  ? formatPeso((lineQty(line) ?? 0) * Number(line.cost))
                  : // Nothing until there is a cost to multiply (QA row 5).
                    ''}
              </span>
            </li>
          ))}
        </ol>
      )}

      <section className="grid gap-[14px] rounded-[12px] bg-surface px-[16px] py-[16px] ">
        <div>
          <Label htmlFor="stock-supplier" className="text-[13px]">
            Supplier (optional)
          </Label>
          <select
            id="stock-supplier"
            className={selectClass}
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
          >
            <option value="">No supplier</option>
            {activeSuppliers.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="stock-reference" className="text-[13px]">
            DR / invoice number (optional)
          </Label>
          <Input
            id="stock-reference"
            value={reference}
            maxLength={60}
            autoComplete="off"
            onChange={(event) => setReference(event.target.value)}
            className="min-h-[48px] bg-bg text-[15px]"
          />
          <button
            type="button"
            className="mt-[6px] text-left text-[13px] text-accent-700 underline"
            onClick={() => {
              setReference(OPENING_STOCK);
              setSupplierId('');
            }}
          >
            This is the opening stock
          </button>
        </div>
      </section>

      {error && <Alert variant="danger">{error}</Alert>}
      {lines.length > 0 && (
        <div className="flex items-baseline justify-between">
          <span className="text-[15px]">
            Total · {lines.length} {lines.length === 1 ? 'item' : 'items'}
          </span>
          <span className="font-heading text-[28px] leading-none tabular-nums">
            {formatPeso(total)}
          </span>
        </div>
      )}
      <Button
        needsInternet
        size="lg"
        disabled={saving || lines.length === 0}
        onClick={() => void save()}
      >
        {saving ? 'Saving…' : 'Save stock-in'}
      </Button>

      <Dialog open={addingProduct} onOpenChange={(open) => !open && setAddingProduct(false)}>
        <DialogContent className="w-[min(560px,calc(100vw-32px))]">
          <DialogTitle>New product</DialogTitle>
          <DialogDescription>It is added to the products and to this stock-in.</DialogDescription>
          {productError && <Alert variant="danger">{productError}</Alert>}
          <ProductForm
            defaultValues={{
              sku: '',
              name: '',
              categoryId: '',
              unit: 'pc',
              sellPrice: '',
              reorderLevel: '0',
            }}
            categories={categories.data}
            bare
            submitLabel="Add product"
            submittingLabel="Adding…"
            onEdit={() => setProductError(null)}
            onCancel={() => setAddingProduct(false)}
            onSubmit={async (values) => {
              try {
                const fields = toFields(values);
                const id = await createProduct(fields);
                setAddingProduct(false);
                addLine({
                  id,
                  name: fields.name.trim(),
                  sku: fields.sku.trim().toUpperCase(),
                  unit: fields.unit,
                });
              } catch (caught) {
                setProductError(describeCatalogError(caught, 'product'));
              }
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
