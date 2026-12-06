import type { Category, Product, Unit } from '@/features/catalog/data';
import { ProductPhoto } from '@/features/catalog/ProductPhoto';
import { UNIT_LABELS } from '@/features/catalog/schemas';
import { InfoRow } from '@/components/ui/info-list';
import { formatPeso } from '@/lib/money';
import { formatQty } from '@/lib/quantity';
import { currentValue, type ApprovalRequest } from './data';

const FIELD_LABELS: Record<string, string> = {
  name: 'Name',
  sku: 'SKU',
  category_id: 'Category',
  unit: 'Unit',
  sell_price: 'Price',
  reorder_level: 'Reorder level',
  active: 'Status',
  photo_key: 'Photo',
};

const ORDER = [
  'name',
  'sku',
  'category_id',
  'unit',
  'sell_price',
  'reorder_level',
  'active',
  'photo_key',
];

/** A request field's value as the store would say it. */
function fieldText(key: string, value: unknown, categories: Category[]): string {
  if (value === null || value === undefined) return '—';
  if (key === 'sell_price') return formatPeso(Number(value));
  if (key === 'reorder_level') return formatQty(Number(value));
  if (key === 'unit') return UNIT_LABELS[value as Unit] ?? String(value);
  if (key === 'active') return value === true ? 'Active' : 'Inactive';
  if (key === 'category_id') {
    const category = categories.find((row) => row.id === value);
    return category ? `${category.name}${category.active ? '' : ' (inactive)'}` : '—';
  }
  return String(value);
}

/**
 * What a request changes, field by field: now and requested, plus the value when the request
 * was made if the product changed since (outdated).
 */
export function RequestChanges({
  request,
  product,
  categories,
  outdated,
}: {
  request: ApprovalRequest;
  product: Product | undefined;
  categories: Category[];
  outdated: boolean;
}) {
  const keys = ORDER.filter((key) => key in request.after);
  const decided = request.status !== 'pending';
  const cell = (key: string, value: unknown) =>
    key === 'photo_key' ? (
      typeof value === 'string' ? (
        <ProductPhoto
          productId={request.productId}
          photoKey={value}
          size={200}
          className="size-[56px] rounded-[12px]"
          alt="Photo"
        />
      ) : (
        'No photo'
      )
    ) : (
      fieldText(key, value, categories)
    );
  // One row per field, in the aligned grid: was (or now) → requested (Dec 6, 2026).
  return (
    <>
      {keys.map((key) => (
        <InfoRow
          key={key}
          label={FIELD_LABELS[key] ?? key}
          note={
            outdated && !decided ? (
              <span className="font-semibold text-warn-fg">
                Now: <span>{product ? cell(key, currentValue(product, key)) : '—'}</span>
              </span>
            ) : undefined
          }
        >
          <span className="inline-flex flex-wrap items-center gap-x-[6px]">
            <span className="text-neutral-700">{cell(key, request.before[key])}</span>
            <span aria-hidden>→</span>
            <span className="sr-only">to</span>
            <b>{cell(key, request.after[key])}</b>
          </span>
        </InfoRow>
      ))}
    </>
  );
}
