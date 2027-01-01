import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RowArrow } from '@/components/ui/row-arrow';
import { Tag } from '@/components/ui/tag';
import { cn, ICON_STROKE } from '@/lib/utils';

/** The line over a list: how many, and one Add at the right. */
export function ListHead({
  count,
  one,
  many,
  onAdd,
}: {
  /** Null when the list could not be loaded: no false "0". */
  count: number | null;
  one: string;
  many: string;
  onAdd: () => void;
}) {
  return (
    <div className="flex items-center gap-[10px]">
      <span className="flex-1 text-[14px] text-neutral-700">
        {count !== null && `${count} ${count === 1 ? one : many}`}
      </span>
      <Button
        needsInternet
        className="min-h-[46px] px-[18px]"
        aria-label={`Add ${one}`}
        onClick={onAdd}
      >
        <Plus size={18} strokeWidth={ICON_STROKE} aria-hidden />
        Add
      </Button>
    </div>
  );
}

/** One row: the whole row opens its edit pop-up. Without onEdit it is only read. */
export function EditRow({
  label,
  name,
  sub,
  active,
  onEdit,
}: {
  label: string;
  name: string;
  sub?: string;
  active: boolean;
  onEdit?: () => void;
}) {
  const body = (
    <>
      <span className={cn('min-w-0 flex-1 leading-[1.3]', !active && 'opacity-55')}>
        <span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">{name}</span>
        {sub && <span className="block text-[13px] text-neutral-700">{sub}</span>}
      </span>
      {!active && <Tag variant="muted">Inactive</Tag>}
      {onEdit && <RowArrow className="text-neutral-700" />}
    </>
  );
  const row = 'flex min-h-[56px] w-full items-center gap-[10px] py-[8px] text-left';
  return (
    <li className="border-b border-divider">
      {onEdit ? (
        <button
          type="button"
          aria-label={label}
          onClick={onEdit}
          className={cn(row, 'hover:bg-text/4')}
        >
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}
