import { CatalogTabs } from '@/features/catalog/CatalogTabs';
import { Plus } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { RowArrow } from '@/components/ui/row-arrow';
import { Button } from '@/components/ui/button';
import { Tag } from '@/components/ui/tag';
import { useSuppliers } from '@/features/catalog/data';
import { formatPeso } from '@/lib/money';
import { ICON_STROKE } from '@/lib/utils';
import { useStockReceipts } from './data';
import { formatWhen, receiptTotal } from './format';
import { PageTitle, ReloadNotice } from '@/components/page-chrome';

/** Stock-in (INV-02): the Owner sees every stock-in; Special Sales sees their own. */
export function StockInListPage() {
  const receipts = useStockReceipts();
  const suppliers = useSuppliers();
  // What became of a stock-in later: corrected, or deleted.
  const later = useMemo(
    () =>
      new Map(
        receipts.data.flatMap((receipt) =>
          receipt.correctsReceiptId
            ? [[receipt.correctsReceiptId, receipt.isDeletion ? 'Deleted' : 'Corrected'] as const]
            : [],
        ),
      ),
    [receipts.data],
  );
  const supplierName = useMemo(
    () => new Map(suppliers.data.map((supplier) => [supplier.id, supplier.name])),
    [suppliers.data],
  );

  return (
    <div className="flex w-full max-w-[760px] flex-col gap-[14px] px-[16px] pt-[4px] pb-[24px] md:px-[26px] md:py-[22px] xl:py-[28px] xl:pl-[16px]">
      <PageTitle>Products</PageTitle>
      <CatalogTabs />
      <div className="flex items-center gap-[10px]">
        <span className="flex-1 text-[14px] text-neutral-700">
          {!receipts.error &&
            !receipts.loading &&
            `${receipts.data.length} ${receipts.data.length === 1 ? 'stock-in' : 'stock-ins'}`}
        </span>
        <Button needsInternet asChild className="min-h-[46px] px-[18px]">
          <Link to="new" aria-label="New stock-in">
            <Plus size={18} strokeWidth={ICON_STROKE} aria-hidden />
            Add
          </Link>
        </Button>
      </div>

      {receipts.error ? (
        <ReloadNotice>Couldn&apos;t load the stock-ins</ReloadNotice>
      ) : receipts.loading ? (
        <p className="text-neutral-700" role="status">
          Loading…
        </p>
      ) : receipts.data.length === 0 ? (
        <p className="text-neutral-700">No stock-ins yet. Start with the opening stock.</p>
      ) : (
        <ul className="border-t border-divider">
          {receipts.data.map((receipt) => {
            const status = receipt.isDeletion
              ? 'Deletion'
              : (later.get(receipt.id) ?? (receipt.correctsReceiptId ? 'Correction' : null));
            return (
              <li key={receipt.id} className="border-b border-divider">
                <Link
                  to={receipt.id}
                  className="flex min-h-[60px] items-center gap-[12px] py-[10px] text-text no-underline hover:bg-text/5"
                >
                  <span className="min-w-0 flex-1 leading-[1.3]">
                    <span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">
                      {receipt.supplierId
                        ? (supplierName.get(receipt.supplierId) ?? 'Supplier')
                        : (receipt.reference ?? 'No supplier')}
                    </span>
                    <span className="block text-[12.5px] text-neutral-700">
                      {formatWhen(receipt.createdAt)}
                      {receipt.supplierId && receipt.reference && ` · ${receipt.reference}`}
                    </span>
                    {receipt.correctedByName &&
                      receipt.correctedByName !== receipt.receivedByName && (
                        <span className="block text-[12.5px] text-neutral-700">
                          {receipt.isDeletion ? 'deleted' : 'corrected'} by{' '}
                          {receipt.correctedByName}
                        </span>
                      )}
                  </span>
                  <span className="flex flex-none flex-col items-end gap-[4px]">
                    <span className="text-[15px] font-semibold tabular-nums">
                      {formatPeso(receiptTotal(receipt))}
                    </span>
                    {status && <Tag variant="muted">{status}</Tag>}
                  </span>
                  <RowArrow className="text-neutral-700" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
