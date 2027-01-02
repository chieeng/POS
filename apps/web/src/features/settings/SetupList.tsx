import { Plus } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { RowArrow } from '@/components/ui/row-arrow';
import { StatusBadge } from '@/components/ui/status-badge';
import { Tag } from '@/components/ui/tag';
import { cn, ICON_STROKE } from '@/lib/utils';

/** The line over a list of settings: how many, its help, and one Add at the right. */
export function SetupHead({
  count,
  one,
  about,
  help,
  onAdd,
}: {
  /** Null while the list is loading or could not load: no false zero. */
  count: number | null;
  /** "account", "discount", "deal". */
  one: string;
  about: string;
  help: ReactNode;
  onAdd: () => void;
}) {
  return (
    <div className="flex items-center gap-[10px]">
      <span className="flex flex-1 items-center gap-[8px] text-[14px] text-neutral-700">
        {count !== null &&
          (count === 0 ? `No ${one}s yet` : `${count} ${one}${count === 1 ? '' : 's'}`)}
        <InfoTip label={about}>{help}</InfoTip>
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

/** One row: the whole row opens its edit pop-up. */
export function SetupRow({
  label,
  name,
  sub,
  active,
  off = 'Off',
  onEdit,
}: {
  /** Names the row for screen readers. */
  label: string;
  name: string;
  sub: string;
  active: boolean;
  off?: string;
  onEdit: () => void;
}) {
  return (
    <li aria-label={label} className="border-b border-divider last:border-b-0">
      <button
        type="button"
        aria-label={`Edit ${name}`}
        onClick={onEdit}
        className="flex min-h-[60px] w-full items-center gap-[10px] py-[8px] text-left hover:bg-text/4"
      >
        <span className={cn('min-w-0 flex-1 leading-[1.35]', !active && 'text-neutral-700')}>
          <span className="block text-[15px] font-semibold [overflow-wrap:anywhere]">{name}</span>
          <span className="block text-[13px] text-neutral-700">{sub}</span>
        </span>
        {!active && <Tag variant="muted">{off}</Tag>}
        <RowArrow className="text-neutral-700" />
      </button>
    </li>
  );
}

/** In an edit pop-up: whether the item is in use, and the one button that changes that. */
export function InUseRow({
  what,
  active,
  words,
  name,
  busy,
  unsaved = false,
  onChange,
}: {
  /** What cannot be changed about it: "GCash", "Bundle". */
  what?: string;
  active: boolean;
  /** [now on, now off, turn off, turn on] */
  words: readonly [string, string, string, string];
  name: string;
  busy: boolean;
  /** Something typed is not saved yet: turning it on or off closes the form and would lose it. */
  unsaved?: boolean;
  onChange: (active: boolean) => void;
}) {
  const action = active ? words[2] : words[3];
  return (
    <div className="flex items-center gap-[10px]">
      <span className="flex min-w-0 flex-1 items-center gap-[8px] text-[14.5px] font-semibold">
        {what}
        {active ? (
          <StatusBadge tone="ok">{words[0]}</StatusBadge>
        ) : (
          <Tag variant="muted">{words[1]}</Tag>
        )}
      </span>
      <Button
        needsInternet
        variant="secondary"
        size="md"
        aria-label={
          unsaved ? `Save first, then ${action.toLowerCase()} ${name}` : `${action} ${name}`
        }
        disabled={busy || unsaved}
        onClick={() => onChange(!active)}
      >
        {unsaved ? 'Save first' : action}
      </Button>
    </div>
  );
}
