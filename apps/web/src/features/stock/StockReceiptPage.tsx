import { History, PencilLine, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { AlertAction } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/status-badge';
import { useProducts, useSuppliers } from '@/features/catalog/data';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { useSession } from '@/stores/session';
import { CorrectionPanel } from './CorrectionPanel';
import { useStockReceipt } from './data';
import { formatWhen, receiptTotal } from './format';
import { PageNotice, DoneNotice } from '@/components/page-chrome';

/**
 * One stock-in: who, when, supplier, reference and its lines with their costs. A corrected
 * stock-in links to its correction, and a correction to what it corrects (INV-04).
 */
export function StockReceiptPage() {
  const [doneShown, setDoneShown] = useState(true);
  const { receiptId = '' } = useParams();
  const location = useLocation();
  const isOwner = useSession((s) => s.user?.role === 'owner');
  const receipts = useStockReceipt(receiptId);
  const products = useProducts();
  const suppliers = useSuppliers();
  const productById = useMemo(
    () => new Map(products.data.map((product) => [product.id, product])),
    [products.data],
  );
  const found = receipts.data.find((receipt) => receipt.id === receiptId);
  const correction = receipts.data.find((receipt) => receipt.correctsReceiptId === receiptId);
  const state = location.state as { saved?: boolean; corrected?: boolean } | null;

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] py-[14px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader title="Stock-in" backTo="/stock-in" backLabel="Back to stock-ins" alwaysBack>
        {found?.isDeletion && (
          <StatusBadge tone="pending" icon={Trash2}>
            Deleted
          </StatusBadge>
        )}
        {found?.correctsReceiptId && !found.isDeletion && (
          <StatusBadge tone="accent" icon={PencilLine}>
            Correction
          </StatusBadge>
        )}
        {correction && (
          <StatusBadge tone="pending" icon={History}>
            Corrected
          </StatusBadge>
        )}
      </PageHeader>
      {doneShown && (state?.saved || state?.corrected) && (
        <DoneNotice onGone={() => setDoneShown(false)}>
          {state.corrected
            ? 'Correction saved. Stock and cost are updated.'
            : 'Stock-in saved. The stock is updated.'}
        </DoneNotice>
      )}
      {receipts.error ? (
        <PageNotice variant="danger">
          <b>Couldn&apos;t load this stock-in.</b> Check your connection and reload.
        </PageNotice>
      ) : receipts.loading || products.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : !found ? (
        <PageNotice variant="danger">This stock-in was not found.</PageNotice>
      ) : (
        <>
          {found.correctsReceiptId && (
            <PageNotice
              variant="info"
              icon={found.isDeletion ? Trash2 : PencilLine}
              action={
                <AlertAction asChild>
                  <Link
                    to={`/stock-in/${found.correctsReceiptId}`}
                    aria-label="Open the original stock-in"
                  >
                    Open
                  </Link>
                </AlertAction>
              }
            >
              {found.isDeletion ? 'Deletes' : 'Corrects'} an earlier stock-in
              {found.correctedByName && `, by ${found.correctedByName}`}.
            </PageNotice>
          )}
          {correction && (
            <PageNotice
              variant="warn"
              icon={History}
              action={
                <AlertAction asChild>
                  <Link
                    to={`/stock-in/${correction.id}`}
                    aria-label={`Open the ${correction.isDeletion ? 'deletion' : 'correction'}`}
                  >
                    Open
                  </Link>
                </AlertAction>
              }
            >
              <b>
                {correction.isDeletion ? 'Deleted' : 'Corrected'} on{' '}
                {formatWhen(correction.createdAt)}
                {correction.correctedByName && ` by ${correction.correctedByName}`}.
              </b>{' '}
              This is how it was first recorded; stock and cost follow the{' '}
              {correction.isDeletion ? 'deletion' : 'correction'}.
            </PageNotice>
          )}
          <Card
            asChild
            size="panel"
            className="grid grid-cols-[auto_1fr] gap-x-[18px] gap-y-[8px] py-[16px] text-[15px]"
          >
            <dl>
              <dt className="text-neutral-700">Reference</dt>
              <dd className="font-semibold">{found.reference ?? '—'}</dd>
              <dt className="text-neutral-700">Supplier</dt>
              <dd className="font-semibold">
                {found.supplierId
                  ? (suppliers.data.find((supplier) => supplier.id === found.supplierId)?.name ??
                    '—')
                  : '—'}
              </dd>
              <dt className="text-neutral-700">Received</dt>
              <dd className="font-semibold">
                {formatWhen(found.createdAt)} · {found.receivedByName}
              </dd>
            </dl>
          </Card>
          {found.isDeletion ? (
            <p className="px-[4px] text-[14px] text-neutral-700">
              No lines: this deletion took every quantity of the earlier stock-in back out of stock.
            </p>
          ) : (
            <section aria-label="Lines">
              <ul className="border-t border-divider">
                {found.lines.map((line) => {
                  const product = productById.get(line.productId);
                  return (
                    <li
                      key={line.lineNo}
                      className="flex items-baseline gap-[12px] border-b border-divider py-[10px]"
                    >
                      <span className="min-w-0 flex-1 leading-[1.35]">
                        <Link
                          to={`/products/${line.productId}`}
                          className="text-[15px] font-semibold [overflow-wrap:anywhere]"
                        >
                          {product?.name ?? 'Product'}
                        </Link>
                        <span className="block text-[13px] text-neutral-700 tabular-nums">
                          <span>
                            {formatQty(line.qty)} {product?.unit}
                          </span>{' '}
                          × {formatPeso(line.unitCost)}
                          {product?.sku && ` · ${product.sku}`}
                        </span>
                      </span>
                      <span className="flex-none text-[15px] font-semibold tabular-nums">
                        {formatPeso(line.qty * line.unitCost)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              <p className="m-0 flex items-baseline justify-between gap-[12px] py-[12px] text-[15px] font-bold">
                Total
                <span className="font-heading text-[20px] tabular-nums">
                  {formatPeso(receiptTotal(found))}
                </span>
              </p>
            </section>
          )}
          {!correction && !found.isDeletion && (
            <CorrectionPanel
              key={found.id}
              receipt={found}
              products={productById}
              suppliers={suppliers.data}
              isOwner={isOwner}
            />
          )}
        </>
      )}
    </div>
  );
}
