import { useMemo } from 'react';
import { useCategories, useProducts, useSuppliers } from '@/features/catalog/data';
import { useStockReceipts } from '@/features/stock/data';
import { isOutdated, type ApprovalRequest } from './data';

/**
 * What the Approvals and My requests pages need to show any request: products, categories,
 * suppliers and stock-ins (all of them for the Owner; one's own for Special Sales).
 */
export function useRequestContext() {
  const products = useProducts();
  const categories = useCategories();
  const suppliers = useSuppliers();
  const receipts = useStockReceipts(300);

  return useMemo(() => {
    const productById = new Map(products.data.map((product) => [product.id, product]));
    const receiptById = new Map(receipts.data.map((receipt) => [receipt.id, receipt]));
    const corrected = new Set(
      receipts.data.flatMap((receipt) =>
        receipt.correctsReceiptId ? [receipt.correctsReceiptId] : [],
      ),
    );
    return {
      loading: products.loading || categories.loading || receipts.loading,
      error: products.error,
      productById,
      receiptById,
      categories: categories.data,
      suppliers: suppliers.data,
      outdated: (request: ApprovalRequest) =>
        isOutdated(request, productById.get(request.productId), corrected.has(request.targetId)),
      /**
       * "Product change · Chips Classic", "Stock adjustment · Chips Classic", "Stock-in correction · DR 1234",
       * "Void sale · TT-20261119-K97Z-3".
       */
      title: (request: ApprovalRequest): { label: string; to: string } => {
        if (request.type === 'attendance_fix') {
          return {
            label: `Attendance fix · ${String(request.after.label ?? '')}`,
            to: '/attendance',
          };
        }
        if (request.type === 'stock_count') {
          return { label: 'Physical count', to: '/products/count' };
        }
        if (request.type === 'credit_over_limit') {
          return {
            label: `Utang over limit · ${String(request.after.customer ?? '')}`,
            to: `/customers/${request.targetId}`,
          };
        }
        if (request.type === 'credit_refund') {
          return {
            label: `Utang money back · ${String(request.after.customer ?? '')}`,
            to: `/customers/${request.targetId}`,
          };
        }
        if (request.type === 'sale_correction') {
          return {
            label: `Correct sale · ${String(request.after.receiptNo ?? '')}`,
            to: `/sales/${request.targetId}`,
          };
        }
        if (request.type === 'sale_return') {
          return {
            label: `Return · ${String(request.after.receiptNo ?? '')}`,
            to: `/sales/${request.targetId}`,
          };
        }
        if (request.type === 'sale_void') {
          return {
            label: `Void sale · ${String(request.after.receiptNo ?? '')}`,
            to: `/sales/${request.targetId}`,
          };
        }
        if (request.type === 'stock_in_correction') {
          const receipt = receiptById.get(request.targetId);
          return {
            label: [
              request.after.delete === true ? 'Delete stock-in' : 'Stock-in correction',
              ...(receipt?.reference ? [receipt.reference] : []),
            ].join(' · '),
            to: `/stock-in/${request.targetId}`,
          };
        }
        const name = productById.get(request.productId)?.name ?? 'Product';
        return {
          label: `${request.type === 'stock_adjustment' ? 'Stock adjustment' : 'Product change'} · ${name}`,
          to: `/products/${request.productId}`,
        };
      },
    };
  }, [products, categories, suppliers, receipts]);
}

export type RequestContext = ReturnType<typeof useRequestContext>;
