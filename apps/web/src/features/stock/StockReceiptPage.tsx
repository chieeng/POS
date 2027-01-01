import { History, PencilLine, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { AlertAction } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { InfoList, InfoRow } from '@/components/ui/info-list';
import { RowArrow } from '@/components/ui/row-arrow';
import { useProducts, useSuppliers } from '@/features/catalog/data';
import { PageHeader } from '@/features/settings/PageHeader';
import { formatPeso } from '@/lib/money';
import { formatQty, qtyWithUnit } from '@/lib/quantity';
import { useSession } from '@/stores/session';
import { CorrectionPanel } from './CorrectionPanel';
import { useStockReceipt } from './data';
import { formatWhen, receiptTotal } from './format';
import { DoneNotice, PageNotice, ReloadNotice } from '@/components/page-chrome';

/**
 * One stock-in: who, when, supplier, reference and its lines with their costs. A corrected
 * stock-in links to its correction, and a correction to what it corrects (INV-04).
 */
export function StockReceiptPage() {
  // Which stock-in's done line has gone: saving a correction opens another, with its own line.
  const [doneFor, setDoneFor] = useState<string | null>(null);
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
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageHeader title="Stock-in" backTo="/stock-in" backLabel="Back to stock-ins" alwaysBack />
      {doneFor !== receiptId && (state?.saved || state?.corrected) && (
        <DoneNotice onGone={() => setDoneFor(receiptId)}>
          {state.corrected
            ? 'Correction saved. Stock is updated.'
            : 'Stock-in saved. The stock is updated.'}
        </DoneNotice>
      )}
      {receipts.error ? (
        <ReloadNotice>Couldn&apos;t load this stock-in</ReloadNotice>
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
              {correction.isDeletion ? 'Deleted' : 'Corrected'} {formatWhen(correction.createdAt)}
            </PageNotice>
          )}
          <Card size="panel" className="gap-[12px] py-[16px]">
            {found.isDeletion ? (
              <p className="text-[16px] font-bold">Its stock was taken back out.</p>
            ) : (
              <p>
                <span className="block text-[13px] text-neutral-700">
                  Total · {found.lines.length} {found.lines.length === 1 ? 'item' : 'items'}
                </span>
                <span className="block font-heading text-[32px] leading-[1.15] tabular-nums">
                  {formatPeso(receiptTotal(found))}
                </span>
              </p>
            )}
            <InfoList>
              {found.supplierId && (
                <InfoRow label="Supplier">
                  {suppliers.data.find((supplier) => supplier.id === found.supplierId)?.name ?? '—'}
                </InfoRow>
              )}
              {found.reference && <InfoRow label="Reference">{found.reference}</InfoRow>}
              <InfoRow label="Date">{formatWhen(found.createdAt)}</InfoRow>
              <InfoRow label="Received by">{found.receivedByName}</InfoRow>
              {found.correctedByName && found.correctedByName !== found.receivedByName && (
                <InfoRow label={found.isDeletion ? 'Deleted by' : 'Corrected by'}>
                  {found.correctedByName}
                </InfoRow>
              )}
            </InfoList>
          </Card>
          {!found.isDeletion && (
            <Card asChild size="panel" className="gap-0 py-0">
              <ul aria-label="Products">
                {found.lines.map((line) => {
                  const product = productById.get(line.productId);
                  return (
                    <li key={line.lineNo} className="border-b border-divider last:border-b-0">
                      <Link
                        to={`/products/${line.productId}`}
                        className="flex min-h-[60px] items-center gap-[12px] py-[10px] text-text no-underline hover:bg-text/5"
                      >
                        <span className="min-w-0 flex-1 leading-[1.35]">
                          <span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">
                            {product?.name ?? 'Product'}
                          </span>
                          <span className="block text-[13px] text-neutral-700 tabular-nums">
                            <span>
                              {product ? qtyWithUnit(line.qty, product.unit) : formatQty(line.qty)}
                            </span>{' '}
                            × {formatPeso(line.unitCost)}
                          </span>
                        </span>
                        <span className="flex-none text-[15px] font-semibold tabular-nums">
                          {formatPeso(line.qty * line.unitCost)}
                        </span>
                        <RowArrow className="text-neutral-700" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Card>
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
